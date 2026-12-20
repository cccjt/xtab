# xTab 本地脚本调试协议

打开 xTab 的自定义组件窗口后，页面自动连接本机服务。AI IDE 从“帮助”浮层复制或选中提示词，读取当前调试会话中的 port（端口）、token（密钥）和 origin（允许来源），选择 HTTP 或 WebSocket，在自己的终端启动临时进程。点击右上角关闭按钮仅隐藏弹窗并停止预览，草稿和会话保留；下一条开发命令自动恢复弹窗，无需重新复制参数。源码和日志不经过云端。

完整使用步骤见[官网开发文档 · AI 开发与本地调试](https://xtab.ycwlsoft.com/site/widget-doc.html#local-debug)。帮助后的灰色呼吸圆点表示等待连接，绿色表示已连接，悬停可查看详情。

## 启动参考服务

下载与本文同目录的 `xtab-debug.mjs`。需要 Node.js 22 或更新版本。`PORT`、`TOKEN`、`ORIGIN` 均使用提示词给出的实际值，来源必须完整匹配（包括扩展 ID 或本地开发端口）。

HTTP 模式无第三方依赖：

```sh
node xtab-debug.mjs --mode http --port PORT --token TOKEN --origin ORIGIN
```

WebSocket 模式在文件所在目录安装 `ws`，然后运行：

```sh
npm install ws@8
node xtab-debug.mjs --mode websocket --port PORT --token TOKEN --origin ORIGIN
```

AI 应用自己的终端启动和管理进程，不要求用户手动操作。进程只监听 `127.0.0.1`，空闲 15 分钟后退出；结束调试后可直接终止进程。端口被占用时不能随意杀掉其他进程，应检查是否是此前启动的同一调试服务。服务启动失败和浏览器尚未连接是不同状态。

浏览器的本地网络访问权限仍须用户授权。参考服务已提供严格来源匹配的 CORS、预检响应和旧版 Private Network Access 头；它们不能代替浏览器授权。HTTP 模式是默认选择，WebSocket 模式适合持续双向消息。两种模式的 AI 控制接口相同。

## AI 控制接口

基础地址为 `http://127.0.0.1:PORT/xtab-debug`。以下接口都带 `Authorization: Bearer TOKEN`，POST 另带 `Content-Type: application/json`。

`POST /command` 提交操作，返回 HTTP 202 和 `{id,seq,method,params}`。202 只表示已排队，必须继续读取对应 `result` 和预览事件，不能把排队成功当作运行成功。

| method | params | 作用 |
| --- | --- | --- |
| `editor.open` | `{}` | 确保原编辑器打开，保留草稿，返回 `{editorOpen:true}`；不启动预览 |
| `source.get` | `{}` | 读取编辑器源码和版本 |
| `source.set` | `{"code":"完整 JavaScript 源码"}` | 更新编辑器并自动运行预览 |
| `status` | `{}` | 获取 `editorOpen`、源码版本、当前视图、运行状态和错误；不唤起弹窗 |
| `run` | `{}` | 重新运行当前编辑器源码 |
| `stop` | `{}` | 停止预览 |
| `view` | `{"view":"detail"}` 或 `{"view":"card"}` | 切换预览详情或卡片 |
| `resize` | `{"width":320,"height":220}` | 设置预览容器，支持 80–4096 像素 |
| `desktop.list` | `{}` | 列出与当前编辑目标关联的桌面卡片：正在编辑的实例或同一插件 |
| `desktop.attach` | `{}` | 把编辑器当前源码临时推送到关联卡片并转发日志与错误，不写入桌面配置 |
| `desktop.detach` | `{}` | 恢复卡片已保存的源码并停止转发 |
| `desktop.view` | `{"view":"detail"}` 或 `{"view":"card"}` | 切换桌面卡片的详情或卡片视图 |

在自定义组件窗口中，`source.set` 更新下方代码编辑器并运行上方预览。普通网址使用独立的“添加图标”弹窗，不建立调试连接。组件头部和 GM 方法仍遵循[开发文档](https://xtab.ycwlsoft.com/site/widget-doc.html)。预览保持原有临时存储行为，最终添加或保存由用户完成。

`status` 额外返回 `desktop` 数组，包含 `id`、`name`、`view`、`running`、`error`、`debug`、`override`。组件已经在桌面时，先检查 `desktop`；需要复现桌面错误时发送 `desktop.attach`，之后 `source.set` / `run` 会同时更新预览和已连接的桌面卡片，桌面卡片的 `ready`、`log`、`error` 事件带 `preview:"desktop"` 与 `desktopId`。`desktop.detach`、`stop`、保存或会话结束会恢复卡片已保存的源码；调试推送的源码不会写入桌面配置，最终仍需用户保存。没有关联卡片时返回空数组，需要先把组件添加到桌面。

AI 每次开发操作前可发送 `status`，若 `editorOpen:false`，发送 `editor.open` 并等待成功结果，再继续操作。`source.get`、`source.set`、`run`、`view`、`resize` 也会先检查弹窗并自动恢复，避免检查与操作之间误关造成失败。`status`、`stop` 和事件轮询不会唤起弹窗。关闭时预览会销毁，恢复后需先 `run` 或 `source.set`，再使用 `view`、`resize`。

调试已连接时，用户点关闭只把窗口最小化成屏幕右下角的迷你窗，不算关闭：`editorOpen` 仍为 `true`，预览继续运行，所有命令照常执行，也不会因为命令而把完整窗口重新弹出。用户点击迷你窗才恢复完整编辑器；`editor.open` 在最小化状态下只返回 `{editorOpen:true}`，不改变窗口形态。未连接时的关闭仍然销毁预览。

AI 结束编辑时（本地服务退出或连接断开）会自动保存一次，不必等用户点保存：有改动的草稿会写回，没有改动的不会重复保存。新建草稿保存为「未发布」记录，从桌面编辑的本机自定义脚本直接写回桌面实例。修改自己的已发布作品保留本机工作副本，提交审核后仍可找回；编辑他人的开源组件先创建独立副本，后续自动保存只修改副本，原组件保持不变。闭源组件不开放复制修改。编辑器里手动保存过、与当前源码一致时也不会再触发。

“取消”、返回组件列表、保存成功或打开另一个编辑目标会结束旧会话，旧命令不能覆盖新编辑器。刷新或关闭整个 xTab 标签页也会结束会话，无法靠本地命令重新打开浏览器标签页；需重新打开自定义组件并复制新参数。仅关闭弹窗后，在同一页面手动重新打开无目标的添加入口也会恢复原草稿。

`GET /events?after=0` 返回 `{events,cursor,dropped,connected}`。后续请求把 `after` 改为上次 `cursor`，建议每 0.5–1 秒读取。`connected` 表示近期收到浏览器消息。缓冲最多保留 512 条事件，`dropped:true` 表示游标以前的记录已截断。

- `result`：操作结果，含 `id`、`commandSeq`、`ok`，成功有 `value`，失败有 `error`。
- `ready`：脚本顶层代码执行结束；异步初始化仍可能随后失败。
- `log`：console 输出或异常，含 `level`、`args`、可用时的 `stack`。
- `error`：预览或桌面卡片运行错误，含 `message`。
- 预览与桌面卡片事件附带 `preview`、`version`、`run`；预览为 `xtab-draft`，桌面卡片为 `desktop` 并带 `desktopId`。旧版本日志不能作为新代码的执行结果。

推荐循环：提交 `source.set` → 等待对应 `result` → 检查该版本的 `ready/log/error` → 需要时切换详情和尺寸 → 修改代码再次提交。组件已在桌面时，先看 `status.desktop`；需要复现桌面错误时先 `desktop.attach`，再迭代源码，不要只用预览结果判断桌面。AI 通过自己的文件读写能力开发，不需要专用 IDE 插件。

例如，用 Node.js 的 fetch 提交源码（以下是 AI 端代码）：

```js
import { readFile } from 'node:fs/promises';
const base = 'http://127.0.0.1:PORT/xtab-debug';
const headers = { Authorization: 'Bearer TOKEN', 'Content-Type': 'application/json' };
const queued = await fetch(base + '/command', {
  method: 'POST', headers,
  body: JSON.stringify({ method: 'source.set', params: { code: await readFile('widget.js', 'utf8') } })
}).then(r => r.json());
console.log(queued); // 再读取 /events，等待同 id 的 result。
```

## 自行实现本地服务

也可以按下列协议实现服务，无需使用参考文件。浏览器是客户端，服务端负责监听提示词中的端口。所有响应禁止缓存，不能重定向到其他地址；只允许提示词中的 Origin 和回环 Host。

1. 浏览器 `GET /hello?challenge=随机值`。返回 `{protocol:"xtab-debug/1",transport:"http"或"websocket",proof:"..."}`，proof 为 `HMAC-SHA256(TOKEN, challenge)` 的小写十六进制。浏览器验证成功后才发送身份凭据与业务数据。
2. HTTP：浏览器带 Bearer TOKEN，向 `/exchange` POST `{session,events,lastCommand}`。服务接收并去重事件，返回 `{ack,commands}`；`ack` 为已收到的浏览器事件最大 `seq`。无命令可等待约 750 毫秒再返回，必须在 15 秒内响应。
3. WebSocket：浏览器连接 `ws://127.0.0.1:PORT/xtab-debug/socket`，首先发送 `{type:"auth",token,session,lastCommand}`。服务验证后回复 `{type:"ready"}`；随后发送 `{type:"commands",commands:[...]}`，接收 `{type:"events",events,lastCommand}` 并回复 `{type:"ack",seq}`。收到 `{type:"ping"}` 回复 `{type:"pong"}`。
4. 两种模式中的命令都是 `{id:"唯一字符串",seq:正整数,method,params}`。`seq` 必须单调增加；排队顺序与序号一致，不能在同一会话中回退。结果包含对应 `commandSeq`，服务据此移除待执行命令。重复投递不会重复执行。
5. 浏览器事件是 `{session,seq,time,type,...}`。服务按会话和序号去重并按顺序处理。断线重连时保留待执行命令与事件确认位置；服务进程重启请先返回组件列表，再打开自定义组件并复制新参数，建立新会话，不能复用旧序号。

连接密钥仅属于本次编辑会话，不是 xTab 账号令牌。脚本沙箱拿不到密钥。console 保留原输出；发送给 AI 的对象是有限深度快照，循环、访问器及过长内容有标记。调试过程中仍能在浏览器开发者工具里查看完整对象或设置断点。
