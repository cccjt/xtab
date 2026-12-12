# 本地脚本调试 Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 自定义窗口自动连接本地 HTTP 或 WebSocket 服务，让 AI 动态编辑并读取调试事件。
**Architecture:** 浏览器连接模块负责认证、传输、串行命令和生命周期；编辑器负责源码和预览；沙箱仅回传结构化日志。单文件本地参考服务与两种协议共同交付。
**Tech Stack:** Vue 3、浏览器 fetch/WebSocket/Web Crypto、Node.js HTTP、可选 ws、Vitest。
**Spec:** docs/superpowers/specs/2026-12-10-local-script-debug-design.md

## Global Constraints

无开关、无云端中转；自定义窗口打开自动开始，关闭即停止；不自动保存到桌面；提示词保持简短。只本地提交，不发布。

## Review Focus

- 本地同端口错误服务不能获得会话密钥及源码。
- 关闭时未完成命令不能修改新窗口，重复请求不重复运行。
- 断线或日志爆发不能无限积压内存、请求或定时器。
- 旧预览事件不能归属于新源码；普通桌面脚本不采集调试日志。
- 网页 CSP、CORS 和扩展配置必须允许实际连接，不仅模拟测试通过。

## Task 1: 协议与连接

Files: native/script-debug.js, public/dev/xtab-debug.mjs, public/dev/xtab-debug.md, tests/script-debug.test.ts.
Interfaces: createDebugSession({onCommand,onState,port?,token?,fetchImpl?,WebSocketImpl?}) 返回 start/stop/publish 和 token/port；命令 {id,method,params}，事件包含序号、会话和类型。
- [x] 写 HTTP/WS 往返、鉴权拒绝、去重、断开测试，运行确认缺失实现失败。
- [x] 实现 HMAC 握手、HTTP 长轮询、WS 认证、有限事件缓冲、重连及请求取消；参考服务允许 AI 通过 HTTP 提交命令/读事件。
- [x] 运行新增测试并检查协议与实现一致。

## Task 2: 编辑器与沙箱

Files: native/add-dialog.js, native/script-widget.js, native/script-runner.js, tests/script-editor.test.ts, tests/script-runner.test.ts.
Interfaces: 预览新增 debug/onDebug 回调；编辑器调用 createDebugSession 并响应 source/status/run/stop/view/resize。
- [x] 补充窗口打开/关闭、源码更新、提示词及 console/异常序列化测试，确认失败。
- [x] 接入生命周期、按预览 ID 过滤旧事件、序列化日志与堆栈；提示词包含两种模式及动态凭据。
- [x] 运行相关测试；保留原有预览、关闭及保存行为。

## Task 3: 交付验证

Files: tools/sync-shared-assets.mjs, tools/prepare-xtab.mjs, public/manifest.json, public/xtab/index.html, docs/custom-script-development.md.
- [x] 同步新增模块及回环连接 CSP；提供独立调试协议链接和参考服务。
- [x] 运行全量 Vitest、vue-tsc、ESLint、Vite 构建、双浏览器打包及真实浏览器联调。
- [x] 完成一次独立代码审查，处理重要问题；更新 CHANGELOG 并本地提交。

## 验证结果

- 全量 Vitest：492 通过、2 个真实后端测试按原配置跳过；vue-tsc 通过。
- 本次修改的测试与工具 ESLint 通过。全量 ESLint 的 27 个错误均来自未修改的天气文档示例，缺少 GM/root 全局声明。
- Vite 构建及 Chromium/Firefox MV3 打包通过。
- 隔离 Edge：本地网页与实际 Chromium 扩展包均验证 HTTP/WebSocket 的源码更新、日志、异常、卡片/详情、尺寸及停止；双模式真实 TCP 断线重传不重复执行。
- Firefox 运行时和正式 HTTPS 站点的本地网络授权流程未实测。
- 独立审查发现慢命令重复入队，已增加入队去重及上限，回归先失败后通过；真实 Vue 上下文挂载问题同样完成回归。
- 仅本地提交并保留 codex/script-local-debug 分支，不推送或发布。
