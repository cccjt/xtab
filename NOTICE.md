# 参考资源来源

本项目按用户要求适配其提供的 `iTab新标签页.crx`，包内版本 2.4.12。

- 原始 CRX SHA-256：`6cc21db5c7efb8ca688b8f54c4ebb10afcb41b1bf0815422e28c8ed1ea91ca80`。
- `public/itab/chunks`、`assets`、字体、组件图片等来自该参考包；保留包内已有第三方许可注释。项目不对这些第三方资源主张原创或追加授权。
- 默认桌面壁纸和站点图标按原配置的公开资源地址保存到 `public/itab/catalog`。四个不可用资源使用本地后备图标。
- 账号、云同步、统计、内容请求、便签存储模块由适配器替换；路径和默认站点推广参数由 `tools/prepare-itab.mjs` 统一转换。
- `native`、TypeScript 宿主与 Java 接口为本项目适配代码。原包后台脚本、原账号凭据与生产数据库数据不进入交付物。

本地可用组件及未接入的在线服务见 README。此适配不代表 iTab 官方版本或官方账号服务。

2026-12-05 的组件外观参考 https://newtab.wisdompanda.com/ 公开页面。`native/panda-*.js` 为根据可见布局与交互独立编写的脚本，没有复制该站私有源码、品牌资源或接口；本地小景由 CSS 绘制。参考截图保存在本机 artifacts 中，不进入扩展安装包。


## 2026-12-05 原生组件版本

- 本次按用户明确要求，将 https://newtab.wisdompanda.com/ 公开交付的组件 JavaScript、CSS、字体、图标、动画、词库和阅读器静态依赖保存到 `native/panda-vendor`，由离线生成器复制到 `public/builtin`。这与上一次独立脚本版本不同，不主张这些资源为本项目原创。
- 获取日期：2026-12-05。入口版本：`main-DJpVOvh5.js`、`entry-8baiCy28.js`、`widgets-board-DoOa9tEK.js`。已有许可注释及动画 NOTICE 保留。
- 对入口、组件导出、资源前缀、账号入口、存储、监控和数据格式进行了本地适配；不使用该站账号、服务器接口或远程代码加载。
- 公开可访问不等同于获得再分发许可。本记录不授予第三方资源权利；公开发布或商业分发仍须满足来源方及各依赖的许可和条款。
- 官方数据来源：Open-Meteo、Frankfurter、Met Collection API、Free Dictionary API；Java 仅请求明确的官方域名，并代理藏品图片。没有将网页抓取冒充官方 API。
