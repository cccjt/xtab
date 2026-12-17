# config / sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 配置只从 config 获取，本地修改只向 sync 提交，停止空闲轮询。
**Architecture:** 公共默认与账号配置响应隔离，宿主消费 userDesktop 后维护本地 CAS 基线；上传不预读，失败只重试未提交数据。
**Tech Stack:** Vue / TypeScript / Vitest；Java Spring Boot / Maven。
**Spec:** docs/superpowers/specs/2026-12-17-config-sync.md

## Global Constraints
- 唯一本机配置文档；组件 cloudstrong 黑盒规范不变，备忘录正文独立。
- 不兼容旧 desktop 路由，不删除已有用户数据；不部署、不创建分支。

## Review Focus
- config 迟到与切号：不能回滚编辑或泄漏另一账号数据。
- CAS 冲突、回执丢失：不能静默覆盖或无限自动重试。
- 空闲/隐藏页面/worker 重启：不能恢复周期查询。
- 正文迁移失败：不能删除旧正文或假报成功。
- 公共配置缓存：不能保存 userDesktop 或 auth。

## Tasks
- [x] 后端：config 服务增加请求级 userDesktop；controller 将写映射改为 /sync、移除旧读映射。验证鉴权、公共缓存隔离、CAS 与旧数据保留；Maven 构建。
- [x] 前端：新增 config-sync-flow 行为回归并先验证失败；init-config 增加瞬时账号字段；coordinator 用 config 应用远端、直接 POST sync，保留恢复及冲突；验证迟到与换号。
- [x] 调度：单次编辑/失败重试任务，清除旧周期 alarm；页面可见只刷新本地，在线事件只提交待发送修改；更新现有行为测试。
- [x] 契约与验收：更新当前内部接口文档与变更记录；全量 Vitest、typecheck、lint、生产构建；独立审查后处理发现项。

## Execution record
- 需求已明确端点与取消轮询，按既有工作区实现；前后端接口固定后后端交由独立代理并行处理，主代理负责客户端。

- 验收：最终全量 1699 通过、2 跳过；typecheck、ESLint 通过；定位任务共享构建日志 artifacts/config-location-build.log 确认生产构建/Chromium 与 Firefox 打包成功；后端 clean compile/202项检查通过。
- 审查修复：旧云端正文迁移失败后直接提交会丢失旧副本，已通过迁移前本地接入、legacyPending 确认门禁与已初始化账号回归修复；重复已确认正文不能重新锁死上传。相关用例先失败后通过。
