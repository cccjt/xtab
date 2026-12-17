# 后端接口约定

> **宿主内部协议，禁止作为组件 SDK 文档发布。** 配置读取统一使用 `GET /xtab/config`，配置提交只使用 `POST /xtab/sync`；没有空闲轮询。组件仅通过 `cloudstrong` 操作自身配置，正文仍走独立数据接口。

本文描述扩展需要的 HTTP 协议。服务端可使用任意语言、框架和存储方式实现，不依赖特定后端项目、模块或表结构。本地桌面、备忘录和文件备份无需服务端；登录与云同步需要实现认证、桌面及独立备忘录接口，在线组件按需实现。

## 基础约定

- 使用 HTTPS。下文路径均相对于 API 根地址，JSON 请求使用 `Content-Type: application/json`。
- 需要登录的接口使用 `Authorization: Bearer <token>`；服务端从令牌识别用户，不接受客户端指定数据归属用户。客户端不发送 cookie。
- 除图片外，成功响应为 `{"code":200,"message":"成功","data":...}`。表格和示例中的响应结构均指外层 `data`，不能省略外层包装。
- 错误响应为 `{"code":401,"message":"登录已过期","data":null}`。建议 HTTP 状态码与错误码一致；客户端也识别 HTTP 200 中非 200 的业务错误码。约定 400 参数错误、401 会话失效、403 无权限、404 不存在、409 同步冲突、429 限流、502/503 数据服务不可用。
- 客户端请求超时为 15 秒，拒绝 HTTP 重定向。服务端应在此时间内返回结果或明确错误，不返回登录 HTML。
- 网页版需支持指定站点的 CORS 预检：`GET`、`POST`、`OPTIONS`，允许 `Content-Type` 和 `Authorization` 请求头。按实际部署配置来源，勿依赖 cookie 登录。
- 扩展版的 POST 同样会携带 `Origin`。后端仅在 `/xtab/**` 和 `/app/auth/**` 接入 `chrome-extension://*`、`moz-extension://*`，不登记或校验具体安装 ID；`home.cors.xtab-extension-origins` 与 `XTAB_EXTENSION_ORIGINS` 已移除。其他业务及网页来源配置保持原边界。
- CORS 只控制浏览器跨域接入，不作为身份凭证。壁纸领票验证下述加密版本凭证，受保护业务继续验证 Bearer 和管理员权限。代码生效需部署并重启后端；验证时先检查 `/xtab/wallpapers/official/ticket` 和 `/resolve` 成功，再确认封面与视频返回 200 / 206。
- 时间戳使用带时区的 ISO 8601 字符串；只有日期的字段使用 `YYYY-MM-DD`。缺失测量值用 `null`，不要用假数据或零代替。
- 所有发往自有后端的请求都携带 `X-XTab-Client` 请求头，用于告知服务端当前客户端形态，只作展示与兼容性判断，不参与鉴权：

  | 取值                                                                  | 含义                                               |
  | --------------------------------------------------------------------- | -------------------------------------------------- |
  | `web`                                                                 | 网页版（HTML），包括本地预览与 `xtab.ycwlsoft.com` |
  | `ext-chrome` / `ext-edge` / `ext-firefox` / `ext-opera` / `ext-brave` | 对应浏览器的扩展                                   |
  | `ext-vivaldi` / `ext-yandex` / `ext-360` / `ext-qq` / `ext-sogou`     | 对应国产或衍生 Chromium 浏览器的扩展               |
  | `ext-other`                                                           | 无法识别浏览器的扩展                               |

  服务端应把未知或缺失的值视为 `unknown`，不能据此拒绝请求。浏览器跨域部署时，预检响应需要允许该请求头（本项目 Spring 配置已用 `allowedHeaders("*")` 反射请求头）。

- 所有 `/xtab/**` 请求额外携带 `X-XTab-Version: <三段版本>`（当前为 `0.1.2`），供服务端做兼容性判断与联调核对；该值同样不参与鉴权，缺失或格式非法时按 `unknown` 处理，不能拒绝请求。`/app/**` 等其他共用接口**不发送**此请求头，服务端也不应据此改变这些接口的行为。
- 版本头只接受 `0` 或非零开头的三段十进制数字（如 `0.1.2`、`10.0.0`），每段最多 5 位；服务端只在 `/xtab/**` 内解析，`/xtab/init` 与 `/xtab/config` 会回显归一化后的 `clientVersion`。

## 官方壁纸版本凭证（待前后端配套发布）

`POST /xtab/wallpapers/official/ticket` 请求改为 `{proof:string}`。不再接受只有 `fingerprint` 的旧领票请求；已签发且未过期的票据仍可使用。响应仍是 `{ticket:string,expires:number}`，后续列表和续签携带 `X-Xtab-Ticket`，媒体继续使用短期签名 URL。

- 算法：AES-256-GCM，随机 12 字节 IV、128 位 tag；`proof = v1.base64url(iv).base64url(ciphertext+tag)`，Base64URL 无填充。
- AAD 为 UTF-8 `xtab:wallpaper-ticket:v1:POST:/xtab/wallpapers/official/ticket`。
- 明文 JSON：`{version,timestamp,nonce,fingerprint}`。扩展版本来自实际安装 manifest，网页版来自构建 package；时间戳为 Unix 整数秒，nonce 为每次重新生成的 32 位小写十六进制随机数，fingerprint 为本机持久的同格式随机标识。
- 服务端接受前后 120 秒时差；Redis 原子占用 nonce，241 秒后清理；按 fingerprint 每 60 秒最多 20 次。Redis 不可用返回 503，不能放弃重放检查。此限流不构成强防刷能力。
- 默认最低兼容版本 `0.1.2`，采用数值比较，后续版本无需逐次登记。`xtab.client-proof.minimum-version` 可提高最低版本；`xtab.client-proof.key` 可覆盖 Base64 编码的 32 字节协议 key，必须与客户端同步更新。
- 401 表示无证明、格式/认证失败、过期或重放，426 表示版本过低，429 表示过频，503 表示校验设施不可用。不发送明文凭证降级请求。

协议 key 随公开客户端分发，可被提取，不能证明官方插件身份。它与仅保存在后端的壁纸 HMAC 签名 key 完全独立，不能用于登录或管理员操作。CORS 是单独的浏览器接入规则，扩展安装 ID 不参与上述凭证或媒体签名计算。

上线需前后端配套更新：旧前端只发送裸指纹，更新后端后会被拒绝；新前端访问旧后端也无法领取新票据。升级失败仍保留已有本地壁纸或内置背景；这不是网络鉴权成功。部署与浏览器更新顺序需在发布前协调，不能开放旧入口作为长期后门。

## 初始化配置

`GET /xtab/config` 额外返回请求级 `location: { status: 'ok' | 'unavailable', source: 'ip', city }`。`city` 成功时包含 `name/latitude/longitude`，可包含 `admin1/country/countryCode/timezone/id`，失败为 `null`。该字段不含原始 IP，不进入默认 desktop、用户同步或公共响应缓存；定位失败不阻止配置返回。宿主校验后保存于本地运行缓存，通过只读 `GM_getLocation()` 提供给组件，不新增组件定位请求。实现与后端天气两小时缓存说明见 [共享定位](config-location.md)。

扩展与网页版启动恢复唯一一份本机配置；没有本机数据和配置缓存时，直接使用与后端同源生成的完整内置默认桌面，匿名离线首次打开也有完整分组。时间和搜索骨架仅作加载占位与背景兜底。页面打开后异步刷新 `/config`；已登录用户另外与自己的云端桌面同步。网络失败保留本地内容。

| 方法与路径 | 请求 | 响应 data |
| --- | --- | --- |
| `GET /xtab/init` | 无参数，不需要登录 | `{mediaVersion:string,clientVersion:string,components:[{id,version,sha256,hasPackage,openSource}]}` |
| `GET /xtab/config` | 无参数，不需要登录；可携带令牌获取当前登录状态 | `{version:string,desktop:Desktop,source:string,mediaVersion:string,components:ComponentManifestEntry[],auth:ConfigAuth,client:string,clientVersion:string}` |
| `GET /xtab/catalog` | 无参数，不需要登录 | `{version:string,catalog:CatalogItem[]}` |

新客户端启动只调用 `/config`，不再请求 `/catalog`，也不使用服务端下发的组件目录；`/catalog` 仅保留给旧客户端兼容。每次打开异步刷新统一配置，但只有带 `seed` 标记的未编辑初始桌面才能被默认值替换。已有用户桌面不因升级或配置刷新被覆盖；用户显式恢复默认布局/重置图标是独立操作。

插件启动仅对网络异常、408/429/5xx 做最多三次退避重试；配置字段校验失败、其他业务拒绝、本地落盘失败不重复下载。一次启动结束后，普通状态读取不重新开启请求；下次打开或显式重试才再次获取。接口数据不合法时继续保留本机或内置桌面，不恢复旧字段兼容来掩盖部署不一致。

- `client`：服务端回显从 `X-XTab-Client` 解析出的客户端渠道（如 `web`、`ext-chrome`），便于核对联调结果；客户端不使用该字段，也不因此缓存不同配置。
- `clientVersion`：服务端回显从 `X-XTab-Version` 归一化出的客户端版本，非法或缺失为 `unknown`；客户端不使用该字段，也不因此缓存不同配置。
- `components`：全部已发布云端组件的公开清单，每项为 `{id,version,sha256,hasPackage,openSource}`。`sha256` 是运行包 zip 的 SHA-256；无上传资源包时为空字符串，客户端只比较版本号。客户端页面打开时拉取一次，只更新本机已安装且版本或摘要不一致的组件，不再定时逐个查询详情。

- `desktop`：完整 v2 默认桌面，用于首次启动、恢复默认布局和重置图标，结构与下方桌面接口一致，按同一套规则校验。固定取服务端内置或挂载目录中的默认文件，不读取任何账号桌面；调整默认桌面直接改该文件。
- 响应带 `Cache-Control: private, no-store`。默认桌面校验失败时不使用半份配置，继续保留已有本机内容；无缓存首次启动仍能使用完整内置默认数据。`auth` 仅供当前请求会话处理，不写入公共配置缓存。
- 服务端实现建议把这三个文件放在可挂载的持久化目录（本项目为 `/xtab/config`），存在同名文件时优先于镜像内置资源，便于运维改配置而不重新发版；文件损坏或缺失时回退内置版本。

### 默认数据与升级发布

- 唯一业务来源是后端 `xtab/src/main/resources/xtab/default-desktop.json`；前端 `src/default-desktop.json` 是生成副本，禁止手工编辑。仅同步 `config.desktop`，不内置登录状态、渠道、组件发布清单或媒体版本等动态字段。
- `desktop.baseConfig` 保存桌面外观、布局、壁纸；`componentConfig` 按 `clock/search/hotSearch` 保存组件默认配置；`navConfig` 保存分组及实例，`storage` 保存公共本地状态，`notes` 保存便签。内置数据进入运行时后与接口数据一样经过校验、历史路径及官方组件迁移。
- `pnpm defaults:sync` 从相邻后端仓库生成完整副本；独立 CI 检出需设置 `XTAB_DEFAULT_DESKTOP_SOURCE` 指向本次后端发布的默认文件。缺少权威源时失败，不静默使用旧副本。
- `pnpm defaults:check` 核对后端文件与检入副本；比较全部 JSON 字段及数组顺序，忽略对象键顺序、缩进。不能依赖当前固定的 `version: "1"` 判断是否一致。
- `pnpm defaults:validate` 对生成副本执行真实客户端 `validateDesktop` 与初始化回归；生成/差异工具只做浅层协议检查，不取代该校验。
- `pnpm build` 自动生成副本、执行完整客户端校验，再构建本地验证包，不访问云端；它不代表已通过线上发布检查。
- **升级发布统一使用 `pnpm release`**：先生成并校验副本，再只读请求生产 `/xtab/config` 检查完整 `desktop`，通过后调用 `build:prepared` 构建浏览器包，不再次生成默认数据。接口失败、数据漂移、旧 `topSearch` 或已过期壁纸签名都会阻止此次 release；检查不修改线上数据，也不自动上传产物。`build:prepared` 和 `package:browsers` 仅是内部/本地打包入口，不能作为发布检查替代。
- 若服务端挂载文件覆盖了内置默认文件，发布前必须把权威文件和线上实际生效内容同步，不能绕过检查。临时壁纸签名不能作为永久默认地址；即使两份 JSON 一致也不代表资源长期可用。

## 登录与退出

| 方法与路径                       | 请求 JSON                                             | 响应 data            |
| -------------------------------- | ----------------------------------------------------- | -------------------- |
| `POST /app/auth/initialize`      | `{}`                                                  | `{publicKey:string}` |
| `POST /app/auth/sms/send`        | `{phone:string}`，字段为密文                          | `null`               |
| `POST /app/auth/sms/login`       | `{phone:string,smsCode:string}`，每个字段分别加密     | 登录结果             |
| `POST /app/auth/password-login`  | `{username:string,password:string}`，每个字段分别加密 | 登录结果             |
| `POST /xtab/auth/password-login` | 同上；xTab 客户端密码登录走这个入口                   | 登录结果             |
| `POST /app/auth/avatar`          | `{avatar:string}`，携带 Bearer 令牌                   | `null`               |
| `POST /app/auth/logout`          | `{}`，携带 Bearer 令牌                                | `null`               |

公钥使用 PEM 包装或纯 Base64 的 SPKI 格式。加密方式为 RSA-OAEP，摘要与 MGF1 摘要均为 SHA-256、空 label；各字段原文先编码为 UTF-8，加密后以 Base64 发送。私钥只保留在服务端。

当前界面接受大陆 11 位手机号（`1[3-9]` 开头）、6 位短信验证码和最多 100 字符的密码。密码登录的 `username` 字段也是手机号。服务端负责输入校验、短信发送限流、验证码校验及一次性消费。短信验证成功后，未注册手机号创建账号，已注册手机号返回已有账号；密码登录不自动注册。

xTab 的密码登录单独走 `POST /xtab/auth/password-login`，来源标定为 xTab：普通用户正常登录，环境管理员也能在这里登录；默认初始化配置由固定文件提供，与管理员桌面无关。PC 客户端 / 手机 App 的管理员限制不变。管理员用户名不是手机号，登录表单允许 3–32 位字母数字下划线账号。

登录结果示例（外层仍需 `code/message/data`）：

```json
{
  "token": "opaque-session-token",
  "userId": "user-123",
  "nickname": "用户昵称",
  "phone": "13800000000",
  "role": "user"
}
```

`token` 和 `userId` 必填，其他字段可省略。`userId` 应保持稳定，客户端用它区分云端账号与组件服务归属；推荐字符串。退出接口需撤销对应会话。客户端本机只保留一份配置：登录时由云端覆盖或上传，退出后清空并恢复默认桌面。

### 头像

登录结果与 `GET /app/auth/me` 的 `avatar` 字段是**字符串或 null**，客户端按以下两种形态渲染：

| 取值                                  | 含义                                                       |
| ------------------------------------- | ---------------------------------------------------------- |
| `preset:1` … `preset:8`               | 客户端内置的预设头像标识，图片资源在客户端，服务端只存标识 |
| `data:image/png\|jpeg\|webp;base64,…` | 客户端裁切压缩后的图片（160×160，通常不足 20 KB）          |
| `null` 或省略                         | 未设置，客户端显示昵称首字母                               |

`POST /app/auth/avatar` 请求 `{avatar:string}`，只作用于令牌对应的用户，不接受指定用户；传空串表示恢复默认头像（字段置空）。服务端应校验取值形状并限制长度（建议 ≤ 200 000 字符），拒绝 SVG、`http` 外链及其他任意字符串，避免把可执行内容或未受控的外链写进账号资料。成功返回 `data:null`，客户端随后重新渲染头像。

该接口上线前，客户端调用会失败并提示；旧版本客户端不认识 `avatar` 字段，会忽略它，不影响登录与同步。

## 桌面云同步

### GET /xtab/config 中的账号配置

公共 `desktop` 保持默认配置用途，已登录响应另外携带 `userDesktop: {revision,schemaVersion,snapshot,md5,updatedAt}`。它只来自当前令牌账号，置于公共缓存之外；访客或身份过期时省略。客户端只在本次响应身份匹配时消费，不能将账号配置写入公共默认缓存。

云端尚无配置时返回 `revision=0,snapshot=null`，不自动创建默认副本；已有记录返回完整快照，不使用摘要查询或省略正文。登录时云端已有配置则应用并保留本地恢复副本；云端为空只上传真实编辑。普通打开时遇到本地未提交编辑与远端变更，保留本机并显示冲突。迟到响应不能回滚新编辑或已完成上传的基线。

启动与显式配置刷新获取一次；没有周期查询。配置失败保留当前本机内容。公共默认、账号配置、独立正文各自隔离。

### POST /xtab/sync

仅登录账号可调用。旧 `GET/POST /xtab/desktop` 路由已移除，开发阶段不提供旧宿主兼容路径。

请求为 `{baseRevision:number,schemaVersion:2,snapshot:Desktop}`。`baseRevision` 是客户端上次读取的云端版本；首次保存为 0。

新版云端桌面 `notes` 固定为空数组，`storage` 不包含 `db:notes` 正文摘要，已迁移组件中的旧备忘录副本也不再上传。完整本地备份仍包含备忘录。旧云端快照先成功迁入下方独立接口，再以桌面 CAS 清理旧正文；新接口尚未实现时保留旧内容并报告同步失败。

- 服务端必须原子比较版本并写入：匹配时保存快照，版本加 1；不匹配返回 HTTP 409，不能覆盖其他设备的修改。
- 同一账号并发首次保存时，只能有一次成功；失败请求应返回 409。
- 成功返回与 `userDesktop` 相同的结构，版本和快照必须对应本次实际写入。客户端直接使用已确认的 `baseRevision` 提交，不预读。遇到 409 只通过 `config` 获取当前冲突版本；内容相同可确认丢失的上传回执，其余由用户选择。
- 不能用客户端时间戳决定覆盖顺序，也不能把不同用户的数据合并。

`Desktop` 的 v2 结构：

```typescript
type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
interface Desktop {
  schemaVersion: 2
  baseConfig: Record<string, Json>
  componentConfig?: {
    clock?: Record<string, Json>
    search?: Record<string, Json>
    hotSearch?: Json[]
  }
  navConfig: Record<string, Json>[]
  storage: Record<string, Json>
  notes: Json[]
}
```

`baseConfig` 保存桌面设置，顶层 `componentConfig` 按组件保存时钟 `clock`、搜索 `search`（含 `searchEngine` 与 `useSearch`）和话题热榜 `hotSearch` 配置；`navConfig` 保存分组及图标，`storage` 保存允许同步的组件状态，`notes` 保存备忘录。热榜字段统一为 `hotSearch`，不保留 `topSearch` 读取兼容；本机启动骨架使用 `baseConfig.hotSearch`。旧快照仍可在 `baseConfig` 中保存 `time`、`search`、`searchEngine`、`useSearch`，客户端优先读取 `componentConfig` 并兼容这些字段。字段须完整往返，不能仅保存布局或丢弃组件配置。云端新闻组件独立保存 `subscriptions`，不读取此热榜配置字段。

完整有效示例见 [服务端默认桌面资源](../../ycwlsoft-java/xtab/src/main/resources/xtab/default-desktop.json)，校验规则及存储键白名单见 [快照模型](../src/native-model.ts) 的 `validateDesktop` 和 `STORAGE_KEYS`。实现其他语言的服务端时，应按这些规则校验：JSON 编码最大 4 MiB、最多 30 个分组、每组最多 200 个图标、全局唯一 ID、禁止嵌套文件夹、凭据字段及执行型 URL，并检查设置结构、便签内容和组件存储白名单。不要把示例中的字段替换成空对象后当作合法快照。

客户端可读取并迁移历史 `schemaVersion:1`，兼容其结构的定义见 [旧快照模型](../src/model.ts)；新服务可仅接收 v2 写入。令牌、密码、验证码、本机附件及本地同步元数据不属于云端快照，本机壁纸地址会在上传前转换。

## 在线组件接口（按需实现）

以下接口除监控外均不要求登录。没有接入的数据源应返回明确错误或组件约定的不可用状态，不能生成示例新闻、天气或行情冒充结果。请求数量、超时、缓存及上游凭据由服务端控制。

### 天气

| 方法与路径 | 查询参数 | 响应 data |
| --- | --- | --- |
| `GET /xtab/widgets/weather/cities` | `q`：城市关键词，2–80 字符 | `{query,source,status,cities:City[]}`，最多 20 项 |
| `GET /xtab/widgets/weather/location` | 无，由服务端解析当前请求 IP | `{status:"ok",source:"ip",city:City}`；无法定位时 `{status:"unavailable",city:null,message}`，响应须 `Cache-Control: no-store` |
| `GET /xtab/widgets/weather` | `latitude`、`longitude`：有效经纬度 | 天气对象 |

`City` 字段：`id`、`name`、`admin1`、`country`、`countryCode`、`latitude`、`longitude`、`timezone`。名称和时区是字符串，经纬度是有限数字；时区使用 IANA 名称，例如 `Asia/Shanghai`。

天气对象包含 `source`、`sourceUrl`、`license`、`status`（`ok` 或 `partial`）、`message`、`latitude`、`longitude`、`timezone`、`updatedAt`，以及：

| 字段            | 内容                                                                                                                  |
| --------------- | --------------------------------------------------------------------------------------------------------------------- |
| `current`       | `time, temperature, weatherCode, isDay, feelsLike, humidity, pressure, windSpeed, windDirection, precipitationAmount` |
| `hourly`        | 最多 24 项，每项 `time, temperature, weatherCode, isDay, precipitationProbability, windSpeed, windDirection`          |
| `forecast`      | 最多 7 项，每项 `date, weatherCode, low, high, sunrise, sunset, windSpeed, precipitationProbability`                  |
| `precipitation` | `{resolution:"hourly",hours:[{time,probability,amount}]}`                                                             |
| `airQuality`    | 缺少数据时为 `{value:null,status:"unavailable"}`，同时使用 `status:"partial"` 并说明原因                              |

`isDay` 为布尔值，`weatherCode` 为 WMO 天气代码；温度为摄氏度、风速 km/h、风向度数、湿度及降水概率为 0–100、气压 hPa、降水量 mm。

### 汇率

| 方法与路径 | 查询参数 | 响应 data |
| --- | --- | --- |
| `GET /xtab/widgets/exchange/rates` | `base`：基准币种；`symbols`：逗号分隔币种 | `{base,date,rates,source,status,updatedAt,refreshAfterSeconds}` |
| `GET /xtab/widgets/exchange/history` | `base,currency,days`，days 为 1–366 | `{base,currency,source,status,updatedAt,resolution:"daily",points:[{timestamp,rate}]}` |

币种使用大写代码。`rates` 为币种到正数汇率的映射，例如 `{"USD":0.14}`；含义是 **1 单位 base 可兑换多少目标货币**。历史 `rate` 也使用同一方向；客户端负责按组件需要反向展示。`date` 为实际数据日期，`updatedAt` 为取数时间。当前组件展示每日参考汇率，不将其标成实时交易报价或小时走势。

### 英语词典

`GET /xtab/widgets/dictionary?word=hello`，word 接受最多 60 字符的英语单词及连接符。响应 data 是数组：

```json
[
  {
    "word": "hello",
    "phonetic": "həˈləʊ",
    "phonetics": [],
    "meanings": [
      {
        "partOfSpeech": "interjection",
        "definitions": [{ "definition": "A greeting.", "example": "Hello, friend!", "synonyms": [], "antonyms": [] }],
        "synonyms": [],
        "antonyms": []
      }
    ],
    "license": { "name": "实际许可名称", "url": "https://provider.example/license" },
    "sourceUrls": ["https://provider.example/word/hello"]
  }
]
```

以上仅为结构示例。实现时填写真实释义、许可和来源；缺少许可时可返回 `license:null`，不能伪造归属。当前前端的例句校验器限制来源域名，替换词典提供方时需同步检查组件的来源校验。没有结果返回 404；当前不需要实现音频代理。

### 名画

`GET /xtab/widgets/artworks` 返回 `{source,status,updatedAt,items:Artwork[]}`。

`Artwork` 字段：`id`、`title`、`artist`、`date`、`medium`、`collection`、`credit`、`license`、`licenseURL`、`sourceURL`、`apiURL`、`image`。文字字段使用字符串，`id` 为稳定的数字标识（图片路径白名单仅接受数字 ID）。当前组件按公有领域藏品展示，服务端应提供对应真实授权及来源。

`image` 为自有 API 的相对路径，例如 `/xtab/widgets/artworks/435882/image`。对应 `GET /xtab/widgets/artworks/{id}/image` 返回 `image/jpeg` 二进制，不包装 JSON，也不重定向到第三方域名。未找到图片返回 404。前端目前将未知图片宽高保持为 `null`。

### 热搜

| 方法与路径 | 查询参数 | 响应 data |
| --- | --- | --- |
| `GET /xtab/widgets/hot/categories` | 无 | `{status:"ok",data:Board[]}` |
| `GET /xtab/widgets/hot/list` | `id`：榜单 ID；`size`：1–50，默认 50 | `{status,data:HotItem[],message,updatedAt,sourceUrl,refreshAfterSeconds}` |

这里的 `data` 数组在业务对象内部，完整响应为 `{"code":200,"message":"成功","data":{"status":"ok","data":[...]}}`，不要少解包或多解包一层。

- `Board`：`id,name,type,category,icon,status,message,sourceUrl`。名称、类型、分类均为字符串；`icon` 使用已打包资源路径或允许的图片 data URL，不能直接引用第三方图片。
- `HotItem`：`id,index,title,link,hotValue`。`index` 是从 1 开始的排名，`hotValue` 为可直接展示的热度字符串，`link` 为可安全打开的 HTTP(S) 网页。
- 目录中可用榜单 `status:"available"`，不可用为 `"unavailable"`。列表成功使用 `status:"ok"`；不可用时返回 `status:"unavailable",data:[],message:"具体原因",updatedAt:null`。
- 保持用户订阅 ID 稳定：现有默认百度 `Jb0vmloB1G`、微博 `KqndgxeLl9`、抖音 `DpQvNABoNE`；知乎目录 ID 为 `zhihu`。可增加平台，但不能重用旧 ID 指向另一榜单。未知旧订阅应明确不可用。
- `updatedAt` 表示实际取数时间，`sourceUrl` 标明原始平台；无法读取时不得继续把旧数据当作实时结果。

### 壁纸库

壁纸库是参考前端的图片消费协议，公开列表接口返回 `{status,data,count,message,updatedAt}`；`data` 每项为 `{_id,raw,thumb,name,type}`，`type` 为 1=静态、3=纯色、4=自定义。扩展内安装包允许直连以下两个公开源，网页版必须经自有后端代理：

| 方法与路径 | 查询参数 | 说明 |
| --- | --- | --- |
| `GET /xtab/widgets/wallpapers/bing/list` | `page`、`size` | 必应官方每日图，只有最近 8 天，不伪造历史分页 |
| `GET /xtab/widgets/wallpapers/bing/today` | 无 | 今日必应壁纸与版权信息 |
| `GET /xtab/widgets/wallpapers/wallhaven/list` | `page`、`size`、`category`、`sort`、`seed` | Wallhaven 公开 SFW 榜单，固定 `purity=100`；分类为 4k/landscape/nature/anime/minimal/pattern/cosplay |

第三方图片只允许 `www.bing.com`、`cn.bing.com` 的 `/th` 路径和 `w.wallhaven.cc`、`th.wallhaven.cc` 的 `/full`、`/lg`、`/orig`、`/small` 路径；服务端不代理任意 URL，也不跟随跳转。

收藏、上传与自定义列表需要 Bearer 令牌：

| 方法与路径 | 请求 | 响应 data |
| --- | --- | --- |
| `GET /xtab/wallpapers/mine` | 无 | `{items:[{id,url,thumb,name,type,createdAt}]}`，当前账号上传的自定义壁纸；`type=2` 视频、`4` 图片 |
| `POST /xtab/wallpapers/upload` | multipart：`file`，可选 `name`，最多 2 GB，JPG/PNG/WebP/GIF/AVIF 图片或 MP4 视频 | `{id,url,thumb,name,type}`，视频 `type=2`、图片 `4` |
| `POST /xtab/wallpapers/mine/delete` | `{id}` | 删除本人自定义壁纸及收藏引用 |
| `GET /xtab/wallpapers/favorites` | 查询 `page`、`size` | 参考产品 列表协议 `{data:[{_id,type,raw,thumb,name,source}],count}` |
| `POST /xtab/wallpapers/favorites` | `{source,id,name,type,raw,thumb}`；`source` 为 custom/bing/wallhaven/color | 收藏重复时幂等返回；线上壁纸由服务端下载原图到自有存储，纯色只保存渐变 |
| `POST /xtab/wallpapers/favorites/delete` | `{id}` | 取消收藏 |
| `GET /xtab/wallpapers/images/{id}` | 无，公开 | 图片二进制；`id` 为 32 位不可枚举公开 ID，不返回存储对象名，也不接受令牌参数 |

自定义图片写入现有存储后端（阿里云 OSS / 本地磁盘 / 百度网盘），服务端记录写入时的存储快照，切换存储后仍按原后端读取。图片接口不要求登录，因此不得把个人图片当作访问控制对象；ID 只用于降低枚举概率。删除自定义壁纸会同时删除引用它的收藏记录。收藏原图和自定义图片都受 20 MB 上限，收藏的第三方地址只接受上述固定主机。该接口不新增独立文件系统、不写 Redis，也不返回对象存储 key。

### 服务器监控

`GET /app/server/nodes` 需要 Bearer 令牌，仅返回当前账号有权读取的节点。响应 data 是数组，每项为：

```json
{ "name": "服务器", "online": true, "lastCpu": 12.5, "lastMem": 43.2, "lastDisk": 61.0, "lastReportAt": "2026-12-05T08:00:00Z" }
```

利用率字段为 0–100 的数字或 `null`。不需要向扩展提供主机地址、密码或运维配置。当前原生组件最多展示前 8 个节点，脚本监控最多取前 50 个；未提供的历史及吞吐量保持为空。

股票、赛事等尚无前端消费协议，不需要为了接入本扩展实现占位接口。新增能力时须先约定路径与字段，再添加宿主路由白名单。

## 接入自己的服务地址

当前构建默认使用 `https://api.ycwlsoft.com`，不是设置页可动态修改的地址。使用自己的后端时，至少同步调整：

1. [src/auth.ts](../src/auth.ts) 的 `ORIGIN`：JSON 接口根地址。
2. [src/native-widget-service.ts](../src/native-widget-service.ts) 的名画图片地址拼接；若更换数据提供方，还需核对其中固定的来源字段和组件校验器。
3. [public/manifest.json](../public/manifest.json) 的 `host_permissions`，以及 CSP 的 `connect-src`、`img-src`、`media-src` 白名单。
4. [native/builtin-runtime.js](../native/builtin-runtime.js) 的图片请求来源白名单，以及 [tools/prepare-native-widgets.mjs](../tools/prepare-native-widgets.mjs) 生成的组件页 CSP；运行 `node tools/prepare-native-widgets.mjs` 同步 `public/builtin/` 交付资源，不能只改生成文件。
5. 服务端及网页部署层的 CORS / CSP：放行自己的网页来源及 API 域名，不使用任意来源通配。
6. 更新与域名相关的测试断言，执行 `pnpm test` 和 `pnpm build`，重新加载扩展。

组件内部的 `/api/...` 是本地桥接标识，不是要额外实现的 HTTP 接口；实际请求由宿主映射到本文的 `/app/...` 路径。请保持宿主白名单和脚本隔离，不通过开放任意 URL 代理完成适配。

## 独立备忘录文件接口

认证沿用 Bearer 令牌，用户身份只能由服务端确定，接口不接受用户 ID、磁盘路径或客户端指定文件名。响应 `Cache-Control: no-store`。此接口的版本和 MD5 与桌面配置完全独立。

### GET /xtab/notes

可选查询参数：`knownRevision`、`knownMd5`。完整响应：

```json
{
  "revision": 1,
  "md5": "32 位小写十六进制摘要",
  "updatedAt": "2026-12-05T10:00:00Z",
  "unchanged": false,
  "notes": [
    {
      "id": "note-1",
      "title": "示例",
      "content": "# Markdown\n也可保留 HTML 正文",
      "fixed": false,
      "deleted": false,
      "ct": 1796464800000,
      "ut": 1796464800000
    }
  ]
}
```

空账户返回 `revision:0, notes:[], md5:null, updatedAt:null`。已知版本和摘要均一致时返回 `unchanged:true, notes:null`，其余字段保留；不一致必须返回完整集合。读取故障、损坏索引或缺失正文文件返回错误，不能伪装为空集合。

### POST /xtab/notes

请求 `{baseRevision:number,notes:Note[]}`，成功响应与完整读取相同，新版本必须为 `baseRevision+1`。版本不匹配返回 HTTP 409，不能无条件覆盖。保存回执中的正文必须与提交一致。当前接口按集合提交；每篇在服务端保存为独立 JSON 文件，包含正文和元数据，未变化的文件可以复用。

每条记录的 `id` 为非空字符串或数值，字符串化后最长 100 字符、集合内唯一；`title`、`content` 必须是字符串，可保留 `fixed`、`deleted`、`ct`、`ut` 等 JSON 元数据。`content` 保存原始 Markdown 或兼容的 HTML，不能服务端转换后丢失格式。禁止凭据字段、原型污染键及可执行 HTML，限制与桌面快照的字段校验一致。`_meta` 为本地数据库内部标记，不上传为备忘录文件。最多 1000 条，集合 JSON 不超过 1 MiB，单个字符串最多 200000 字符；客户端仍保留完整本地快照容量限制。

文件保存必须原子提交：新正文写入成功后才发布集合索引与新版本；并发请求只能有一个成功。删除状态作为元数据保存；显式从集合移除的记录，其文件在索引提交成功后才可清理。文件名应由服务端生成，不能直接拼接用户标题或 `id`，文件不能公开静态访问。

迁移与重试规则：先确认独立接口保存成功，再清理旧桌面正文；失败保持本地及旧云端副本。同 ID 的不同旧内容保留副本，重复迁移不能重复创建。冲突由用户明确选择保留本机或云端，替换前保留本地备份。启动恢复和 3 秒防抖同样适用于备忘录；关闭页面不触发额外提交。

### Picsum 摄影图库

`GET /xtab/widgets/wallpapers/picsum/list?page=1&size=24`，公开接口，无需登录。页码限制 1–1000，size 限制 1–100。响应 data 为 `{status:"ok",data:[{_id,raw,thumb,name,type:1}],page,hasMore}`，没有虚构的总数。满页可继续请求，空页结束；上游错误返回失败，不作为空图库缓存。

客户端可以匿名直接调用 `https://picsum.photos/v2/list`（支持 CORS），失败再调用此接口。图片固定到 `/id/{id}/{width}/{height}`；保留作者名，不提供随机切换。相同分页结果缓存五分钟，并合并并发请求。

现有收藏接口增加 `source:"picsum"`。收藏仍需登录，由服务端保存图片；图片源仅接受 Picsum 固定 ID 路径，最多一次跳转到 `fastly.picsum.photos` 的固定图片路径。需要后端部署此版本后才能使用新来源的云收藏和代理回退。

来源文档：https://picsum.photos/ 。Wallhaven 分类分页继续沿用现有接口；随机单图服务不纳入图库。

### 组件富文本说明（2026-12-16）

`POST /xtab/plugin/save`、`POST /xtab/plugin/publish` 新增可选 `introduction:string`，内容为 JSON 数组字符串。作者详情与我的组件返回该字段；公开详情返回已审核的说明，公开列表不附带大体积图文。旧客户端不传时保留已有说明；传 `[]` 清空。

- 文字段：`{type:"text",text:string,format?:"paragraph"|"heading"|"bullet"|"ordered",runs?:[{text:string,bold?:boolean,italic?:boolean,underline?:boolean}]}`；runs 拼接必须等于 text，每段最多 1000 个片段。
- 图片段：`{type:"image",src:"assets/introduction-<hash>.png",caption:string}`；接受 assets/ 下 png/jpeg/webp 相对路径，拒绝越界路径、外链、SVG、HTML 或事件属性。兼容历史 `data:image/(png|jpeg|webp);base64,...`，编辑保存时迁移为 assets 文件。
- 限额：最多 40 段、20000 字、8 张图、每张编码 512 KiB、图注 500 字、整个 JSON 字符串 2 MiB。图片先在本机压缩，保存说明不发云端请求，提交审核才与组件一起上传。
- 审核中/驳回不会覆盖已发布图文及资源包；撤回恢复已发布版本，审核通过后图文和资源一起生效。新增实体字段由后端自动补列，客户端与服务端须一起更新。

- 保存说明仅写本机资源仓库。导出或送审时 ZIP 包含 `main.js`、`readme.html`、`introduction.json`、`assets/`；HTML 使用相对图片路径，结构数据用于无损恢复富文本。已有包内资源与新增截图合并，不因编辑说明覆盖原图标/音频。
- `GET /xtab/plugin/package/own?id=<pluginId>`：必须登录且为组件作者，返回当前（含待审）ZIP，响应 no-store；跨设备重打包时据此补齐原包。访客仍走公开 runtime 包，不可读未审核图片。
- 上传与审核通过前校验说明引用的图片确实在包中；缺图拒绝上传或上架。更新说明后上传失败，保留云端 ID、原包元数据和本机草稿，可对同一组件重试。
