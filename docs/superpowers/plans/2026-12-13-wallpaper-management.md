# 壁纸预览与后台管理 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复当前壁纸预览，并在官网后台管理官方图片/MP4 和用户壁纸。
**Architecture:** 扩展处理媒体预览及官方类型；Java xtab 模块扩展现有服务并提供管理员接口；Nuxt 后台复用登录和 xTab 菜单。
**Tech Stack:** Vue 3 / TypeScript / Vitest；Nuxt 4 / Element Plus；Java 21 / Spring Boot / MyBatis-Plus。
**Spec:** ../specs/2026-12-13-wallpaper-management-design.md

## Global Constraints
- 保留当前工作区已有素材/样式迁移修改，不覆盖或提交无关内容。
- 保留现有公开/用户接口契约；管理员接口在服务端校验权限。
- 方法及关键模板添加中文注释。只本地提交，不推送、不部署。
- 图片支持 JPG、PNG、WebP；官方 MP4 保留可选图片封面。

## Review Focus
- 无封面 MP4 或 thumb 指向 MP4：预览显示视频首帧。
- 过期签名、失败缩略图和快速切换：有限重试，旧结果不覆盖新选择。
- 普通用户调用管理接口：服务器拒绝跨账号管理。
- 文件替换失败：原记录和原文件保持可用。
- 官方图片旧字段兼容：旧 MP4 默认仍是视频，新图片正确识别。

### Task 1: 扩展媒体预览与类型
**Files:** src/desktop/settings-wallpaper.vue、src/desktop/wallpaper-preview.ts（新增）、src/desktop/wallpaper-picker.ts、src/desktop/DesktopWallpaperPicker.vue、src/wallpaper-service.ts、tests/settings-wallpaper-preview.test.ts（新增）、tests/desktop-wallpaper-picker.test.ts。
**Interfaces:** resolveWallpaperPreview(wallpaper) 返回 src/thumb/type；官方列表尊重 type=1/2，缺省保持旧视频。
- [x] 先增加无封面视频、图片回退、官方图片类型、签名续期的回归，运行并确认缺失行为。
- [x] 实现媒体解析、预览错误状态、下载可用源和官方图片上传。
- [x] 执行 pnpm exec vitest run tests/settings-wallpaper-preview.test.ts tests/desktop-wallpaper-picker.test.ts tests/wallpaper-service.test.ts；预期通过。

### Task 2: Java 官方图片与管理接口
**Files:** ycwlsoft-java/xtab/.../XtabOfficialWallpaperService{Impl}.java、XtabWallpaperService{Impl}.java、controller/XtabAdminWallpaperController.java（新增）、params/XtabWallpaperAdminParams.java（新增），tools/VerifyXtabWallpaperAdmin.java（新增离线验证）。
**Interfaces:** /xtab/admin/wallpapers/{official,user}/{list,detail,save,delete}；list 返回 records/total，save multipart 允许 file/cover，user 新增要求 userId；详情返回签名资源 URL 与归属。
- [x] 复用文件头校验，官方媒体按 MIME 返回 type；旧 videoKey 字段继续存主媒体 key，避免迁移旧数据。
- [x] 新增管理员查询/详情/上传/元数据编辑/文件替换/删除，原文件在成功替换后清理。
- [x] 编译 xtab 及依赖，运行离线校验覆盖权限、筛选、类型和替换失败；预期 BUILD SUCCESS 和验证全部通过。

### Task 3: Nuxt 后台管理
**Files:** ycwl-home-nuxt/app/pages/member/admin/xtab-wallpapers.vue（新增）、app/layouts/member.vue；必要时拆出 app/components/admin/wallpaper/ 编辑表单。
**Interfaces:** 使用 Task 2 的管理接口和项目现有鉴权请求。
- [x] 新增两页签、搜索/类型/用户筛选、分页、媒体详情、新增/编辑上传、删除确认，接入 xTab 菜单。
- [x] 验证表单必填、切页取消旧响应、上传失败不清空草稿；运行页面 ESLint 与 pnpm build，预期通过。

### Task 4: 集成验收与交付
- [x] 运行扩展类型检查、针对性测试和完整构建；检查后台接口与页面字段一致。
- [x] 浏览器用隔离数据验证图片/视频预览、两个管理页签和表单；真实服务不可用时明确记录边界。
- [x] 使用独立审查者检查变更，修复阻塞问题并复测。
- [x] 逐仓库更新 CHANGELOG，仅提交本次改动，不推送。

## 执行记录
Ruling: 在当前扩展工作副本上增量修改，保留既有样式迁移；相邻两个干净仓库创建 codex/wallpaper-management 分支。避免隔离到旧 HEAD 后丢失用户当前界面背景。
Ruling: 按用户已批准范围直接执行，不重复询问执行方式；最终一次独立代码审查。


## 验收结果
- 扩展：9 个相关套件 70 项通过，ESLint、类型检查与双浏览器构建通过。
- 官网：相关页面 ESLint、Nuxt 完整构建通过。
- 后端：xtab 依赖链离线编译成功，60 项离线检查通过。
- 浏览器：真实组件在隔离内存接口中验证图片、MP4、缩略图回退、失败提示、官方/用户列表、编辑名称、账号选项、媒体必填校验。截图保存在 artifacts/wallpaper-management/。文件选择器未完成浏览器验收；未连接真实数据库或生产服务。
- 独立审查：修复后台媒体代理路径、旧编辑接口并发覆盖、下载继续使用旧签名三项问题；复核未发现阻塞问题。
- 交付：各仓库 CHANGELOG 已记录范围和验证边界；仅提交本任务文件，不推送、不部署。
