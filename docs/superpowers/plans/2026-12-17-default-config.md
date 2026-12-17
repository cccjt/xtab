# Default Config Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans inline; user approved direct implementation. No branches, commits or deployment.

**Goal:** 默认桌面同源生成，离线首次启动使用完整副本，升级发布检查线上一致性。
**Architecture:** 后端 JSON → 生成的前端 JSON → native-model。独立 Node 工具提供生成、本地核对、线上核对；release 在打包前执行检查。
**Tech Stack:** Node ESM、TypeScript、Vitest、现有 Vite 构建。
**Spec:** `docs/superpowers/specs/2026-12-17-default-config-design.md`

## Global Constraints
- 保留已有改动，不改写用户桌面或动态身份字段，不自动部署。
- 测试先行；生成内容只允许从权威默认文件读取。

## Review Focus
- 对象键顺序不应产生误报，数组顺序必须参与比较。
- 缺失文件、损坏数据、旧 topSearch 必须明确失败。
- HTTP/业务失败与过期壁纸不能通过发布检查。
- 首次离线可获得完整默认值，实例之间不能共享可变引用。
- 接口更新不能覆盖已有本机编辑。

## Task 1: 同源与发布检查工具
- [x] 新建 `tests/default-config-sync.test.ts`，验证比较、生成、错误响应及过期壁纸。
- [x] 新建 `tools/default-config-sync.mjs`，导出 `syncDefaultDesktop`、`checkDefaultDesktop`、`checkCloudDesktop`，CLI 接入 package scripts。
- [x] 跑定向测试，确认先失败后通过。

## Task 2: 完整内置与验证
- [x] 生成 `src/default-desktop.json`；修改 `src/native-model.ts` 完整默认副本逻辑，保留独立骨架。
- [x] 更新原骨架断言，增加完整离线初始化、已有编辑保留测试。
- [x] 更新协议、发布说明与 CHANGELOG；运行完整测试、类型检查、格式检查与构建，实测线上校验。

## Execution Ledger
- 使用当前工作区直接执行，遵守用户禁止分支要求；已有 hotSearch 修改保留。
- 先红后绿：同步工具缺失、无缓存仍返回骨架均由新增测试复现。原算法单元测试明确使用固定骨架夹具；协调器继续使用真实完整默认数据测试。
- 只读审查发现浅层协议检查不能替代运行时校验、release 二次生成会替换已检查内容；已加入 defaults:validate 与 build:prepared，并增加发布顺序回归。
- 最终全量 1589 通过、2 跳过，类型检查、改动文件 lint/format、普通构建与 Chromium/Firefox 打包通过。
- 实测 release 在云端旧 topSearch 处退出 1，未进入打包；后端未部署，默认壁纸过期问题仍需配套修复，不能声称线上已一致或发布成功。
