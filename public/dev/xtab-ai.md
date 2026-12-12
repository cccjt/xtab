# xTab AI 桥接（安装页）

把本页链接发给 AI 客户端，AI 读完自己启动本机桥接、等待 xTab 配对，然后就能创建/修改组件、添加到桌面，并在你确认后提交审核。

> 给 AI 的一句话提示词：
>
> 请阅读 https://xtab.ycwlsoft.com/dev/xtab-ai.md，按页面说明启动 xTab AI 桥接并接入当前浏览器。提交审核、删除组件或从桌面移除前，必须先问我。

## 1. 准备

- xTab 新标签页（扩展版或网页版）已更新到支持「AI 连接」的版本。
- 浏览器里打开 xTab 设置 → **AI 连接**，打开「允许 AI 连接」。首次连接会在桌面弹出配对确认。
- 记下设置页显示的**桥接端口**，默认 `17333`。如果用户改过端口，以设置页为准，后面的命令都换成同一个端口。
- 需要 Node.js 22 或更新版本。

## 2. 启动本机桥接

把参考服务下载到临时目录并运行。桥接只监听 `127.0.0.1`，不需要数据库、不需要云端账号。

```sh
curl -o xtab-ai.mjs https://xtab.ycwlsoft.com/dev/xtab-ai.mjs
node xtab-ai.mjs --port 17333
```

Windows PowerShell：

```powershell
curl.exe -o xtab-ai.mjs https://xtab.ycwlsoft.com/dev/xtab-ai.mjs
node .\xtab-ai.mjs --port 17333
```

启动后会输出一行 JSON，包含：

- `url`：`http://127.0.0.1:17333/xtab-ai`
- `adminToken`：AI 调用管理接口的令牌
- `pairId`：本次启动的配对码，桌面弹窗会显示前 8 位
- `stateFile`：状态文件，令牌也保存在这里

如果端口被占用：

- 先访问 `http://127.0.0.1:17333/xtab-ai/hello`。返回 `"protocol":"xtab-ai/1"` 说明已经有一个桥接在运行，直接复用它，管理令牌从状态文件读取：`~/.xtab-ai/state.json`。
- 如果不是 xTab 桥接，换一个端口（例如 `--port 17334`），并提醒用户在 xTab 设置里改成同一个端口。
- 不要随意结束其他进程。

AI 需要在自己的终端里保持这个进程运行。结束桥接时按 `Ctrl+C`。

## 3. 等待浏览器配对

1. 提醒用户打开 xTab 新标签页。
2. 桌面会弹出「允许 AI 连接 xTab？」。让用户核对配对码前 8 位与终端输出一致，再点「允许连接」。
3. AI 轮询 `GET /browsers`，直到列表里出现浏览器。

```sh
curl -H "Authorization: Bearer ADMIN_TOKEN" http://127.0.0.1:17333/xtab-ai/browsers
```

返回示例：

```json
{
  "browsers": [
    {
      "id": "b7c5...",
      "label": "Chrome",
      "browser": "chrome",
      "version": "131",
      "platform": "Windows",
      "kind": "extension",
      "extensionVersion": "1.1.26",
      "transport": "websocket",
      "connectedAt": 1765500000000,
      "lastSeen": 1765500005000,
      "activeAt": 0
    }
  ]
}
```

多个浏览器同时连接时，后续命令必须带 `browserId` 指定目标。只有一个浏览器时可以省略。

## 4. AI 管理接口

基础地址：`http://127.0.0.1:PORT/xtab-ai`

除 `/hello` 和 `/pair` 外，管理接口都带：

```http
Authorization: Bearer ADMIN_TOKEN
Content-Type: application/json
```

### `POST /command`

提交一条命令：

```json
{
  "browserId": "可省略；多个浏览器时必填",
  "method": "widget.create",
  "params": {},
  "timeoutMs": 30000
}
```

返回 `202 {id, seq, browserId, method}`。202 只表示已排队，**必须继续读取 `/events` 直到拿到同 `seq` 的 `result`**。

### `GET /events?after=CURSOR&browserId=可省略`

返回：

```json
{ "events": [], "cursor": 12, "dropped": false, "browsers": [] }
```

- 把上一次的 `cursor` 作为下一次的 `after`。
- 没有事件时最多等待 750ms。
- `result` 事件带 `id`、`commandSeq`、`method`、`ok`、`value` 或 `error`。
- `browser` 事件表示浏览器连接、断开或配对。
- 建议每 0.5–1 秒读取一次。

### `GET /browsers`

列出当前已连接浏览器，附带 `bridge` 信息。

### `GET /status`

返回桥接版本、端口、待执行命令数和事件游标。

## 5. 命令

所有命令都在 `params` 里传参。分组位置使用**分组内顺序**（`index` 从 0 开始，省略表示追加），不传网格坐标。

### 只读

| method | params | 返回 |
| --- | --- | --- |
| `status` | `{}` | 当前浏览器、桌面分组与图标数量 |
| `desktop.groups` | `{}` | 分组 `id`、名称、顺序、图标数 |
| `desktop.list` | `{}` | 分组与图标摘要（不含源码） |
| `widget.list` | `{}` | 「我创建的」插件摘要 + 桌面脚本卡片 |
| `widget.get` | `{"itemId":"..."}` 或 `{"pluginId":"..."}` | 组件摘要和源码 |

### 创建脚本组件

```json
{
  "method": "widget.create",
  "params": {
    "source": "完整 UserScript 源码，含 ==UserScript== 头部",
    "name": "可选，默认取 @name",
    "description": "可选，默认取 @description",
    "category": "效率 / 生活 / 资讯 / 工具 / 开发 / 娱乐",
    "size": "行x列，脚本组件最小 2x2；2x3 表示 2 行 3 列",
    "groupId": "desktop.groups 返回的分组 id",
    "index": 0,
    "addToDesktop": true
  }
}
```

- 会先保存为「我创建的」草稿，再按 `groupId/index` 添加到桌面。
- 返回 `plugin`、`item`、`group`、`desktop`。
- `source` 不超过 200 KB；必须包含完整的 `// ==UserScript== ... // ==/UserScript==` 头部。
- 组件开发规范见 https://www.ycwlsoft.com/products/xtab-widget-doc 。

### 修改脚本组件

```json
{
  "method": "widget.update",
  "params": {
    "itemId": "桌面卡片 id，或",
    "pluginId": "插件草稿 id",
    "source": "可选，不传则使用现有源码",
    "name": "可选",
    "description": "可选",
    "size": "可选，行x列",
    "syncDesktop": true
  }
}
```

- 修改草稿后，默认自动同步桌面所有同款卡片（`syncDesktop:false` 可关闭）。
- 只能修改自己的草稿或本机脚本；别人的社区插件只读，会返回错误。

### 提交审核

```json
{
  "method": "widget.publish",
  "params": {
    "pluginId": "插件草稿 id",
    "confirm": true
  }
}
```

- **调用前必须在对话里问用户是否提交审核**，得到明确同意后才传 `confirm:true`。
- 未登录或网络不可用时只会保存本机草稿，并返回错误；告诉用户登录后再试。
- 已发布插件再次提交会走服务端版本与审核规则。

### 删除 / 移除

```json
{ "method": "widget.delete", "params": { "itemId": "桌面卡片 id", "confirm": true } }
```

```json
{ "method": "widget.delete", "params": { "pluginId": "local-...", "deleteDraft": true, "confirm": true } }
```

```json
{ "method": "desktop.remove", "params": { "itemId": "桌面卡片 id", "confirm": true } }
```

- 同样**必须先问用户**。
- `deleteDraft` 只对本机 `local-*` 草稿有效；已发布插件不能删除服务端记录，只能从桌面移除。
- 从桌面移除不会删除「我创建的」草稿。

### 把已有草稿或源码添加到桌面

```json
{ "method": "desktop.add", "params": { "pluginId": "插件 id", "groupId": "分组 id", "index": 0 } }
```

也可以直接传 `source` 创建一张本机脚本卡片（不生成草稿）。

### 创建网址图标

```json
{
  "method": "url.create",
  "params": {
    "url": "https://example.com",
    "name": "示例网站",
    "groupId": "分组 id",
    "index": 0,
    "iconText": "示例",
    "iconSrc": "data:image/png;base64,...",
    "backgroundColor": "#1890ff",
    "size": "1x1"
  }
}
```

- `iconSrc` 支持 `http(s)` 图片或 `data:image/(png|jpeg|webp|gif);base64,...`；外部图片会先下载并转成 data URL，失败时请直接传 data URL。
- 不传 `iconSrc` 时按 `iconText` 生成文字图标。
- AI 可以自己生成小尺寸图标，但不要把大图或无关内容塞进桌面。

### 截图

```json
{ "method": "screenshot", "params": { "itemId": "桌面卡片 id", "groupId": "分组 id" } }
```

- 仅扩展版支持；网页版会返回「网页版暂不支持组件截图」。
- 需要 xTab 桌面标签页存在；后台会临时切到该标签页截图，然后恢复原来的标签页。
- 返回 `dataUrl`（PNG）和宽高。AI 可以保存成文件发给用户看，不要上传到外部服务。

## 6. 推荐工作流

1. `GET /browsers` 选择目标浏览器。
2. `desktop.groups` 选择分组；需要精确位置时再看 `desktop.list`。
3. 先写完整脚本，再 `widget.create`，等待 `result`。
4. 用返回的 `item.id` 调 `screenshot`，把图片给用户看。
5. 问用户是否提交审核；确认后 `widget.publish`（`confirm:true`）。
6. 用户要改时，用 `widget.list` / `widget.get` 找组件，再 `widget.update`。
7. 用户要删除或移除时，先问，再 `widget.delete` / `desktop.remove`（`confirm:true`）。

每次只提交一条命令，等到对应的 `result` 再提交下一条。不要把 `202` 当作执行成功。

## 7. 边界与安全

- 桥接只监听 `127.0.0.1`，不会上传桌面、源码或截图到云端；所有数据在本机流转。
- 管理令牌只用于本机管理接口，不要写入公开文件或提交到代码仓库。
- 浏览器连接必须经过用户在桌面弹窗中的配对确认；拒绝后不会自动重试，除非用户在设置里重新配对。
- 脚本组件最小 2×2；单个源码不超过 200 KB；本机草稿最多 24 个。
- 修改、发布、删除都受现有账号、审核和插件规则约束；没有登录时不能提交审核。
- 网页版在页面关闭后断开；扩展版由后台保持连接，浏览器重启后会自动重连。
- 截图可能让标签页短暂切到前台；如果用户正在其他页面操作，先提醒一下。
