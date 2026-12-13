# 静态素材外置与扩展瘦身交付

## 已部署的持久目录

- 实体目录：`/datas/springboot/ycwl/ycwlsoft-java/xtab/official/media/`
- 静态站虚拟目录：`/datas/wwwroot/xtab.ycwlsoft.com/.well-known/xtab-media/v2` → 上述实体目录。
- 公开地址：`https://xtab.ycwlsoft.com/.well-known/xtab-media/v2/`
- 当前网站发布工作流 `deploy/.github/workflows/xtab-web.yml` 的 rsync 带 `--exclude='.well-known/'`；素材本体在网站发布根目录外，入口也在部署保留目录内。更换发布工具时必须继续保留 `.well-known/`，不得使用 `--delete-excluded`。
- 只公开 `official/media`，没有公开其他官方壁纸目录。沿用 `catalog`、`offline`、`app/muyu` 等分类，原根目录三项归 `misc`。
- 212 条逻辑素材对应 206 个去重后的内容对象，另有活动索引和不可变历史索引。逐项 SFTP/HTTPS 验证大小、类型和 SHA-256 已通过。再次核实虚拟链接目标后，已逐项核验并移除先前静态站 v1 的 207 个临时文件。

## 插件交付

| 包 | 修改前 | 修改后 | 文件数 |
| --- | ---: | ---: | ---: |
| Chromium | 8,909,348 字节（8.50 MiB） | 900,163 字节（0.86 MiB） | 124 |
| Firefox | 同规格基线 | 900,396 字节（0.86 MiB） | 125 |

Chromium 减少约 90%。排除 212 项已发布非执行素材和 1 个无引用旧 PDF Worker。默认头像、启动壁纸、小图标、字体及执行代码保留。网页 dist 和 public 原始素材保留；现有 AI 开发工具约 21 KiB 压缩体积仍保留，未为这部分引入另一套远程代码交付规则。

外置素材只在扩展中按需读取，最多四路并发，响应长度、MIME 和 SHA-256 校验后存入 IndexedDB。图标、搜索结果、图标编辑框和壁纸渲染均接入；业务配置保留稳定路径，不保存临时 Blob 地址。缓存命中支持离线重启；从未加载过且断网的资源使用文字/内置背景回退，联网后重试。网页继续使用原路径。

## 后台管理

- 官网路由：`/member/admin/xtab-media`，本地提交 `ff917f2`。
- 后端接口：`GET /xtab/admin/media/list`、`GET /xtab/admin/media/download?key=...`，本地提交 `a9dc3cc`。
- 管理员可按分类搜索分页、预览图片与音频、复制 URL、下载文件；已进入发布清单的素材按受保护资源处理，不允许从页面删除或覆盖。
- **上述前后端代码尚未部署**，需随后发布对应仓库；本次没有推送代码、发布官网业务或替换线上扩展安装包。
- 缺失/损坏索引返回 503；下载校验清单归属、分类、扩展、路径和文件大小，拒绝路径穿越和符号链接。

## 后续素材发布顺序

1. 修改 `public/media` 中的素材，更新候选审计范围。
2. 运行 `node tools/prepare-media-release.mjs` 生成分类内容对象、`src/media-assets.json` 和 `version.json`。版本是 `SHA256(JSON.stringify(assets))`，不是整个格式化 manifest 文件的摘要。
3. 运行 `python tools/upload-media-release.py --config <既有部署配置路径>`；脚本只进程内读取凭据，拒绝不同内容覆盖同名对象。先逐项 SFTP/HTTPS 校验素材，再发布不可变 `manifest-<version>.json` 与活动 `manifest.json`，两份索引均经 SFTP/HTTPS 确认后，**最后原子替换 `version.json`** 并再次双重核验。索引不可访问时不会切换通知标记；旧版本索引和对象保留。
4. 确认 `artifacts/media-release/upload-verified.json` 成功生成，再运行测试、构建并发布插件；旧哈希对象须保留供已安装版本使用。
5. 构建会拒绝与发布清单摘要不符的本地素材，防止漏传后发出缺资源的轻量包。

## 初始化通知与按需更新

- 新增轻量接口约定为 `GET /xtab/init`，客户端读取响应 `data.mediaVersion` 和 `data.wallpaperVersion`；后端仅读取小版本标记。静态素材来自上述 `version.json`，官方壁纸的独立标记 `official/wallpaper-version.json` 在管理操作提交后更新。**该后端接口尚未部署**，不能把静态索引已发布视为通知接口已上线。
- 初始化读取按五分钟共享窗口合并，跨标签及后台重启复用持久记录；素材自身没有定时版本检查。没有变更通知时复用已缓存清单和文件。
- 收到不同素材版本后读取对应 `manifest-<version>.json`，只在实际使用文件时下载并校验长度、MIME 和 SHA-256，不全量下载或逐个远程检查未使用素材。已缓存素材继续支持离线使用；首次离线且从未缓存的素材仍使用内置回退。
- 本地存在会话即显示登录；启动与定时器不调用浏览器登录状态接口。自动桌面同步共用五分钟窗口，实际同步明确返回 401 才清本地会话并显示一次退出提示。网络故障和服务端 5xx 不注销；显式登录、退出和手动同步立即执行必要请求。
- 2026-12-13 已发布通知版本 `da822be0f38ceeff079b5bb7437f5f28340d9ec386dd6acfd35120674aa72f27`：206 个内容对象 SFTP 复核、212 条逻辑素材 HTTPS 校验通过；版本索引、活动索引及通知标记均完成 SFTP/HTTPS 字节核验。发布回执为 `artifacts/media-release/upload-verified.json`。此次仅发布静态素材元数据，没有部署后端。

## 验证证据与限制

- 最终完整测试 997 通过，2 个依赖在线后端的测试跳过；类型检查、相关 ESLint 和双浏览器构建通过。
- 两种 ZIP 均核对 212 素材和旧 Worker 不在包内，核心后台、默认头像、启动壁纸仍在。
- 真实浏览器 IndexedDB 验收：静态摘要缓存与通用媒体缓存均加载原素材并解码后重载页面，模拟下载失败，仍解码为 150px 图标，下载请求数为 0。夹具使用同源素材，HTTPS 入口另以 212 项内容校验覆盖；未宣称已在真实安装的扩展里完成离线验收。
- 浏览器夹具：`tests/fixtures/media-cache.html`；本机证据：`artifacts/media-release/cache-offline.png`、`package-verification.json`、`upload-verified.json`、`cache-final-verification.json`。
- 后端 Maven 编译通过，原素材管理离线 463 项校验含真实 212 素材下载摘要；新 init/版本标记 36 项、官方壁纸事务 69 项和 CORS 66 项通过；未连接生产数据库。官网 ESLint/build 通过，typecheck 仍有既存 `nuxt.config.ts:178/179` robots 类型错误；未做线上管理页联调。
- 独立审查发现的签名内容版本、图片/视频类型替换、清单摘要、坏格式媒体缓存、无封面视频批量下载和无关更新触发壁纸重播问题已修复，并补回归。

逐文件使用情况继续见 [素材使用审计](media-usage.md)。原始参考文件保留在项目外 `xtab-crx-reference`。

## 缓存与商店审核边界

- 图片、音频、视频持久存入 IndexedDB，正常命中不联网；只校验正在使用的文件，每页已验证的摘要复用结果，不做全库扫描。丢失或损坏才补取；更新下载失败保留旧文件，跨页锁和持久失败退避抑制重复请求。
- 通用远程媒体按账号隔离，限制 512 条/384 MiB；正常容量内首次获取后持久保存。浏览器清理、配额不足或超过容量淘汰的文件，下次使用按缺失补取，不能承诺永久保存无限资源。业务配置只保存原始地址，不保存临时 Blob URL。
- JS、HTML、CSS、字体、启动壁纸和默认图标保留在包内。打包检查最终 ZIP 依赖，缺字体/动态模块或错误外置执行资源会阻止产物生成。新缓存清单仅接受非执行素材，不承载脚本热更新。
- 用户明确选择保留现有远程桌面组件和在线脚本库，不制作删减版。现有 `src/plugin-package-service.ts` 远程运行包、`native/script-runner.js` 的动态脚本/在线库执行仍需单独评估商店审核，缓存不消除该风险。Firefox 对远程执行代码限制尤其明确；本次不保证审核通过。
- 官方依据：[Chrome MV3 要求](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements)、[远程托管代码说明](https://developer.chrome.com/docs/extensions/develop/migrate/remote-hosted-code)、[Firefox 附加组件政策](https://extensionworkshop.com/documentation/publish/add-on-policies/)。

- 通知后端本地提交：`9961463`、`597da20`；官方壁纸管理在事务提交后原子发布独立版本。后端尚未部署，发布后 init 通知才生效。
