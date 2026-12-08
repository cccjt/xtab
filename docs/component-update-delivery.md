# 组件统一更新检查：协议、启用与验收

本阶段完成全局版本发现与可信候选输出。当前生产公钥为空，运行时返回 `disabled`，不会新增外网请求；没有新增 host/connect 权限。现有内置组件、安装包内容和业务数据刷新路径保持原状。按需安装、组件代码沙箱、业务快照离线回退和热激活属于后续阶段，不能据此宣称已完成热更新或包体瘦身。

## 调用与存储

- 页面使用 `requestComponentUpdates('status'|'check')`；status 只读，check 走全局冷却/退避。扩展由后台处理，网页走相同管理器及原生 IndexedDB 事务租约。
- `xtab-component-updates-v1` 独立数据库存储检查期限、缓存信封、ETag、发布序号、60 秒租约和状态 revision；网络请求不在事务内。请求前写入失败退避期限，worker 被终止也不立即再发请求。20 秒网络超时小于租约期限。
- 安装器在成功激活后通过现有 `writeStore` 写 `component-installed-v1`：`{schema:1,components:[{id:'weather',version:'1.0.0',sha256:'描述文件的64位小写SHA256'}]}`。sha256 可省略；登记最多 200 条。不要将内置 catalog 当作安装登记，也不要在候选下载前修改它。
- 无已安装组件时停止更新 alarm。安装登记变更会恢复调度；组件市场目录加载是独立功能，不借更新器上传组件清单。
- 正常周期 6 小时 ±20%，首次/到期启动错峰 1 秒至 5 分钟（避免零 timer 忙循环）；手动冷却 60 秒。失败按 5 分钟、15 分钟、1 小时、6 小时、24 小时抖动退避；服务器 Retry-After 更晚时优先，异常远期值最多按 30 天接受。
- `wakeScheduled` 保证已安排的错峰不会被 worker 每次唤醒重新延后；`offlineObserved` 记录离线周期，恢复联网重新错峰一次。可信扩展页面的 `componentUpdatesOnline` 只唤醒统一门控，不能传入 URL、公钥或组件列表。检查前先预留 60 秒恢复 alarm，避免消费一次性 alarm 后 worker 被终止导致再无唤醒源；网页 BFCache 返回通过 pageshow 恢复监听和 timer。

## 签名清单

固定 GET 地址：`https://xtab.ycwlsoft.com/component-updates/v1/stable/index.json`。信封：

```json
{"keyId":"release-key-id","algorithm":"ECDSA-P256-SHA256","payload":"base64url原始UTF8字节","signature":"base64url的64字节IEEE-P1363签名"}
```

解码后的 payload：

```json
{
  "schema": 1,
  "channel": "stable",
  "revision": 1,
  "publishedAt": "2026-12-08T00:00:00Z",
  "components": [{
    "id": "weather", "version": "2.0.0", "minSdk": 1, "maxSdk": 1,
    "dependencies": {},
    "sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "descriptorUrl": "https://xtab.ycwlsoft.com/component-assets/v1/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/descriptor.json"
  }]
}
```

- 信封上限 256 KiB，最多 200 条候选版本（同组件可保留多个兼容版本）。组件 ID 为小写字母开头的字母/数字/连字符，最多 64 字符；版本为稳定三段数字，每段最多六位；SDK 区间闭合。
- `dependencies` 是最多 32 个组件 ID 到最低稳定版本的映射，只在依赖已安装且已满足时输出候选，不假定多个待安装版本已经激活。
- `sha256` 是 descriptor 原始文件的摘要。descriptor 必须位于相同摘要的目录中，文件名只允许字母/数字/下划线/连字符并以 `.json` 结尾。不允许查询串、编码斜线、子路径或换域。
- 同版本或相同摘要不输出候选。普通候选只允许升级；若回滚故障版本，以更高的索引 revision 发布旧版本目标并加 `rollbackFrom:["故障版本"]`。同一个组件/故障版本只能有一个回滚目标。签名授权的回滚优先于普通升级；不降低清单 revision。
- 回滚、依赖和 SDK 均在本机筛选。宿主收到的是候选数据，本阶段不下载 descriptor，也不执行组件代码。包大小、文件清单、迁移能力由后续 descriptor/安装器协议约束。
- 私钥不进入扩展，公钥只来自 `src/component-updates/config.ts` 中经过发布审核的配置。当前没有生产公钥，不接受运行时任意 URL/公钥输入。

## 离线发布工具

```powershell
node tools/build-component-index.mjs --input releases.json --assets D:/release/component-assets/v1 --key-id release-key-id --key-file D:/secure/xtab-component-signing.pem --output D:/release/index.json
```

CI 可用显式 secret `XTAB_COMPONENT_SIGNING_KEY_PEM` 替代 `--key-file`。工具不自动生成生产私钥，不打印私钥，不执行上传。它校验本机 descriptor 存在且摘要相符，再以临时文件原子生成索引；输入文件和密钥不能被输出覆盖。生成成功不等于资源已在生产可下载。

发布顺序：先上传摘要资源并核对生产可下载和摘要，再切换索引文件，最后按需刷新该索引缓存。保留旧资源支持离线用户、旧宿主和回滚。索引 revision 每次严格增加；发布流水线应保存最新 revision，不复用旧 revision 修改内容。

## 静态服务配置样例（未部署）

以下只说明缓存/跨域契约，实际 root、域名和 CDN 配置需要在启用任务中验证。

```nginx
location = /component-updates/v1/stable/index.json {
    root /srv/xtab;
    etag on;
    add_header Cache-Control "public, max-age=300, s-maxage=300";
    add_header Access-Control-Allow-Origin "*" always;
    add_header Access-Control-Expose-Headers "ETag, Retry-After" always;
    add_header Access-Control-Allow-Headers "If-None-Match" always;
    add_header Access-Control-Allow-Methods "GET, OPTIONS" always;
    if ($request_method = OPTIONS) { return 204; }
    try_files $uri =404;
}
location /component-assets/v1/ {
    root /srv/xtab;
    add_header Cache-Control "public, max-age=31536000, immutable";
    add_header Access-Control-Allow-Origin "*" always;
    try_files $uri =404;
}
```

清单压缩协商应返回正确 `Vary: Accept-Encoding` 与匹配的 ETag。跨域网页版携带 `If-None-Match` 时可能有浏览器 OPTIONS 预检，需联调；“一次 GET”不是承诺 HTTP 层绝无预检。304 只降低响应体流量，不减少版本 GET 次数。索引不含用户/登录数据，fetch 不带凭据、不加随机 query、不允许重定向。

正式启用需要：发布公钥、静态文件与缓存/CORS 联调、扩展 host/connect 权限的最小变更，以及安装器登记接入。当前不具备这些生产条件，不能仅填一个测试公钥后发布扩展。

## 2026-12-08 验收记录

- 自动化：全量测试、类型检查与 Chromium/Firefox 产物构建通过；最终数量见 CHANGELOG。签名测试使用临时测试密钥，发布工具输出由运行时验签验证。
- 请求数：33 个组件、10 个并发调用仅 1 次 GET；独立管理器共享租约也仅 1 次 GET；无登记/明确离线/未配置公钥为 0 次。正常 304 一次 GET；无有效缓存的异常 304 最多一次额外恢复 GET，再失败即退避。未下载任何组件包。
- 原生浏览器：内置浏览器两个真实标签页竞争 IndexedDB，2 个参与者、1 个赢家；刷新后 `nextCheckAt=22600000`、ETag 保留；60 秒租约过期后接管成功，旧 revision 提交被拒绝。原生 WebCrypto 验签、IndexedDB 缓存与模拟离线/304 测试通过，两个在线轮次共 2 次 fixture 调用，离线没有增加调用。
- 可复现页面：`pnpm dev --port 5174 --strictPort`，两个标签页打开 `/tests/browser/component-updates.html?run=新的唯一编号`。只在一个页面点击“开始双标签页竞争”，之后按按钮读结果。每次重复用新 run，避免已有租约影响测试；测试数据库名称以 `xtab-update-browser-` 开头，与产品数据隔离。
- 浏览器测试的网络层为内存 fixture，并非真实生产/CDN。当前工具没有 Chrome 扩展加载/后台调试或 Firefox 会话，因此 **Chrome 扩展实际重启/后台终止、Firefox 实机、系统级断网、真实 CORS/ETag/CDN 命中率未验证**；不能以打包通过替代。启用前必须补测。
- 未完成范围：按需安装/卸载、包下载校验与隔离执行、热激活及回滚运行实例、天气新闻持久化业务快照、生产端点/权限和 CDN 部署。本阶段保留当前运行路径，没有承诺组件数据已经全部离线可用。

## 独立复核与执行决策

最终独立审查提出 3 项 Important，均修复并补充红绿回归：预留恢复 alarm、BFCache 返回恢复、离线错过错峰后的重新分散（含没有页面在线通知的后台场景）。最终 386 项通过、2 项跳过，类型检查/双浏览器构建通过；没有延期的 Minor 项。

执行决策按发生顺序记录：

1. 应用工作区工具无法识别聚合目录内子仓库，使用相邻独立 Git 工作区。目的为保留主目录并行清理；代价是仍需之后合并本地分支。
2. 修改前基线中 native-model 测试仅因 CRLF 分隔失败，改用兼容行尾的正则。只调整测试解析；不改资源或运行行为。
3. 增加持久化 wakeScheduled，避免 worker 重建反复延后到期；代价为新增一个内部状态字段。
4. 增加可信页面的恢复联网通知消息；后台不依赖页面消息才能检查。代价为内部消息分支增加，但不开放 URL/公钥/列表控制。
5. 补充 rollbackFrom，以覆盖设计要求中高发布序号授权回滚；后续安装器必须接受这一经验证的目标，不能机械拒绝更低版本号。
6. 安装器、实际热切换和业务快照保持本次批准的阶段边界；用户整体热更新/离线目标仍需要后续阶段，不能因检查器通过而视为完成。
7. 缺少 Chrome 扩展、Firefox 实机及生产 CDN 环境，保留未验证状态；模拟和内置浏览器结果不能证明这些运行环境已兼容。

页面冒烟出现 `MutationObserver.observe` 参数非 Node 的控制台错误；修改前主目录对照页面也复现，来源尚未定位。现有桌面仍可显示；本阶段未修改相关组件运行路径。
