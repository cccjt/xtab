# 注册登录与四类组件联调

## 认证流程

网页和扩展统一调用 `ycwlsoft-java` 的客户端接口：`POST /app/auth/initialize` 获取 RSA-OAEP SHA-256 公钥，`POST /app/auth/sms/send` 发送验证码，`POST /app/auth/sms/login` 短信验证。未注册手机号由后端验证后创建普通用户，已有用户直接登录，不新增第二套用户表或绕过短信验证。已有密码的账号使用 `POST /app/auth/password-login`。

界面默认显示“短信注册 / 登录”，校验大陆手机号及六位验证码，发码成功后倒计时 60 秒；服务端继续负责短信限流与验证码消费。登录过期可直接重新登录或退出回访客。密码与验证码不落盘，敏感输入在切换方式或关闭时清空；账号切换继续使用独立本地配置。

## 组件与实际检查

2026-12-05 已只读请求线上 `https://api.ycwlsoft.com/app/xtab/widgets`：城市、七日天气、参考汇率、汇率历史、英语词典、名画均返回 HTTP 200 / code 200。前端真实适配器已将天气、汇率及名画数据交给原生消费方校验通过，名画图片为有效 JPEG。空气质量及小时交易行情仍明确不可用。

发现并修正词典协议缺口：原生组件的例句选择器要求授权与来源，而旧后端剔除了这些字段。后端现保留 `license` 和 `sourceUrls`，来源仅允许 Wiktionary、Creative Commons、Dictionary API 的 HTTPS 地址，不转接音频；独立 Java 实例的新响应已通过前端例句消费校验。官方接口说明：[Free Dictionary API](https://dictionaryapi.dev/)。

天气运行时使用的 `weather` 存储项已加入宿主、运行页和 Java 校验器共同白名单，选定城市及天气状态可本地保存和随账号同步。

## 跨域与待发布项

检查时线上 `https://xtab.ycwlsoft.com` 的登录 OPTIONS 预检返回 403。后端新增仅适用于 `/app/auth/**`、`/app/xtab/**` 的限定来源规则：正式 xTab 域名，以及 localhost / 127.0.0.1 的 5173、5174、5175 预览端口；保留原有来源及鉴权，不扩大全局其他业务路由。可通过 `home.cors.xtab-origins` 覆盖。

新规则已用真实 Spring CORS 配置校验：指定来源通过，任意外站和其他业务路由拒绝。**代码尚未发布到生产，网页跨域及词典修复须发布后生效。** 本轮未发送真实短信、创建用户、提交真实密码，也未启动连接生产库的 Spring 应用。真实短信注册 / 登录及多设备同步验收需要用户操作。

## 可复查验证

- `pnpm test`、`pnpm build`。
- 设置 `XTAB_LIVE=1` 后运行 `pnpm exec vitest run tests/backend-live.test.ts`，仅调用自有公开只读组件接口。
- `tools/VerifyXtabBackend.java` 使用已编译后端类和依赖，独立检查 CORS 与词典，不启动 Spring / DB / Redis；输出 `artifacts/backend-integration/dictionary-updated.json`。
- 设置 `XTAB_DICTIONARY_FIXTURE=1` 后运行同一测试，使用上述实际样本核验原生例句选择器。
- Java 21 Maven 离线 `-pl app -am -DskipTests compile`。
