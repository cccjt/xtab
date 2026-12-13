# 静态资源上传与扩展瘦身实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 先上传并验证资源，再将扩展缩至约 1 MiB，保持已使用资源的持久缓存和无网启动。
**Architecture:** 独立内容哈希资源地址、包内清单；只排除清单内的数据资源及无引用 PDF Worker。当前桌面接入按需校验缓存，网页保持本地源路径。
**Tech Stack:** Vue/TypeScript、Node 内置模块、IndexedDB、Python/Paramiko、Vitest。
**Spec:** `docs/extension-size-audit.md`；用户已明确授权先上传服务端再执行瘦身。

## Global Constraints

- 保留当前外观、个人配置和同时进行的壁纸改动；沿用现有工作目录及 codex 分支，仅提交本次文件、不推送。
- 凭据只从现有部署配置进程内读取，不复制或输出；SSH 使用已知主机密钥。
- 静态资源使用内容摘要路径；上传只新增，不覆盖当前网页或扩展发布包。
- 用户补充要求：实体文件放在后端持久化 `official/media/`，保留源分类；网站部署已排除清理的 `.well-known/xtab-media/v2/` 只作为虚拟目录指向实体存储，需验证真实 HTTP。后台增加分类检索、预览、下载管理页，已发布资源禁止删除。
- 所有候选原始素材仍留在 public，网页和全量构建可使用；只裁剪分发 ZIP。无引用 Worker 不外置执行。

## Review Focus

- 远程返回 HTML/错误摘要：不得入库，使用本地兜底。
- 已缓存后离线重启：读取匹配摘要的持久记录，不再次下载。
- 多标签页/同时请求：合并页面内任务；有限并发，跨页重复请求不损坏记录。
- 旧快照和用户外链：只处理精确清单内本地路径，不改写外部同名地址或持久化 Blob。
- 发布顺序：每个文件通过服务端及 HTTPS 校验后才启用轻量包。

### Task 1：上传清单与校验

Files: `tools/prepare-media-release.mjs`, `src/media-assets.json`, `tests/media-release.test.ts`。
Interface: `prepareMediaRelease(publicDir, outputDir)` -> `{schema:1, base, assets:[{path,url,size,sha256,type}]}`。
- [x] 写测试：212项非执行候选、路径摘要一致、保留默认头像/小图、禁止脚本进入外置清单。
- [x] 运行测试确认失败，生成资源副本与清单，测试通过。
- [x] 使用现有 SFTP 配置上传内容哈希文件及资源清单，逐文件验证 HTTPS 字节/类型/摘要，保存上传证据。

### Task 2：按需缓存与渲染接入

Files: `src/media-assets.ts`, `src/desktop/media-images.ts`, `src/desktop/DesktopIcon.vue`, `src/desktop/DesktopSearchList.vue`, `src/desktop/wallpaper-local.ts`, `tests/media-assets.test.ts`。
Interface: `resolveMediaAsset(path): Promise<string>`；非清单/非扩展路径原样返回，匹配资源按摘要缓存，失败图标返回空地址、壁纸使用本地启动图。
- [x] 测试外链不改、旧根路径兼容、缓存重启、坏摘要、配额失败、合并请求、超时。
- [x] 实现有界下载与缓存，接入图标和壁纸解析，不修改持久配置。
- [x] 验证图标、壁纸、搜索图像及文件夹入口；保留现有错误回退。

### Task 3：精确裁剪与验收

Files: `tools/asset-externalization.mjs`, `tools/build-browser-packages.mjs`, `tests/asset-externalization.test.ts`, docs。
- [x] 测试只排除已上传清单及精确旧Worker文件，核心JS/默认图片/字体保留；网页文件不删除。
- [x] 适配新清单；旧资源外置测试保持兼容。新资源不进入旧全量后台预取队列。
- [x] 完整测试、类型检查、构建、ZIP核对与体积对比；浏览器验证持久缓存/离线回退。
- [x] 独立审查、记录上传结果与维护说明、更新CHANGELOG、本地提交。

## 执行记录

- 现有 SSH 密钥拒绝登录；已找到同主机既有部署配置并成功只读连接，未输出凭据。
- 首批资源曾上传到静态站v1，用户随后指定后端目录；改为 official/media 实体存储 + v2 虚拟目录，完整复核后清理本次v1副本。
- 后端管理接口和官网管理页面按用户新增需求独立并行实施；主任务继续负责上传、插件加载与体积验收。

- 交付与验证详情见 `docs/media-offload.md`。网站开发工具本轮保留，压缩约21KiB；不引入额外远程代码交付。管理端只完成本地提交，不推送部署。
