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

`tools/prepare-*`、`patch-*` 中旧包工具默认输出已改到外部归档，`extract-desktop-css.mjs` 也读取外部输入。重新提取会覆盖已手工对齐的源码 CSS，使用前应审查差异。

`media/offline` 的大图继续内置以保留现有离线行为；本轮没有仅为减包而更改其下载与缓存协议。`dev`、`sandbox`、`shared`、许可及隐私页面保留。
