# 静态素材外置与扩展瘦身交付

## 已部署的持久目录

- 实体目录：`/datas/springboot/ycwl/ycwlsoft-java/xtab/official/media/`
- 静态站虚拟目录：`/datas/wwwroot/xtab.ycwlsoft.com/.well-known/xtab-media/v2` → 上述实体目录。
- 公开地址：`https://xtab.ycwlsoft.com/.well-known/xtab-media/v2/`
- 当前网站发布工作流 `deploy/.github/workflows/xtab-web.yml` 的 rsync 带 `--exclude='.well-known/'`；素材本体在网站发布根目录外，入口也在部署保留目录内。更换发布工具时必须继续保留 `.well-known/`，不得使用 `--delete-excluded`。
- 只公开 `official/media`，没有公开其他官方壁纸目录。沿用 `catalog`、`offline`、`app/muyu` 等分类，原根目录三项归 `misc`。
- 212 条逻辑素材对应 206 个去重后的内容对象，另有活动索引和内容哈希历史索引。逐项 SFTP/HTTPS 验证大小、类型和 SHA-256 已通过。再次核实虚拟链接目标后，已逐项核验并移除先前静态站 v1 的 207 个临时文件。

## 插件交付

| 包 | 修改前 | 修改后 | 文件数 |
| --- | ---: | ---: | ---: |
| Chromium | 8,909,348 字节（8.50 MiB） | 894,354 字节（0.85 MiB） | 124 |
| Firefox | 同规格基线 | 894,587 字节（0.85 MiB） | 125 |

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
2. 运行 `node tools/prepare-media-release.mjs` 生成分类内容对象及 `src/media-assets.json`。
3. 运行 `python tools/upload-media-release.py --config <既有部署配置路径>`；脚本只进程内读取凭据，拒绝不同内容覆盖同名对象，上传后逐项 HTTPS 核验。
4. 确认 `artifacts/media-release/upload-verified.json` 成功生成，再运行测试、构建并发布插件；旧哈希对象须保留供已安装版本使用。
5. 构建会拒绝与发布清单摘要不符的本地素材，防止漏传后发出缺资源的轻量包。

## 验证证据与限制

- 最终完整测试 929 通过，2 个依赖在线后端的测试跳过；类型检查、相关 ESLint 和双浏览器构建通过。
- 两种 ZIP 均核对 212 素材和旧 Worker 不在包内，核心后台、默认头像、启动壁纸仍在。
- 真实浏览器 IndexedDB 验收：加载原素材并解码后重载页面，模拟下载失败，仍解码为 150px 图标，下载请求数为 0。夹具使用同源素材，HTTPS 入口另以 212 项内容校验覆盖；未宣称已在真实安装的扩展里完成离线验收。
- 浏览器夹具：`tests/fixtures/media-cache.html`；本机证据：`artifacts/media-release/cache-offline.png`、`package-verification.json`、`upload-verified.json`。
- 后端 Maven 编译通过，临时离线 463 项校验含真实 212 素材下载摘要；未连接生产数据库。官网 ESLint/build 通过，typecheck 仍有既存 `nuxt.config.ts:178/179` robots 类型错误；未做线上管理页联调。
- 独立审查提出搜索缺图片字段和图标编辑预览两个问题，均修复后复核；无剩余阻塞发现。

逐文件使用情况继续见 [素材使用审计](media-usage.md)。原始参考文件保留在项目外 `xtab-crx-reference`。
