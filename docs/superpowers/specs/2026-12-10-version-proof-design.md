# xTab 版本加密票据

用户要求取消扩展 ID 白名单，改用对称加密的版本凭证。选择 AES-256-GCM；单纯开放匿名领票不能满足此要求，HMAC 虽可校验完整性但不加密内容。

- CORS 仅在既有 `/xtab/**`、`/app/auth/**` 接入 Chrome/Firefox 扩展协议来源，不登记安装 ID。普通网页和其他业务接口保持原边界；登录仍验证 Bearer，会话不读取 Cookie。
- 网页和扩展统一提交 `{proof}` 到现有票据 POST，不保留仅 fingerprint 的绕过路径。proof 为 `v1.<base64url 12字节IV>.<base64url密文及128位tag>`。
- AES 明文为 `{version,timestamp,nonce,fingerprint}`：扩展版本取实际安装清单，网页版取 package.json，时间戳为整数 Unix 秒，nonce 为随机 16 字节小写 hex，fingerprint 沿用本地随机标识。每次领票生成新 IV/nonce。
- 固定 AAD：`xtab:wallpaper-ticket:v1:POST:/xtab/wallpapers/official/ticket`。接受服务器时间前后 120 秒；nonce 用 Redis SET NX + 241 秒 TTL 防重放，Redis 不可用返回 503。
- 版本是数值比较的三段版本，默认最低 1.1.0，可配置；高于最低版本无需逐次登记。客户端协议密钥与服务端壁纸签名密钥分离。协议密钥随公开包分发，可提取，不能证明官方客户端身份或替代账号授权。
- 成功解密后按 fingerprint 每分钟最多 20 次；计数及 TTL 用原子 Redis 脚本。避免把反向代理的共同出口 IP 当所有用户身份。该指纹可重置，限流仅控制正常客户端重复请求，不能替代网关防刷。错误不返回密文/密钥。
- 已签发票据、资源 HMAC、Range、单份本地持久缓存均保留。部署时前后端同批更新；旧前端仅发 fingerprint 会被明确拒绝，不回退绕过校验。版本不作为 AES 密钥。

验收：前后端 AES 互通；两种扩展 ID/Firefox 来源可通过 CORS；篡改、错误用途、无证明、过期、重放拒绝；其他业务来源仍拒绝；前端并发合并与失败重试有效；类型检查、构建及本地联调通过。只提交本地，不部署或推送。

实施状态：用户明确确认 `/xtab/**`、`/app/auth/**` 范围后，已完成协议校验与扩展协议来源接入，移除精确安装 ID 配置。两个不同 Chrome 扩展 ID 经本机 Spring HTTP 服务领票、下载及单槽缓存通过，Firefox 来源预检通过。联调使用模拟 Redis 与本地图片，不代表生产部署验收；旧插件与后端需要配套更新。
