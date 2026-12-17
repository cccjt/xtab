# xTab 外部请求地址审计

2026-12-08 增量：统一组件检查器保留固定地址 `https://xtab.ycwlsoft.com/component-updates/v1/stable/index.json`，生产公钥尚未配置，因此当前不会请求。候选描述地址限制为 `https://xtab.ycwlsoft.com/component-assets/v1/{64位小写SHA256}/{文件名}.json`，本阶段只校验并输出，不下载。二者均不携带用户安装列表或登录信息；启用条件和缓存契约见 [组件更新交付说明](component-update-delivery.md)。以下历史统计是原审计快照，增量不代表生产服务已启用。

审计日期：2026-12-07（Asia/Shanghai）。依据本地源码、交付目录和相邻 Java `xtab` 模块静态核对；没有访问线上、登录账号、请求第三方或读取生产配置。本文中的地址模板是代码允许发起的入口，不代表打开页面会同时请求全部地址，也不证明服务当前可达。

`{…}` 表示运行时值，文字值均按调用处编码；方括号说明可选参数，实际 URL 不包含方括号。认证使用 `Authorization: Bearer {会话令牌}` 或 `X-Xtab-Ticket: {匿名票据}` 请求头，不把真实令牌写进文档。媒体签名只以占位符表示。

## 范围、数量与复现

- 浏览器第三方 JSON：4 个主机、5 种完整地址形式（Bing 的 n=1/n=8 分开计；Wallhaven 参数分支计一个模板）。其余组件业务由固定自有主机 `api.ycwlsoft.com` 处理。
- Java `xtab` 第三方上游：16 个模板、15 个主机，包含 Met 动态图片路径；不包含仅供用户点击的来源地址。
- 自有前端调用：40 个不同路径模板（36 个业务接口与 4 个媒体路径），含图片/视频资源，方法差异不重复计数；另外 2 个仅后端公开的入口在后文单列。
- [字面 URL 目录](external-url-inventory.json) 保存 `src/`、`native/`、`public/`（含 `builtin/assets`、`xtab/chunks`）及 `../ycwlsoft-java/xtab/src/main/java/`、`../ycwlsoft-java/xtab/src/main/resources/xtab/` 中每个 URL 字面片段的位置。2026-12-08 重新扫描 1,736 个文件、443 个不同片段。208 个解析出的 hostname **不是实际请求主机数量**：其中有示例、占位符、许可与隐私文档链接、XML 命名空间和 CSP 通配符；包含尚未启用的组件更新地址。
- 在 `xtab-crx` 执行 `node tools/audit-external-urls.mjs` 可重新生成。脚本只读固定目录并写 JSON，不联网、不执行被扫描代码；敏感查询参数值会遮蔽。扫描为字面定位，不是完整 JS/Java 数据流分析，拼接后的完整参数由本文补齐。
- 本文源码位置以仓库根目录为基准。下文 `W` = `../ycwlsoft-java/xtab/src/main/java/com/ycwlsoft/home/xtab/service/impl/XtabWidgetServiceImpl.java`；`H` = `../ycwlsoft-java/xtab/src/main/java/com/ycwlsoft/home/xtab/service/XtabHotSearchService.java`；`C` = `../ycwlsoft-java/xtab/src/main/java/com/ycwlsoft/home/xtab/controller/`。压缩 JS 行号很长时，JSON 另附列号。

## 一、浏览器直接请求第三方 JSON

| 完整地址模板（GET） | 实际条件 / 全部参数 | 源码位置 |
| --- | --- | --- |
| `https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=zh-CN` | 扩展壁纸列表直连；网页版及直连失败转自有后端。Bing 只提供最近 8 天，第二页不请求 | `native/content-api.js:58` |
| `https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=1&mkt=zh-CN` | 扩展今日壁纸卡片；失败转自有后端 | `native/content-api.js:70` |
| `https://wallhaven.cc/api/v1/search?purity=100&page={1..1000}&categories={111或010或001或100}&atleast={1920x1080或3840x2160}&sorting={toplist或random}` | 扩展直接列表；有主题时另有 `q={landscape或nature或minimalism或pattern或cosplay}`；random 另有 `seed={最多9位数字}`。所有变体见下表；失败走后端 | `native/content-api.js:83`、`:129` |
| `https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrsearch={编码后的主题和filetype:bitmap}&gsrnamespace=6&gsrlimit={size}&gsroffset={(page-1)*size}&prop=imageinfo&iiprop=url%7Csize%7Cmime&iiurlwidth=480` | 扩展和网页版都可直连；普通图库 size=1..24，主题取空字符串/nature/city/space/animal/minimal，非法主题回退 landscape；混合精选固定 landscape、size=8，直接图库 landscape、size=24。`URLSearchParams` 把空格编码为 `+` | `native/content-api.js:103`；`native/picsum-gallery.js:2` |
| `https://picsum.photos/v2/list?page={1..1000}&limit={1..100}` | 宿主在扩展/网页均先尝试直连；失败回退自有后端，通常界面 size=24；禁止 HTTP 重定向的限制针对 JSON 请求 | `src/picsum.ts:13`、`:20` |

Wallhaven 查询分支（参数顺序不影响语义）：

| 分类 | `categories` | `atleast` | `q` | 额外参数 |
| --- | --- | --- | --- | --- |
| 默认/热门 | 111 | 1920x1080 | 不传 | `purity=100&page={页码}&sorting=toplist`，或 `sorting=random&seed={数字}` |
| 4k | 111 | 3840x2160 | 不传 | 同上 |
| anime | 010 | 1920x1080 | 不传 | 同上 |
| people | 001 | 1920x1080 | 不传 | 同上 |
| general | 100 | 1920x1080 | 不传 | 同上 |
| landscape/nature/pattern | 111 | 1920x1080 | 同分类 | 同上 |
| minimal | 111 | 1920x1080 | minimalism | 同上 |
| cosplay | 前端 111；Java 010 | 1920x1080 | cosplay | 现有两端差异，本文如实记录，没有修改 |

旧分类 `id:2278/1/12757/869/711/37/65348` 分别映射 minimal/anime/cosplay/pattern/landscape/nature/4k。直连请求不带 size，后端也不向 Wallhaven 转发 size，只在收到列表后截取。

## 二、浏览器直接加载的图片与视频

| 完整地址 / 动态模板 | 触发方式与边界 | 源码位置 |
| --- | --- | --- |
| `https://www.bing.com/th?{Bing响应images[].url中的全部查询参数}` | 背景原图；缩略图在同一完整地址追加 `&w=360&h=202`。上游响应控制 id 等参数，代码不生成固定 id，也不裁剪原查询串 | `native/content-api.js:48`、`:50`；`W:207` |
| `https://w.wallhaven.cc/full/{上游path中的子目录和文件名}` | Wallhaven 原图，通常形如 `/full/{前缀}/wallhaven-{id}.{扩展名}`；精确路径由响应决定 | `native/content-api.js:94`；`W:264` |
| `https://th.wallhaven.cc/{上游thumbs.large或thumbs.original中的路径}` | Wallhaven 缩略图；后端明确检查此主机，前端直接结果保留上游 thumb，最终仍受 CSP 限制 | `native/content-api.js:95`；`W:265` |
| `https://picsum.photos/id/{图片数字ID}/{宽}/{高}` | 摄影壁纸；宽高按原图等比缩放，长边不超过 1920 | `src/picsum.ts:7`、`:9` |
| `https://picsum.photos/id/{图片数字ID}/480/270` | 摄影壁纸缩略图 | `src/picsum.ts:9` |
| `https://fastly.picsum.photos/{图片服务实际重定向路径及查询串}` | 图片元素可跟随 Picsum 服务响应到此 CDN；源码只放行主机，没有固定 CDN 路径/HMAC，不能离线编造完整实际地址 | `public/manifest.json:22`、`:43`；`public/xtab/index.html:11` |
| `https://upload.wikimedia.org/{imageinfo.url或thumburl返回路径及查询串}` | Commons 原图/缩略图；普通列表只接受 jpeg/png/webp 原图，混合图库接受 image 类型并可能把缩略宽度换成 1280px | `native/content-api.js:110`；`native/picsum-gallery.js:8` |
| `https://thumb.wikimedia.org/{上游缩略图路径及查询串}` | 仅属于媒体策略允许的动态目标；没有在本地代码中构造固定请求，是否出现取决于响应 | `public/xtab/index.html:11`；`native/network-policy.js:4` |
| `https://cn.bing.com/{服务返回或已保存的Bing图片路径及查询串}` | 仅图片 CSP 放行；源码生成地址采用 www.bing.com，不应把 cn 主机声称为固定 JSON 调用 | `public/manifest.json:43`；`public/xtab/index.html:11` |
| `https://api.ycwlsoft.com/xtab/widgets/artworks/{436535或436532或436121或435882}/image` | 藏品图片先经自有后端，浏览器不直接取 Met 图片；原生组件 fetch 允许此路径 | `src/native-widget-service.ts:61`；`native/builtin-runtime.js:20`；`C/XtabWidgetController.java:42` |
| `https://api.ycwlsoft.com/xtab/wallpapers/images/{32位十六进制ID}` | 用户上传壁纸；可由 CSS 背景、img 或 video 加载，视频支持 Range | `C/XtabWallpaperController.java:51`；`src/wallpaper-service.ts:7` |
| `https://api.ycwlsoft.com/xtab/wallpapers/official/media/{32位十六进制ID}?e={到期Unix秒}&f={32位指纹}&s={HMAC签名}` | 官方视频；可能多次 Range 请求，路径/参数相同 | `C/XtabOfficialWallpaperController.java:107`；`service/impl/XtabOfficialWallpaperSigner.java:169`（同 W 所在模块） |
| `https://api.ycwlsoft.com/xtab/wallpapers/official/cover/{32位十六进制ID}?e={到期Unix秒}&f={32位指纹}&s={HMAC签名}` | 官方封面；无封面时为空，不请求 | `C/XtabOfficialWallpaperController.java:119`；`service/impl/XtabOfficialWallpaperServiceImpl.java:191` |

后端 Wallhaven 上游失败兜底快照的每条完整原图和缩略图地址也在 JSON 盘点中（`../ycwlsoft-java/xtab/src/main/resources/xtab/wallhaven.json`），这些是后端回退候选，不随初始化配置下发，也不是页面启动时必定加载的全集。

图片 URL 来自实时响应、用户历史桌面、收藏、服务端初始化配置，集合不是静态有限列表。本文列出程序确定的路径模板、参数和允许主机；无法在不读取这些运行时数据的情况下给出每张图的实际 ID、文件名和签名。`blob:`、`data:`、扩展自身 `/xtab/`、`/builtin/` 资源不向外网请求。字体、天气图标、热榜图标、动画和世界时钟地图为本地资源。

## 三、浏览器请求自有业务 API（完整域名）

统一传输见 `src/auth.ts:4`、`:8`：JSON GET/POST，`credentials:'omit'`、`redirect:'error'`。登录态只在宿主使用。下表查询参数已全部列出；POST 表示请求体，参数不附加在地址后。

| 方法 | 完整 URL 模板 | 查询 / 请求体说明 | 调用位置 |
| --- | --- | --- | --- |
| POST | `https://api.ycwlsoft.com/app/auth/initialize` | `{}`，领取密码加密公钥 | `src/auth.ts:10` |
| POST | `https://api.ycwlsoft.com/app/auth/sms/send` | RSA 加密 phone | `src/auth.ts:18` |
| POST | `https://api.ycwlsoft.com/app/auth/sms/login` | RSA 加密 phone、smsCode | `src/auth.ts:20` |
| POST | `https://api.ycwlsoft.com/xtab/auth/password-login` | RSA 加密 username、password | `src/auth.ts:20` |
| POST | `https://api.ycwlsoft.com/app/auth/logout` | `{}`，会话头 | `src/coordinator.ts:168` |
| POST | `https://api.ycwlsoft.com/app/auth/avatar` | avatar，仅预设或受限 data URL | `src/coordinator.ts:177` |
| GET | `https://api.ycwlsoft.com/xtab/config` | 无查询 | `src/init-config.ts:62` |
| GET | `https://api.ycwlsoft.com/xtab/catalog` | 无查询 | `src/init-config.ts:80` |
| GET / POST | `https://api.ycwlsoft.com/xtab/desktop` | GET 可加 `?knownMd5={摘要}&knownRevision={版本}`；POST baseRevision、schemaVersion、snapshot | `src/coordinator.ts:87` |
| GET / POST | `https://api.ycwlsoft.com/xtab/notes` | GET 可加 `?knownMd5={摘要}&knownRevision={版本}`；POST baseRevision、notes | `src/notes-sync.ts:57` |
| GET | `https://api.ycwlsoft.com/app/server/nodes` | 无查询；监控卡片只读 | `src/native-monitor-service.ts:16`；`src/widget-service.ts:20` |
| GET | `https://api.ycwlsoft.com/xtab/widgets/weather/location` | 无查询；后端读请求 IP，经离线 GeoIP 库匹配城市，必要时查城市上游 | `src/native-widget-service.ts:15` |
| GET | `https://api.ycwlsoft.com/xtab/widgets/weather/cities?q={城市关键词}` | q | `src/native-widget-service.ts:14` |
| GET | `https://api.ycwlsoft.com/xtab/widgets/weather?latitude={纬度}&longitude={经度}` | latitude、longitude | `src/native-widget-service.ts:16` |
| GET | `https://api.ycwlsoft.com/xtab/widgets/exchange/rates?base={基准币种}&symbols={逗号分隔币种}` | base、symbols，URLSearchParams 编码逗号 | `src/native-widget-service.ts:17` |
| GET | `https://api.ycwlsoft.com/xtab/widgets/exchange/history?base={基准币种}&currency={目标币种}&days={天数}` | period 转 days：48h=2、week/1w=7、month/1m=30、quarter/3m=90、6m=180、year/1y=365；默认30 | `src/native-widget-service.ts:18` |
| GET | `https://api.ycwlsoft.com/xtab/widgets/artworks` | 无有效查询字段 | `src/native-widget-service.ts:19` |
| GET | `https://api.ycwlsoft.com/xtab/widgets/dictionary?word={英文单词}` | word | `src/native-widget-service.ts:20` |
| GET | `https://api.ycwlsoft.com/xtab/widgets/hot/categories` | 无有效查询字段 | `src/native-widget-service.ts:21` |
| GET | `https://api.ycwlsoft.com/xtab/widgets/hot/list?id={榜单ID}&size={1..50}` | id、size | `src/native-widget-service.ts:22` |
| GET | `https://api.ycwlsoft.com/xtab/widgets/wallpapers/bing/list?page={页码}&size={数量}` | 后端最多8项；前端对页码/数量有限制 | `src/wallpaper-service.ts` action=bing；`C/XtabWidgetController.java:45` |
| GET | `https://api.ycwlsoft.com/xtab/widgets/wallpapers/bing/today` | 无查询 | `src/wallpaper-service.ts` action=bingToday；`C/XtabWidgetController.java:48` |
| GET | `https://api.ycwlsoft.com/xtab/widgets/wallpapers/wallhaven/list?page={页码}&size={数量}&category={分类}&sort={排序}&seed={种子}` | 所列5字段；缺省文本为 `''`，URL 中可出现空值 | `src/wallpaper-service.ts` action=wallhaven；`C/XtabWidgetController.java:51` |
| GET | `https://api.ycwlsoft.com/xtab/widgets/wallpapers/picsum/list?page={页码}&size={数量}` | 直连 Picsum 失败时回退 | `src/picsum.ts:25` |
| GET | `https://api.ycwlsoft.com/xtab/wallpapers/mine` | 会话头，无查询 | `C/XtabWallpaperController.java:26` |
| POST | `https://api.ycwlsoft.com/xtab/wallpapers/upload` | multipart file；当前前端没有额外 name 字段 | `src/wallpaper-service.ts` uploadWallpaper；`C/XtabWallpaperController.java:29` |
| POST | `https://api.ycwlsoft.com/xtab/wallpapers/mine/delete` | id | `C/XtabWallpaperController.java:39` |
| GET / POST | `https://api.ycwlsoft.com/xtab/wallpapers/favorites` | GET `?page={页码}&size={数量}`；POST source、id、name、type、raw、thumb | `C/XtabWallpaperController.java:42`、`:45` |
| POST | `https://api.ycwlsoft.com/xtab/wallpapers/favorites/delete` | id | `C/XtabWallpaperController.java:48` |
| POST | `https://api.ycwlsoft.com/xtab/wallpapers/official/ticket` | fingerprint；返回匿名票据 | `C/XtabOfficialWallpaperController.java:41` |
| GET | `https://api.ycwlsoft.com/xtab/wallpapers/official/list?page={页码}&size={数量}` | 匿名票据头 | `C/XtabOfficialWallpaperController.java:50` |
| GET | `https://api.ycwlsoft.com/xtab/wallpapers/official/resolve?id={32位十六进制ID}` | 匿名票据头；换新媒体签名 | `C/XtabOfficialWallpaperController.java:61` |
| GET | `https://api.ycwlsoft.com/xtab/wallpapers/official/permission` | 访客或带会话头的管理员权限查询 | `C/XtabOfficialWallpaperController.java:71` |
| POST | `https://api.ycwlsoft.com/xtab/wallpapers/official/upload` | multipart file、可选 cover/name | `C/XtabOfficialWallpaperController.java:78` |
| POST | `https://api.ycwlsoft.com/xtab/wallpapers/official/delete` | id | `C/XtabOfficialWallpaperController.java:92` |
| POST | `https://api.ycwlsoft.com/xtab/wallpapers/official/update` | id、可选 name/sort | `C/XtabOfficialWallpaperController.java:99` |

另有上节的 4 个自有媒体路径。后端还公开 `https://api.ycwlsoft.com/xtab/widgets/exchange?base={基准币种}&symbols={币种列表}`（rates 的别名，`C/XtabWidgetController.java:30`）及 `https://api.ycwlsoft.com/xtab/widgets/providers`（`:57`），本次没有在当前前端发现对应调用，不能计为自动发生的请求。

## 四、Java 后端向第三方发出的上游请求

这些请求发生在服务器，不由用户浏览器直连。均为 GET。W 的 JSON 客户端固定白名单、不跟随重定向、8 秒超时、有界响应；H 使用固定榜单入口，同样不跟随重定向。IP 定位不直接把 IP 传给第三方，GeoIP 为本地库（`W:84`）。

| 完整上游地址模板 | 全部查询参数 / 选择逻辑 | 源码位置 |
| --- | --- | --- |
| `https://geocoding-api.open-meteo.com/v1/search?count=20&language=zh&name={编码后的城市关键词}` | count=20、language=zh、name；也用于 IP 地名到坐标的匹配 | `W:105` |
| `https://api.open-meteo.com/v1/forecast?latitude={纬度}&longitude={经度}&timezone=auto&timeformat=unixtime&forecast_days=7&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,surface_pressure,wind_speed_10m,wind_direction_10m&hourly=temperature_2m,is_day,weather_code,precipitation_probability,precipitation,wind_speed_10m,wind_direction_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,wind_speed_10m_max,precipitation_probability_max` | 经纬度四舍五入至4位小数；完整字段如左，没有空气质量上游 | `W:115`、`:117` |
| `https://api.frankfurter.dev/v1/latest?base={基准币种}&symbols={排序去重且排除基准币种的逗号列表}` | base、symbols；最多20项，全为后端固定币种白名单 | `W:150` |
| `https://api.frankfurter.dev/v1/{UTC开始日期}..{UTC结束日期}?base={基准币种}&symbols={一个目标币种}` | 开始=UTC今天减 days，days=1..366；结束=UTC今天 | `W:156` |
| `https://collectionapi.metmuseum.org/public/collection/v1/objects/{436535或436532或436121或435882}` | 无查询，按 UTC 日期轮换4个 ID；图片接口也会读元数据 | `W:160`、`:182` |
| `https://images.metmuseum.org/{元数据primaryImageSmall中以.jpg结尾的完整路径及查询串}` | 无程序新增查询；只接收上游给出的 HTTPS、该主机、公有领域 JPEG。具体路径不在代码，不能臆造 | `W:190`、`:193` |
| `https://api.dictionaryapi.dev/api/v2/entries/en/{编码后的英文单词}` | 无查询；音频 phonetics 不下发（固定空数组），因此没有词典音频外联 | `W:168`、`:171` |
| `https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=zh-CN` | 今日与列表共用8日缓存，后端不存在 n=1 调用 | `W:201`、`:219` |
| `https://wallhaven.cc/api/v1/search?categories={分类位掩码}&atleast={最小尺寸}&purity=100&page={页码}&sorting={toplist或random}` | 主题分类另加 q；random 另加 seed。所有值见第一节分支表（后端 cosplay=010）。非法/缺省随机 seed 由服务器生成最多9位数字 | `W:229`、`:240`、`:258` |
| `https://picsum.photos/v2/list?page={1..1000}&limit={1..100}` | 前端 size 映射成 limit | `W:304` |
| `https://top.baidu.com/board?tab=realtime` | tab=realtime；读取 HTML 内的公开榜单数据 | `H:22`、`:211` |
| `https://api.bilibili.com/x/web-interface/ranking/v2?rid=0&type=all` | rid=0、type=all | `H:112` |
| `https://www.toutiao.com/hot-event/hot-board/?origin=toutiao_pc` | origin=toutiao_pc | `H:125` |
| `https://www.iesdouyin.com/web/api/v2/hotsearch/billboard/word/` | 无查询 | `H:138` |
| `https://tieba.baidu.com/hottopic/browse/topicList` | 无查询 | `H:151` |
| `https://sspai.com/api/v1/article/index/page/get?limit=20&offset=0` | limit=20、offset=0 | `H:165` |

后端主机汇总：`geocoding-api.open-meteo.com`、`api.open-meteo.com`、`api.frankfurter.dev`、`collectionapi.metmuseum.org`、`images.metmuseum.org`、`api.dictionaryapi.dev`、`www.bing.com`、`wallhaven.cc`、`picsum.photos`、`top.baidu.com`、`api.bilibili.com`、`www.toutiao.com`、`www.iesdouyin.com`、`tieba.baidu.com`、`sspai.com`。

## 五、用户点击后才打开的导航地址

`window.open`、a 标签或宿主导航会让新页面联网，这与卡片加载 API 不同。已保存网址、书签、便签中的链接、服务端下发桌面导航、搜索引擎模板都是开放集合，代码不能列完用户未来输入的所有 URL。以下是本地固定入口及已知模板；源中其他许可证/来源链接也逐条保存在 JSON。

| 地址 / 模板 | 用途及来源 |
| --- | --- |
| `https://www.baidu.com/s?wd={搜索词}` | 当前默认搜索、天气城市、搜索引擎选择器；`src/model.ts:36`、`src/bootstrap-defaults.json:14`、`native/weather-detail.js:108` |
| `https://www.bing.com/search?q={搜索词}` | 默认搜索；`src/model.ts:36`、`src/bootstrap-defaults.json:19` |
| `https://www.google.com/search?q={搜索词}` | 宿主搜索；`src/model.ts:36` |
| `https://www.so.com/s?q={搜索词}` | 当前初始化默认搜索；`src/bootstrap-defaults.json:9` |
| `https://www.baidu.com/s?&tn=15007414_23_dg&ie=utf-8&wd={搜索词}` | 参考产品 未配置搜索引擎时的内部默认候选；`public/xtab/chunks/openEngineSearch-Cb8HTIiS.js:8` |
| `https://m.baidu.com/s?word={搜索词}&from=1027661t` | 同模块移动网页分支；`:8` |
| `https://www.baidu.com/s?wd={一言内容}&tn={原组件配置}` | 一言组件点击；`public/xtab/chunks/main-Cup55hnY.js:3` |
| `https://www.doubao.com/chat/new-thread/?query={搜索词}` | 搜索引擎模板候选；`public/xtab/chunks/App-uYcCyvUX.js:2` |
| `https://www4.bing.com/{urlbase}_UHD.jpg` | 今日壁纸“下载4k”a 标签（模板额外的 `/` 保留原代码）；不是背景自动请求，且该主机不在图片 CSP 里；`public/xtab/chunks/index-CnFXHz1c.js:16` |
| `https://bing.com/`、`https://unsplash.com/`、`https://www.7uos.com/`、`https://www.deepin.org` | 壁纸来源/链接代码；Unsplash 数据接口已停用，存在来源链接不代表自动请求；`public/xtab/chunks/index-CnFXHz1c.js:16` |
| `https://www.ycwlsoft.com`、`https://www.ycwlsoft.com/` | 关于/品牌/浏览器帮助；`native/about.js:13`、`native/branding.js:18`、`public/xtab/chunks/BrowserGuide-CAiiwWh7.js:1` |
| `https://jimeng.jianying.com/`、`https://www.apifox.cn/`、`https://www.mindshow.fun/#/home` | 原带推广参数链接经品牌迁移替换后的入口；`native/branding.js:3` |
| `https://www.bilibili.com/video/{BV号}` | 热榜条目；`H:117` |
| `https://www.toutiao.com/trending/{数字ID}/` | 热榜条目；`H:129` |
| `https://www.douyin.com/search/{编码后的热词}` | 热榜条目；`H:142` |
| `https://tieba.baidu.com/hottopic/browse/hottopic?topic_id={数字ID}` | 热榜条目；`H:156` |
| `https://sspai.com/post/{数字ID}` | 热榜条目；`H:170` |
| `https://www.baidu.com/s?{榜单响应中的全部查询参数}` | 百度条目只校验 HTTPS、www.baidu.com 和 /s；不重写完整查询串；`H:244` |
| `https://top.baidu.com/board?tab=realtime`、`https://www.bilibili.com/v/popular/rank/all`、`https://www.toutiao.com/`、`https://sspai.com/`、`https://www.douyin.com/hot`、`https://tieba.baidu.com/hottopic/browse/topicList` | 热榜来源链接；其中部分同样作为后端上游使用；`H:22`、`:38` |
| `https://s.weibo.com/top/summary?cate=realtimehot`、`https://www.zhihu.com/billboard` | 只作为不可用榜单来源；后端遇到 message 不为空直接返回，不抓取这两个地址；`H:36`、`:69` |
| `https://open-meteo.com/`、`https://frankfurter.dev/`、`https://metmuseum.github.io/`、`https://www.metmuseum.org/policies/image-resources` | 数据来源/许可；`W:131`、`:150`、`:161` |
| `https://www.metmuseum.org/{objectURL返回的路径}`、`https://collectionapi.metmuseum.org/public/collection/v1/objects/{藏品ID}` | 藏品来源/API信息链接；API 本身也由后端调用，浏览器只有用户点击时直达；`src/native-widget-service.ts:62`、`W:161` |
| `https://en.wiktionary.org/{上游sourceUrls路径}`、`https://creativecommons.org/{上游许可路径}`、`https://dictionaryapi.dev/{上游引用路径}` | 词典出处的白名单地址，保持上游完整查询/片段；不自动抓取；`W:176` |
| `https://www.bing.com/maps?q={编码后的位置}`、`https://finance.sina.com.cn/realstock/company/{symbol}/nc.shtml`、`https://www.19x19.com/engine/live/list/0`、`https://zh.z-lib.gd/` | 内置组件保留的地点/行情/围棋来源/书籍导航；相关数据功能不一定已接入，不能当作在线 API 成功调用；`public/builtin/assets/widgets-board-DoOa9tEK.js:219`、`:239` |
| `https://earth.google.com/web/`、`https://www.openstreetmap.org/copyright` | 世界时钟地图来源/版权链接，地球几何数据本地读取；`public/builtin/assets/world-clock-globe-BRx0rNJo.js:86` |

内置原参考应用仍带有独立导航目录（是否呈现取决于组件入口，并非 xTab 当前默认桌面），位置 `public/builtin/assets/link-catalog-gB5QlQPh.js:1`：`https://github.com/`、`https://juejin.cn/`、`https://leetcode-cn.com/`、`https://weibo.com/`、`https://www.baidu.com/`、`https://www.bilibili.com/`、`https://www.bytedance.com/zh/`、`https://www.douban.com/`、`https://www.douyin.com/`、`https://www.ixigua.com/`、`https://www.taptap.com/`、`https://www.toutiao.com/`。

同参考应用搜索模板位于 `public/builtin/assets/entry-8baiCy28.js:10`：`https://cn.bing.com/search?q={搜索词}`、`https://www.baidu.com/s?tn=44004473_38_oem_dg&ie=utf-8&wd={搜索词}`、`https://github.com/search?q={搜索词}`、`https://search.bilibili.com/all?keyword={搜索词}`、`https://www.douyin.com/search/{搜索词}`、`https://www.xiaohongshu.com/search_result/?source=web_explore_feed&keyword={搜索词}`、`https://www.zhihu.com/search?type=content&q={搜索词}`。这些是被打包的导航能力，不等于桌面后台自动请求。

## 六、源中存在但不应算成当前自动外联的地址

| 完整地址 / 模板 | 当前处理与证据 |
| --- | --- |
| `https://api.dictionaryapi.dev/api/v2/entries/en/{单词}` | 原生 fetch 被重写为内部 `/api/dictionary?word=...` 消息，再由宿主调用自有 API；浏览器不直连该域名。`native/builtin-runtime.js:22` |
| `https://api.mymemory.translated.net/get?q={文本}&langpair=en%7Czh-CN&mt=1` | 参考英文组件残留翻译；pathname=/get 不属于 /api，宿主 fetch 在网络前拒绝，CSP 也未放行。`public/builtin/assets/widgets-board-DoOa9tEK.js:219`；`native/builtin-runtime.js:23` |
| `https://api.openai.com/v1/responses` | 参考网站翻译 worker 残留 POST；不是 xTab 已接入服务，connect-src 不放行。`public/builtin/assets/website-translation.worker-AiwjbV7V.js:4`；`public/builtin/index.html:1` |
| `https://icon.horse/icon/{编码后的主机}` | 参考导航的 favicon 默认地址；builtin img-src 仅 self、自有 API、data/blob，外图被 CSP 阻止。`public/builtin/assets/link-catalog-gB5QlQPh.js:1` |
| `https://widget.xtab.link/{component}/index.html?sdk_from=xtab&{组件参数}` | 旧 iframe URL 模板；frame-src self 阻止外部 frame。`public/xtab/chunks/index-CJBHT5J2.js:3` |
| `https://widget.xtab.link/aippt/`、`https://widget.xtab.link/chinaedu/index.html`、`https://widget.xtab.link/ffmpeg/` | 旧第三方工具残留；外 iframe/网络不被当前策略放行。`public/xtab/chunks/Content-D07cMoYa.js:14`、`globStorageState-Ci2MglOw.js:31`、`index-Cuezn4SB.js:339` |
| `https://lf1-cdn-tos.bytegoofy.com/goofy/ies/douyin_web/public/icons/hot/hot_top{rank}.png` | 旧热榜图标残留，img-src 不放行；现热榜图标本地。`public/xtab/chunks/Content-sjzWIOVD.js:13` |
| `https://picui.ogmua.cn/s1/2026/03/30/69c9e0c9d8af1.webp` | 分享样式残留背景图，img-src 不放行。`public/xtab/assets/share-hkE7j2Uz.css:1` |
| `https://fanyi.baidu.com/mtpe-individual/transText?query={文本}`、`https://www.deepl.com/zh/translator#zh/en/{文本}` | 搜索设置包仍留有文案/模板，当前翻译设置和行为已移除；不是自动 API。`public/xtab/chunks/search-CVdFS_gd.js:1`；CHANGELOG 2026-12-07 18:09:13 |
| `https://files.xtab.link/{旧资源路径}` | 54 个精确旧地址是离线迁移映射键，替换成 `/xtab/offline/...`；每条完整旧地址见 `native/offline-assets.json:2` 及 inventory，不是运行时下载清单 |
| `https://fonts.gstatic.com/s/e/notoemoji/latest/{1f680或2615或1f331或1fa90或1f4da}/lottie.json` | 本地动画来源声明；文件已随包附带，非在线动画加载。`native/panda-vendor/animations/NOTICE.txt:18` |
| `https://github.com/evansiroky/timezone-boundary-builder/releases/download/2026f/timezones-with-oceans-now.geojson.zip` | 本地地图资源出处字段，不自动下载。`public/builtin/world-clock/utc-boundaries.json:1` |
| `https://internal.invalid`、`https://newtab.invalid`、`https://newtab-favicon-cache-miss.invalid/` | URL 解析基准/缺失资源哨兵，不能误报为有效 API 主机；CSP 也不放行后两者。`src/native-widget-service.ts:9`；`public/builtin/assets/widgets-board-DoOa9tEK.js:239`；`dock-bookmark-control-Dx7sv17B.js:68` |

`/api/news/get/*`、`/api/basketball`、`/api/lol`、`/api/go`、`/api/stocks/*`、`/api/ai-usage`、`/api/scenery/*`、原参考账号/云盘/实时对弈 API 等是本地参考组件的内部标识，不应擅自补成参考站外部域名。当前 `nativeWidgetRoute` 只映射第三节列出的明确操作；监控由专用宿主路由映射 `/app/server/nodes`，其他未接入操作会返回错误。

W3C/Adobe/XFA 命名空间、Vue/React/Element Plus 错误帮助、库许可证、README/规格链接、示例 `example.com`、PDF polyfill 自测 URL、SVG 创作工具元数据，均不是应用业务网络请求。JSON 保留它们是为了可复核的字面全量盘点，不把它们计入上游数。

## 七、策略核对与完整性边界

- 扩展 `public/manifest.json:15` 有 host_permissions，但权限列表是**许可范围**，不能据此认定所有路径都会请求。`extension_pages` CSP 在 `:43`：connect-src 允许 self、自有 API、Bing、Wallhaven、Picsum、Commons；img-src 另有各图片 CDN；media-src 允许 self、blob/data 及 HTTP/HTTPS，供宿主代理播放用户组件提交的媒体地址。用户组件沙箱本身仍禁止 connect/frame，媒体加载由宿主页面的 `GM_createMedia` 白名单校验代理。
- 参考产品 `public/xtab/index.html:11` 的 CSP 更细，业务不能直接 fetch 自有 API，改由消息交给宿主。`native/bridge.js:5` 在原模块加载前安装 `native/network-policy.js:28`，统一拦截 fetch/XHR，仅本地资源和已确认壁纸公开 API 例外。网页的 Bing/Wallhaven 直连被代码禁用，Commons 例外在网页仍可用。
- builtin `public/builtin/index.html:1` 的 connect/img 仅 self、自有 API、data/blob；`native/builtin-runtime.js:17` 拦截 fetch，允许本地资源、自有藏品图片，其他 `/api/` 以 postMessage 转给宿主。WebSocket/EventSource/RTCPeerConnection 构造器直接报错，sendBeacon 返回 false（`native/builtin-runtime.js:28`）。预览卡片不请求在线组件数据。
- 用户脚本沙箱 `public/manifest.json:44`、`public/sandbox/widget.html` 禁止 connect/frame，图片仅 data/blob；用户自定义网址点击属于显式导航，不在固定自动请求集合中。
- 浏览器可能为跨域 JSON 产生相同 URL 的 OPTIONS 预检；图片/视频可有重试、Range 和服务端重定向。固定 JSON fetch 与后端 HTTP 客户端禁止重定向，媒体元素不等同于 fetch；CDN 的具体重定向 URL 只有运行时响应能给出。
- 本审计覆盖 xTab 前端和 Java `xtab` 模块的直接上游。共用 `/app/auth/*` 的短信供应商、其它业务模块的基础设施（数据库、Redis、OSS 存储 SDK）不属于 `xtab` HTTP 数据提供方，本次未读取其秘密配置，也未声称已穷尽整个后端工程的所有外联。
- 这是源码审计，不是实际网络抓包。部署端额外响应头、服务端运行配置、用户桌面和第三方最新返回可能改变最终结果；如需“某次打开页面实际发出的每一条 URL”，需另行在指定扩展/网页版会话记录网络日志并遮蔽签名/账号值。

## 补充：组件脚本的临时页面渲染（2026-12-16）

`GM_renderPage` 由组件脚本明确填写 HTTP/HTTPS 地址，仅在扩展端可用，不经过自有服务端代理。默认 `mode:'hidden'` 在当前扩展宿主页创建屏幕外、不可见且无交互的隐藏 iframe（`sandbox` 限制），加载目标页后通过 `chrome.scripting` 在隔离世界只读提取指定选择器内容，结束后立即移除；扩展页 CSP 的 `frame-src` 因此放行 `http:`/`https:`（未新增 manifest 权限项）。显式声明 `mode:'tab'|'window'` 时改由扩展后台创建非激活标签页或最小化非聚焦窗口，结束后关闭。实际访问地址由用户在组件脚本中声明，运行时无法穷举；网页版不存在此能力，编辑器预览直接拒绝。审计时应结合 `src/script-render-client.ts`、`src/script-page-render.ts` 校验规则与 `native/script-host.js` 的 `render` 服务核对。

## 八、后端打包默认书签（点击导航，非自动 API）

初始化接口固定使用 `../ycwlsoft-java/xtab/src/main/resources/xtab/default-desktop.json`（`XtabConfigServiceImpl.java`，挂载目录同名文件优先），不读取管理员或其他账号桌面。前端 `src/bootstrap-defaults.json` 仅有空主页骨架。因此下面列的是可核实的打包默认书签，不声称等于线上用户当前桌面。相同完整 URL 去重，共 116 条；保留源中的 HTTP/HTTPS、推广路径和查询值原样，这些是公开导航参数，不是账号凭据。`chrome://` 与 `xtab://` 是本机/应用操作，未计入外网 URL。

| 名称 | 完整 URL | default-desktop.json 行号 |
| --- | --- | --- |
| 淘宝 | `https://www.taobao.com` | 205 |
| 京东商城 | `https://www.jd.com` | 218 |
| 百度 | `https://www.baidu.com/` | 231 |
| 天猫精选 | `https://www.tmall.com` | 244 |
| 小红书 | `https://www.xiaohongshu.com/` | 255 |
| 抖音 | `https://www.douyin.com/` | 268 |
| 秘塔AI搜索 | `https://metaso.cn/` | 280 |
| 豆包 | `https://www.doubao.com/` | 290 |
| 稿定设计 | `https://www.gaoding.com/utms/cd52981c7dfe966f01ee33d63fa94183` | 302 |
| 码上飞 | `https://cakegrowth.com/zh/affiliate-program/codeflying` | 332 |
| ChatExcel | `https://www.chatexcel.com/#/home?partner_uuid=DF120F2826B33A8DB74C708B6A371019` | 344 |
| 即梦AI | `https://jimeng.jianying.com/` | 355 |
| arkclaw | `https://www.volcengine.com/product/arkclaw` | 366 |
| 云创未来 | `https://www.ycwlsoft.com` | 430 |
| 哔哩哔哩 | `http://www.bilibili.com/` | 441 |
| 爱奇艺 | `https://www.iqiyi.com/` | 452 |
| Apifox | `https://www.apifox.cn/` | 469 |
| GitHub | `https://github.com/` | 479 |
| V2EX | `http://www.v2ex.com/` | 489 |
| React | `https://zh-hans.reactjs.org/` | 499 |
| Java学习 | `https://mrjokersince1997.github.io/My-Notes/#/` | 509 |
| 码云Gitee | `https://gitee.com/` | 519 |
| CSDN | `http://www.csdn.net/` | 529 |
| w3school在线教程 | `http://www.w3school.com.cn/` | 539 |
| Stack Overflow | `https://stackoverflow.com/` | 549 |
| 掘金 | `https://juejin.cn/` | 559 |
| 力扣 | `https://leetcode.cn/` | 569 |
| Vue2 | `https://cn.vuejs.org/` | 579 |
| Arco Design | `https://arco.design/` | 589 |
| Ant Design Vue | `https://www.antdv.com/docs/vue/introduce-cn/` | 599 |
| 开源中国 | `http://www.oschina.net/` | 609 |
| 亚洲云 | `https://www.asiayun.com/aff/IROSKGHJ` | 619 |
| 极客时间 | `https://time.geekbang.org/` | 631 |
| 开发者搜索 | `https://kaifa.baidu.com/` | 641 |
| 即时设计 | `https://js.design/square` | 670 |
| 花瓣 | `http://huaban.com/` | 680 |
| 阿里绘蛙 | `https://www.ihuiwa.com/invite` | 689 |
| 站酷 | `https://www.zcool.com.cn/` | 702 |
| Dribbble | `https://dribbble.com/` | 712 |
| 美图设计室 | `https://www.x-design.com/` | 721 |
| 大作免费图片 | `https://www.bigbigwork.com/` | 732 |
| 昵图网 | `http://www.nipic.com/index.html` | 742 |
| 每日ui设计 | `https://uidesigndaily.com/` | 752 |
| Unsplash加速版 | `https://unsplash.dogedoge.com/` | 761 |
| TinyPNG | `https://tinypng.com/` | 773 |
| 搜图导航 | `https://www.91sotu.com/` | 783 |
| Iconfont | `https://www.iconfont.cn/` | 793 |
| 中国色 | `http://zhongguose.com/` | 803 |
| 千图网 | `http://www.58pic.com/` | 813 |
| 千图AI设计助手 | `https://hisheai.com/` | 822 |
| 包图网 | `http://ibaotu.com/` | 833 |
| 奇迹秀 | `http://www.qijishow.com/down/index.html` | 843 |
| 字由字体 | `https://www.hellofont.cn/` | 853 |
| Top.AI | `https://topd.tencent.com/ai` | 863 |
| 易条形 | `https://www.1txm.com/` | 872 |
| FlowUs | `https://flowus.cn/product` | 889 |
| Notion | `https://www.notion.so/` | 899 |
| 思维导图流程图 | `https://www.processon.com/` | 908 |
| PPT神器 | `https://www.officeplus.cn/` | 919 |
| uTools | `https://u.tools/` | 931 |
| 秘塔写作猫 | `https://xiezuocat.com/` | 940 |
| 石墨文档 | `https://shimo.im/desktop` | 952 |
| 36氪 | `http://www.36kr.com/` | 972 |
| 知犀思维导图 | `https://www.zhixi.com/` | 982 |
| 少数派 | `https://sspai.com/` | 991 |
| 扩展搜搜 | `https://www.crxsoso.com/` | 1001 |
| iSlide PPT神器 | `https://www.islide.cc/ppt` | 1011 |
| boardmix白板 | `https://boardmix.cn/` | 1022 |
| 英语润色 | `https://www.writingo.net/document` | 1033 |
| 即时工具 | `https://www.67tool.com/` | 1043 |
| 原型托管 | `https://axmax.cn/` | 1052 |
| 心动AI简历 | `https://cv.ibiling.cn/` | 1062 |
| 人人都是产品经理 | `http://www.woshipm.com/` | 1073 |
| AI工具集 | `https://ai-bot.cn/` | 1090 |
| Kimi | `https://kimi.moonshot.cn/` | 1124 |
| 博思AIPPT | `https://pptgo.cn/` | 1145 |
| AI免费生成PPT | `https://www.aippt.cn/` | 1156 |
| DeepSeek | `https://www.deepseek.com/` | 1168 |
| 专业AI论文写作 | `https://ibiling.cn/paper` | 1188 |
| mindshow | `https://www.mindshow.fun/#/home` | 1211 |
| AI一键论文 | `https://www.aipaperpass.com/` | 1222 |
| 智谱清言 | `https://chatglm.cn/apps` | 1232 |
| 扣子 | `https://www.coze.cn/overview` | 1252 |
| Ai思维导图 | `https://boardmix.cn/mindmapping/` | 1262 |
| 豆包代码助手 | `https://www.marscode.cn/` | 1273 |
| 讯飞星火 | `https://xinghuo.xfyun.cn/` | 1284 |
| AI论文助手 | `https://ai.wolian.chat/openmao/#/?inviteCode=1721353838461456386` | 1308 |
| 即时AI | `https://js.design/ai` | 1320 |
| 知犀AI | `https://www.swdt.com/` | 1332 |
| WHEE | `https://www.whee.com/` | 1344 |
| 文心一格 | `https://yige.baidu.com/` | 1355 |
| AI设计工具 | `https://www.gaoding.com/utms/ba46f32f055a48aab63ee74f15281593` | 1365 |
| 飞书妙记 | `https://www.feishu.cn/product/minutes` | 1377 |
| 万兴爱画 | `https://aigc.wondershare.cn/` | 1387 |
| 免费AI写作 | `https://ibiling.cn/template` | 1398 |
| 热门游戏 | `http://jg.doghun.com/fast/index` | 1425 |
| 小红书 | `https://www.xiaohongshu.com/explore` | 1436 |
| 新浪微博 | `https://weibo.com/` | 1446 |
| 今日热榜 | `https://tophub.today/` | 1466 |
| 优酷 | `http://www.youku.com/` | 1478 |
| 腾讯视频 | `http://v.qq.com/` | 1489 |
| Bilibili | `https://www.bilibili.com/` | 1499 |
| 知乎 | `https://www.zhihu.com/` | 1509 |
| Steam | `https://store.steampowered.com/` | 1519 |
| 小霸王 | `https://www.yikm.net/` | 1541 |
| 4399小游戏 | `https://www.4399.com/` | 1551 |
| 虎牙直播 | `http://www.huya.com/` | 1561 |
| 斗鱼 | `https://www.douyu.com/` | 1571 |
| 今日热榜 | `https://rebang.today/` | 1581 |
| 番茄小说网 | `https://fanqienovel.com/` | 1592 |
| 小众技术资源库 | `https://www.xiaozhongjishu.com/` | 1602 |
| 豆瓣 | `http://www.douban.com/` | 1613 |
| 什么值得买 | `http://www.smzdm.com/` | 1623 |
| 微信读书 | `https://weread.qq.com/` | 1633 |
| emoji合成 | `https://tikolu.net/emojimix/` | 1643 |
| 阿里巴巴 | `https://www.1688.com` | 1652 |

无活动的 WebSocket/WSS 业务通道：内置运行时显式拒绝 WebSocket/EventSource/RTCPeerConnection，宿主源码没有建立 ws/wss 会话；参考产品 与扩展 CSP 未允许任何外部 ws/wss 源。参考库中的实时对弈等代码存在不等于当前网络可通，HTTP 字面扫描目录也不被当成 WebSocket 证明。
