# 启动配置修正 Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 按用户已确认的流程先显示桌面，再恢复本地配置；登录用户由后端初始化自己的默认副本。

**Architecture:** 首屏使用可交互的时间/搜索基础桌面，本地读取和 iframe 挂载随后进行。默认桌面只用于无本地配置的访客；组件目录与壁纸快照通过独立只读接口补取。用户桌面 GET 负责并发安全的首次初始化，现有版本冲突和个人内容隔离继续保留。

**Tech Stack:** Vue 3 / TypeScript / Vitest；Java 21 / Spring Boot / MyBatis-Plus。

**Spec:** 本聊天中已确认的启动流程图，以及 CHANGELOG 2026-12-06 21:33:49 的审查结果。

## Global Constraints

- 不修改部署配置、不连接生产数据库、不推送；前后端各自本地提交。
- 保留管理员默认来源、用户内容过滤和现有同步冲突保护。
- 新增方法和关键逻辑使用中文注释，不新增依赖。

## Review Focus

- 新用户多个页面同时 GET：只创建一份用户配置，返回赢家版本。
- 默认配置请求期间切换账号：响应不能覆盖用户桌面。
- 组件目录缺失但桌面存在：只补目录，不请求或应用默认桌面。
- 已有本地修改：不被云端初始化直接覆盖，继续冲突保护。
- 本地读取挂起、接口失败：基础桌面仍可见，保留缓存与重试。

### Task 1: 后端初始化与组件资料接口

**Files:** ycwlsoft-java/xtab 下 XtabDesktopServiceImpl、XtabConfigService/Impl、XtabConfigController；tools/VerifyXtabDesktopInitialization.java。
**Interfaces:** GET /app/xtab/desktop 返回持久化用户快照；GET /app/xtab/catalog 返回 version/catalog/wallhaven，不包含 desktop。
- [x] 增加离线验证：空用户初始化、已有用户保留、默认深拷贝、并发插入、空记录 CAS。
- [x] read 缺失时复制并验证默认桌面，依靠唯一索引和 CAS 保存；增加目录资料接口。
- [x] Java 21 编译 xtab 依赖模块，运行初始化、默认配置、摘要验证。

### Task 2: 前端配置分流

**Files:** src/coordinator.ts、src/init-config.ts、src/native-model.ts、tests/coordinator.test.ts、tests/startup-config.test.ts。
**Interfaces:** runtimeConfig 独立缓存组件资料；applyInit 只初始化访客骨架；登录用户缺失缓存时保持 seed，等待用户 GET。
- [x] 将审查的三项失败复现转为正式回归；增加切换账号、目录缓存、默认响应迟到保护。
- [x] 按登录状态和桌面 seed 分流默认/目录请求；禁止自动上传未编辑的骨架。
- [x] 保留真实修改的同步冲突与重试，运行相关测试。

### Task 3: 首屏与交付

**Files:** src/components/StartupDesktop.vue、src/startup.ts、src/App.vue、tests/desktop-startup.test.ts、docs/backend-api.md、两端 CHANGELOG。
- [x] 验证基础桌面先绘制、本地读取挂起不阻塞；实现首屏时间和搜索。
- [x] 宿主使用 runtimeConfig，恢复默认显式按需获取；核对组件请求在桌面首帧后放行。
- [x] 全量前端测试、类型检查和构建；本地浏览器确认；独立代码审查。
- [x] 记录验证与限制，两个仓库分别本地提交，不推送。

## 执行记录

- 用户已明确要求修改代码，直接执行已确认方案，无需重复方案审批。

- 审查补充：真实运行时初始化标记会误清 seed；新增完整迁移→保存→同步回归，排除三个非编辑标记，保留真实布局/便签编辑。
- 验证：前端 270 通过 / 2 跳过、构建通过；后端编译与 42 项离线校验通过；本地浏览器确认首屏与失败保留，独立复核通过。
