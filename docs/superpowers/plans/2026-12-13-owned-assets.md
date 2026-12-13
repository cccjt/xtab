# 素材审计与样式迁移 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 列明素材用途，清除品牌图片和原包构建标记，将参考文件完整归档到项目外。
**Architecture:** 维护静态依赖和动态路径证据清单；样式迁移同步模板作用域且保持声明值；归档采用复制、校验、删除的顺序。
**Tech Stack:** Vue 3、TypeScript、CSS、Node、PowerShell。
**Spec:** docs/superpowers/specs/2026-12-13-owned-assets-design.md

## Global Constraints

- 保持当前外观与交互，不删除非品牌素材候选。
- 外部归档根为 D:/project/ycwlsoft.com/xtab-crx-reference，不覆盖冲突内容。
- 保留已有用户改动；不推送。

## Review Focus

- 动态字体、设置图标、后端默认图标与历史快照引用不能误删。
- 相同通用 CSS 类在不同组件中必须保持隔离及选择器优先级。
- 条件作用域、Vue __scopeId 和动态 createVNode 标记同步迁移。
- 历史品牌图标路径提供自有图标回落，不产生图片 404。
- 旧提取工具及解包路径不能重新生成生产参考样式。

## Task 1: 审计素材并清理品牌

- [x] 生成 docs/media-usage.md 与逐文件 JSON，记录扫描根与静态分析边界。
- [x] 在 tests/desktop-layout.test.ts 增加旧品牌资源路径回落回归，先验证失败再实现。
- [x] 将品牌资源从 public/media 移除，更新 assetPath、NOTICE 和素材清单。

## Task 2: 迁移样式

- [x] 保存独立桌面验收页迁移前几何/样式采样。
- [x] 将 src/desktop 模板、渲染函数及 CSS 中的哈希作用域迁为语义属性；reference-desktop.css 整理为 shell.css，保持声明及级联顺序。
- [x] 更新现有设置契约断言，验证 Vue 动态组件作用域与渲染。
- [x] 对桌面、设置、壁纸样式做前后验证。

## Task 3: 外部归档与验收

- [x] 原 CRX、原始解包、旧安装包、提取器复制至外部，按哈希核对后移除源文件，记录清单。
- [x] 修正 tools/extract-xtab.py、prepare-xtab.mjs 的原包路径引用，更新 docs/reference-assets.md。
- [x] 类型检查、全量测试、完整构建，核对新 ZIP 资源和样式。
- [x] 独立审查本次 diff，解决实际回归；更新 CHANGELOG，仅提交本次文件。

## 执行记录

- 保持外观的迁移方案已由用户确认；在现有分支执行，未覆盖其他会话提交。原有六个用户改动文件与任务开始时 SHA-256 一致。
- 素材清单：40 正式引用、183 动态兼容、76 未使用候选、15 品牌删除；未删除非品牌候选。
- 875 原参考文件/旧安装包/品牌资源归档，另将 293 临时对照文件迁出；全部复制哈希复核。
- 样式35组语义作用域、19条无对应模板规则清理；桌面及设置/壁纸/文件夹采样一致，详见 docs/desktop-styles.md。
- 完整测试907通过、2在线测试跳过；类型检查与无归档构建通过；相关ESLint通过。初次全量测试误扫描临时源码副本，随后将副本排除并归档后通过。
- 独立只读审查未发现需要修复的回归。
