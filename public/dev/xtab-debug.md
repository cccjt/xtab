# xTab 编辑器本地调试协议

本协议仅控制当前组件编辑器；桌面管理和浏览器自动化使用 [AI 桥接](https://xtab.ycwlsoft.com/dev/xtab-ai.html)。组件 API、工作副本与审核规则见[开发文档](https://xtab.ycwlsoft.com/site/widget-doc.html)。源码与日志在浏览器和本机服务之间传输。

## 启动与会话

从编辑器「帮助」获取当前 `port/token/origin`，下载同目录的 `xtab-debug.mjs`，使用 Node.js 22+ 启动。来源须完整匹配扩展 ID 或开发端口，密钥不得写入组件源码、公开文件或云端。

```sh
# HTTP：无第三方依赖
node xtab-debug.mjs --mode http --port PORT --token TOKEN --origin ORIGIN

# WebSocket：在参考文件目录安装依赖
npm install ws@8
node xtab-debug.mjs --mode websocket --port PORT --token TOKEN --origin ORIGIN
```

服务仅监听 `127.0.0.1`，空闲 15 分钟后退出。端口占用时核对已有服务，不终止无关进程。浏览器本地网络权限须由用户授权，CORS 和预检响应不能代替授权。灰色指示灯表示等待连接，绿色表示已连接。

| 状态 | 行为 |
| --- | --- |
| 已连接时关闭编辑器 | 最小化到右下角；`editorOpen:true`，预览与命令继续。`editor.open` 不改变最小化状态。 |
| 未连接时关闭编辑器 | 停止预览、保留草稿；同页开发命令可恢复，随后用 `run` 或 `source.set` 启动。 |
| 服务退出或断开 | 有改动时自动保存一次本机草稿，不自动提交审核；相同源码不重复保存。 |
| 取消、保存、返回列表或切换编辑目标 | 结束旧会话，旧命令不能操作新编辑目标。 |
| 刷新/关闭页面或重启服务 | 重新打开编辑器并复制新会话参数，不复用旧序号。 |

本人已发布作品保留本机工作副本，可继续编辑和送审；修改他人开源组件必须先创建独立副本，自动保存只作用于副本。他人闭源组件禁止复制修改。预览使用临时数据，网络写请求仍真实执行；应另存完整源码备份。

## 控制接口

基础地址：`http://127.0.0.1:PORT/xtab-debug`。控制请求携带 `Authorization: Bearer TOKEN`；POST 另带 `Content-Type: application/json`。

`POST /command` 接收 `{method,params}`，返回 `202 {id,seq,method,params}`。202 仅表示入队，须等待对应 `result`。

| method | params | 行为 |
| --- | --- | --- |
| `editor.open` | `{}` | 恢复编辑器，保留草稿；返回 `{editorOpen:true}`，不启动预览。 |
| `source.get / source.set` | `{}` / `{"code":"完整源码"}` | 读取源码及版本 / 更新源码并自动预览。 |
| `status` | `{}` | 返回 `editorOpen`、版本、视图、运行状态、错误及 `desktop`；不唤起编辑器。 |
| `run / stop` | `{}` | 运行 / 停止预览。 |
| `view` | `{"view":"card"}` 或 `{"view":"detail"}` | 切换预览视图。 |
| `resize` | `{"width":320,"height":220}` | 调整预览容器，各边 80–4096px。 |
| `desktop.list` | `{}` | 当前目标关联的桌面实例。 |
| `desktop.attach / desktop.detach` | `{}` | 临时推送当前源码并转发桌面日志 / 恢复已保存源码。 |
| `desktop.view` | `{"view":"card"}` 或 `{"view":"detail"}` | 切换关联实例视图。 |

`source.get/source.set/run/view/resize` 自动恢复已关闭的同页编辑器；`status/stop` 和事件轮询不会唤起。普通网址图标不建立编辑器调试会话。

`status.desktop` 含 `id/name/view/running/error/debug/override`。桌面复现应先检查该数组，再 `desktop.attach`；后续 `source.set/run` 同时更新预览和关联实例。`desktop.detach`、`stop`、保存或会话结束恢复已保存源码。attach 不持久化修改；无关联实例时先添加到桌面或从实例进入编辑器。

## 事件与验证

`GET /events?after=CURSOR` 返回 `{events,cursor,dropped,connected}`。初次 after 为 0，后续使用返回的 cursor，建议每 0.5–1 秒读取。缓冲最多 512 条，`dropped:true` 表示旧记录已截断；connected 表示近期收到浏览器消息。

| 事件 | 字段与含义 |
| --- | --- |
| `result` | `id/commandSeq/ok`，成功含 value，失败含 error。 |
| `ready` | 顶层代码执行结束，异步初始化仍可能失败。 |
| `log` | console 输出或异常，含 `level/args`，可用时含 stack。 |
| `error` | 运行错误，含 message。 |

运行事件附带 `preview/version/run`；编辑器 preview 为 `xtab-draft`，桌面为 `desktop` 并带 desktopId。验证流程为：推送源码 → 等待同 id 的 result → 检查该版本和运行 ID 的事件 → 检查视图、尺寸与真实桌面 → 保存后回读。旧日志或预览成功不能证明桌面运行正常。

## 自定义服务实现

浏览器作为客户端。服务只允许当前 Origin 和回环 Host，响应禁止缓存与重定向。

1. 浏览器请求 `GET /hello?challenge=...`；服务返回 `{protocol:"xtab-debug/1",transport:"http"|"websocket",proof}`。proof 为 `HMAC-SHA256(TOKEN, challenge)` 的小写十六进制；验证成功后浏览器才发送凭据与业务数据。
2. HTTP：浏览器携带 Bearer TOKEN，向 `/exchange` POST `{session,events,lastCommand}`；服务去重并返回 `{ack,commands}`，ack 为已接收事件的最大 seq。无命令可等待约 750ms，须在 15 秒内响应。
3. WebSocket：连接 `/xtab-debug/socket`，先发 `{type:"auth",token,session,lastCommand}`，验证后返回 `{type:"ready"}`。服务下发 `{type:"commands",commands}`，接收 `{type:"events",events,lastCommand}` 并回复 `{type:"ack",seq}`；ping 回复 pong。
4. 命令为 `{id,seq,method,params}`，id 唯一，seq 为单调递增正整数，按序排队；重复投递不重复执行。按结果 commandSeq 移除已完成命令。
5. 浏览器事件为 `{session,seq,time,type,...}`，按会话和序号去重、顺序处理；断线重连保留待执行命令和确认位置。服务重启后建立新编辑会话。

密钥仅属于编辑会话，脚本沙箱不可读取。console 保留原输出，AI 接收有限深度快照；循环、访问器和超长内容带标记。完整对象与断点仍通过浏览器开发者工具查看。
