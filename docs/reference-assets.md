# 项目外参考资源

正式页面使用 `src/desktop` 与 `public/media`。`public` 不保留旧桌面包、内置组件参考构建或冗余 CSS/JS；构建不得从归档兜底复制它们。

外部归档默认位于项目同级 `xtab-crx-reference`，本机为 `D:\project\ycwlsoft.com\xtab-crx-reference`。也可通过 `XTAB_REFERENCE_ROOT` 指定其他项目外目录。归档保持原相对路径，`archive-manifest.json` 记录迁移时每个文件的字节数和 SHA-256。

- `public/xtab`：旧版对照桌面及素材。
- `public/builtin`、`native/panda-vendor`：尚未迁入当前桌面的组件实现及素材。
- `public/media`：已移出的旧 CSS/JS，包含样式提取脚本输入。

## 验证与查缺

`pnpm build` 不需要归档。`pnpm test` 包含旧版参考回归断言，需要外部归档；缺失时会明确失败，不跳过这些断言来伪装通过。新机器需另行取得归档，不能只检出仓库就运行这部分测试。

普通 `pnpm dev` 不挂载归档。需要对照时运行 `pnpm dev:reference`，再打开 `/tests/fixtures/desktop-fidelity.html?reference`。该模式只服务归档中的 xtab/builtin，不暴露归档其他目录，也不进入构建产物。

后续发现正式页面缺失资源时，先从外部归档按原路径查找并核对来源，只将实际需要的文件迁入 `public/media` 或源码模块；不要恢复整套参考包或创建指向归档的链接。原始组件正文仍按既定范围暂不实现。

`tools/prepare-*`、`patch-*` 中旧包工具默认输出已改到外部归档。桌面样式维护在 `src/desktop/shell.css`、`settings.css`、`wallpaper-picker.css` 等项目文件，通过有含义的 `data-xtab-*` 属性隔离；不再依赖参考构建哈希。旧 CSS 提取器已移到归档 `retired-tools/extract-desktop-css.mjs`，仅供历史查阅，不再作为生成生产样式的工具。

## 原始文件备份

2026-12-13 本轮归档清单为 `archive-2026-12-13-owned-assets.json`（每个文件记录原路径、目标路径、字节数和 SHA-256）。共 875 文件、500,734,862 字节，复制及移除前分别复核。

- `original/xtab-reference-package.crx`：原始 2.4.12 CRX。
- `original/unpacked/`：项目原 `artifacts/itab-reference` 完整解包内容。
- `history/browser/`：本轮清理前项目中保留的历史 Chromium/Firefox 安装 ZIP。
- `removed-media/`：15 个已从正式发布资源移除的品牌、赞助、支付及公众号图片。
- `retired-tools/`：停用的样式提取器，保存历史实现，不直接运行。
- `audit/2026-12-13-owned-assets/`：本轮迁移前验收副本、样式映射及核对证据；额外 293 个临时对照文件经 SHA-256 校验后迁出项目。

`python tools/extract-xtab.py` 默认读取 `original/xtab-reference-package.crx`，只解压到项目外的 `original/unpacked`；`tools/prepare-xtab.mjs` 也从该目录读取。旧版对照仍使用已有 `public/xtab` 归档，新生产构建不依赖上述目录。

完整素材使用状态、动态兼容保留和未使用候选见 [media-usage.md](media-usage.md)，机器可读证据为 [media-usage.json](media-usage.json)。本轮只删除授权的品牌资源，其他未使用候选没有删除。

`media/offline` 的大图继续内置以保留现有离线行为；本轮没有仅为减包而更改其下载与缓存协议。`dev`、`sandbox`、`shared`、许可及隐私页面保留。
