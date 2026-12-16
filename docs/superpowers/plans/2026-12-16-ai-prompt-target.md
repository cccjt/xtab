# AI 提示词目标识别码实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 每次复制 AI 提示词都携带当前 xTab 的稳定 browserId。

**Architecture:** 共用 native/ai-prompt.js 生成目标约束。四处复制入口通过现有 aiBridge.get 获取本机身份，再生成并复制完整提示词。

**Tech Stack:** Vue 3、JavaScript、Vitest，沿用现有桥接协议。

**Spec:** docs/superpowers/specs/2026-12-16-ai-prompt-target-design.md

## Global Constraints

- 不创建分支、不推送，保留并行任务改动；不改动配对令牌或 browserId 生命周期。
- 新增方法与关键代码块有中文注释；读取不到本机识别码时不得复制无目标提示词。

## Review Focus

- 多个同名浏览器：只用本机 state.browser.id，不取在线列表第一项。
- 未连接或关闭 AI：本机持久化身份仍可用于提示词。
- 状态读取失败：不复用旧身份，不复制或显示成功。
- 剪贴板兼容路径：同样复制完整身份，失败时不显示成功。
- 组件调试：保留现有端口、令牌和 origin。

## Task 1: 提示词与复制入口

- [x] 添加设置页行为测试，覆盖两种身份、重复复制、重新读取失败、空身份和剪贴板回退；运行确认失败。
- [x] 新增 native/ai-prompt.js 共用目标约束；接入 src/desktop/settings-ai.js、src/desktop/DesktopAddDialog.vue、native/account-settings.js、native/add-dialog.js。
- [x] 更新 public/dev/xtab-ai.html，明确提供识别码时不可省略 browserId 或回退；验证服务端拒绝不存在的显式目标。
- [x] 运行相关回归、类型检查、ESLint 和完整构建；检查 diff，补充 CHANGELOG 并单独暂存本次改动。
- [ ] 仅本地提交：自动审批因当前 main 默认分支拒绝提交，等待用户明确批准。

## 执行记录

- 当前分支 main。按用户 AGENTS.md 禁止未经同意创建分支的要求留在当前分支；只提交本次改动片段。
- 既有 ai-client/ai-ui 改动属于探测退避，与本次提示词目标追加无逻辑冲突。ai-ui.refresh 原来吞掉错误后返回缓存，本次仅在返回值增加 error，供复制入口拒绝旧状态；保留其他退避修改。
- 设置页新增五项用例先失败后通过。最终五个相关测试文件共 63 项通过；完整 build（含类型检查和浏览器打包）、修改源码 ESLint、原生模块语法检查通过。独立代码审查无实质问题。
- 自动审批拒绝 git commit：认为尚未明确授权向默认分支 main 提交。本次实现已完成且单独暂存，未创建提交、未推送。CHANGELOG.md 按仓库 .gitignore 仅保留本地记录。
