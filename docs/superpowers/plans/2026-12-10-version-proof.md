# xTab 版本加密票据 Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 不按安装 ID 放行，使用加密版本凭证领取壁纸票据。
**Architecture:** Web Crypto 生成 AES-GCM proof，Java Service 解密并校验时效、版本、Redis 重放及频率；沿用现有票据和媒体签名。
**Tech Stack:** TypeScript、Web Crypto、Java 21、Spring、Redis。
**Spec:** ../specs/2026-12-10-version-proof-design.md

## Global Constraints

协议 key 不能作为用户权限，不能复用服务端媒体签名 key；120 秒时差、241 秒 nonce TTL；最低版本默认 1.1.0；不按 ID 登记，不推送。

## Review Focus

- AES 的 AAD、IV、tag 和 Base64URL 在 JS/Java 一致。
- 缺少凭证不能退回旧匿名 fingerprint 入口。
- Redis 故障不能接受重放，所有写入都有 TTL。
- CORS 不扩大其他业务，原 Bearer 权限保留。
- 异步加密期间并发共用领票 Promise，失败重试生成新随机数。

## Task 1: 客户端证明

- [x] 新增 tests/client-proof.test.ts，解密实际领票正文验证版本、指纹、随机数和 AAD；先运行失败。
- [x] src/client-proof.ts 导出 createWallpaperProof(fingerprint): Promise<string>；src/wallpaper-service.ts 领票只发送 proof。
- [x] 更新票据并发测试以等待异步加密、比较解密后的指纹并验证新随机数；运行前端测试。

## Task 2: 后端验证与跨域

- [x] 修改 common CorsConfig 与 tools/VerifyXtabExtensionCors.java，验证任意扩展来源与其他业务隔离。
- [x] 新增 XtabClientProofService、实现与 Params；票据 Controller 先校验证明，保留原 signer。
- [x] 移除 dev/prod 中旧 ID 配置；协议默认值和可覆盖属性由 Service 注入，无需额外配置资源；离线 Java 检查真实 JS 密文及错误/限流/重放路径。

## Task 3: 交付

- [x] 前端全量测试、类型检查、构建；后端 Maven 编译和离线验证；本地 HTTP 联调证明请求至票据至签名资源。
- [x] 独立审查，修复问题；更新接口说明和两仓 CHANGELOG，只提交本地。

进度：用户确认接口范围后完成 CORS 修改，66 项来源边界检查通过；实际 TS→Java 密文互通与离线校验 137 项通过；前端 535 项通过、2 项跳过。Maven test 阶段通过（无 JUnit 测试源），两个独立扩展安装 ID 的本机 Spring HTTP→签名下载→单槽缓存联调通过（模拟 Redis/图片存储）。尚未部署或安装到用户浏览器。
