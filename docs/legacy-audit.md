# 旧版 xTab 工作区核查

时间：2026-12-04 23:20:47（Asia/Shanghai）。范围：`D:/project/ycwlsoft.com`。

## 结论

未发现仍在使用的旧 xTab 业务源码、旧接口或页面入口。旧模块在 2026-10-18 已从官网前端和 Java 后端整体删除；历史记录可在两个项目的 CHANGELOG 中核对。

使用 rg 扫描普通、隐藏及被忽略的业务文件，并额外检查构建产物的旧类名与路由。查询包括 xtab、xtab、新标签页、newtab，以及旧标识 `/web/xtab`、`/member/xtab`、`useXtab`、`XtabConfig`、`XtabNormalizer`、`xtab-defaults`、`xtabStorage` 和旧 Java 包名。旧标识专项搜索无代码命中。

扫描排除 Git 对象库和第三方依赖缓存；没有拆解第三方二进制安装包，也没有改写历史 Git 提交。因此结论针对当前工作区业务实现，不代表历史记录中的关键词被抹除。

## 剩余匹配及处理

| 位置 | 含义及处理 |
| --- | --- |
| `ycwl-home-nuxt/app/pages/member/index.vue` | 注释说明旧新标签页已下线；实际跳转管理仪表盘，不是旧实现，保留 |
| `ycwl-home-nuxt/app/pages/member/admin/website/visitors.vue` | “新标签页打开”指普通浏览器行为，与 xTab 无关，保留 |
| `ycwlsoft-java/common/.../SchemaInitializer.java` | `xtab_config` 退役黑名单，防止旧实体恢复表，保留 |
| `.workbuddy/tmp/table-drop-backup-20261107.sql` | 混合 11 张表的历史备份；292 行起含旧 `xtab_config` 结构，未发现该表 INSERT 数据语句。保留整份备份，不影响其他表的恢复资料 |
| 各项目 CHANGELOG / AGENTS 与 `.workbuddy/memory` | 下线和清表历史说明，保留 |
| `ycwl-app/src/components/browser-home.tsx`、`src/lib/browser-shortcuts.ts` | App 内置浏览器的独立快捷入口功能，仅注释称“类 参考产品”，保留 |
| `.trash/.../resources/xray/geosite.dat` | 代理软件域名规则二进制数据匹配，不属于旧 xTab 源码，保留 |
| `xtab-crx/xtab-reference-package.crx` | 用户提供的参考包，未作为新版运行依赖，保留 |
| `xtab-crx/backend/` 六个 Java 文件 | 上一轮新增的源码副本，逐文件与 ycwlsoft-java 校验 SHA-256 相同后删除，后端仅维护一份 |

本次没有数据库操作。此前生产库只读核查未发现旧 xTab / newtab 表。

## 新版后端调用关系

`xtab-crx/src/auth.ts` 固定访问 `https://api.ycwlsoft.com`，Manifest 仅授予该后端域名访问权限。认证复用 `/app/auth/*`，配置读取经后台协调器使用 `GET /xtab/config`，写入使用 `POST /xtab/sync`，不空闲轮询。

Java 实现在 `ycwlsoft-java`：

- `app/.../controller/XtabDesktopController.java`：登录鉴权及桌面接口。
- `account/.../service/impl/XtabDesktopServiceImpl.java`：当前用户隔离、快照校验、版本条件更新。
- `account/.../entity/XtabDesktop.java`：新表 `home_tab_desktop`，不恢复旧 `xtab_config`。
- `server/pom.xml` 已依赖 `app`，聚合入口扫描 `com.ycwlsoft.home`，包含上述组件。

源码接入已经完成；当前没有部署后端，也未进行真实账号的线上双设备联调。
