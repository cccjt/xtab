# 同浏览器自动登录与退出

当前客户端以本地会话为登录依据。显式登录/退出仍使用同浏览器绑定协议；启动和定时器不再探测浏览器会话。

## 使用行为

- 本地有会话即显示已登录，不额外调用 `/xtab/auth/browser/status`；不再通过轮询自动接续另一端登录或切换账号。
- 实际同步返回 401 时清理本地会话并弹出一次退出提示。本机内容保留供导出；断网、超时和 5xx 不注销。
- 可见页面和扩展后台只唤醒业务同步调度；未编辑数据的自动同步共享五分钟窗口，失败退避。新编辑和显式操作立即进入原有同步流程。
- 离线退出保存待发送的退出版本，恢复网络重试；较早的退出不会撤销后续新登录。
- 旧版首次接入时离线退出也保存退出意图；恢复后仅清理旧登录迁移，不撤销其后的显式登录。
- 显式切换账号前归档未上传内容；重新登录原账号后，可在“备份与恢复 → 恢复此账号未同步内容”找回，避免传给另一账号。
- Chrome、Edge、Firefox 等不同浏览器，以及同浏览器的不同配置文件相互独立。扩展不允许无痕运行，不把普通会话带入无痕窗口。

## 协议

兼容后端仍保留 `/xtab/auth/browser/status`，当前客户端不主动调用；显式 `/bind`、`/logout` 继续使用。三者均为 JSON POST，需要 `X-XTab-Browser-Request: 1`，响应禁止缓存。

浏览器凭证为后端生成的 256 位随机值，存于 api 主机的 `__Host-xtab-browser-v1` Cookie：Secure、HttpOnly、SameSite=Lax、Path=/、无 Domain、400 天（Chrome 允许的上限），每次 `status` 滑动续期。网页使用专用请求的 credentials=include；普通 API 保持 Bearer 与 credentials=omit。扩展经 cookies API 读取实际 Cookie，通过 `X-XTab-Browser` 仅发送至固定 API 主机，不使用本地存储里复制来的浏览器标识认证。

Redis 保存凭证对应的版本、独立 token 或退出记录，所有写入原子设置 400 天 TTL；`status` 命中有效会话时同时刷新记录 TTL 与 Set-Cookie。bind 必须先验证 Bearer；显式登录生成 isShare=false、`timeout=-1`（永久）的 Sa-Token，同一浏览器已有该账号有效 token 时直接复用，换票用的账号 token 在 bind 成功后作废；超级管理员仍按全局 7 天签发。旧版首次迁移不覆盖已有记录。logout 对浏览器标识和观察版本执行 CAS，仅注销命中的 token。status 对真实账号重新验证，服务故障不返回伪退出。

## 发布与验证

先发布 Java 后端，再发布网页与扩展。扩展新增 cookies 权限，升级后须按浏览器提示授权；本地开发需重新加载扩展。普通 localhost 预览不接入生产共享 Cookie。

前端验证：`pnpm test`、`pnpm typecheck`、`pnpm build`。后端：离线 Maven 编译 xtab 及依赖；`tools/VerifyXtabBrowserSession.java` 使用模拟 Redis 和账号数据验证真实 Service/Controller，不启动 Spring、不连接生产数据库。真实短信/密码登录及上线后的浏览器端到端验收需在发布后进行。
