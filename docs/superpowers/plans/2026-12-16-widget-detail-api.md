# Widget Detail API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 统一组件详情参数与 AI 运行时控制，提供可核验状态及三类模板。
**Architecture:** 沙箱 RPC → 现有 script-widget 控制器；AI 命令 → 精确页面路由 → 同一个注册卡片控制器。
**Tech Stack:** Vue 3、TypeScript、原生 JavaScript、Vitest。
**Spec:** docs/superpowers/specs/2026-12-16-widget-detail-api-design.md

## Global Constraints

- 不覆盖已有修改，不创建分支，不推送，不执行审核/删除/移除。
- 所有关键新增逻辑使用中文注释，支持旧调用。
- AI 扩展控制要求 tabId/itemId，浏览器桥接调用固定用户 browserId。

## Review Focus

- 重复打开不能重建实例或恢复标题栏；全屏关闭重开不能泄漏。
- 更新必须保留未传字段；非法值不能部分写入状态。
- 多页面与非目标消息不能响应；未挂载卡片明确报错。
- ready 必须来自沙箱消息，超时/脚本错误不能冒充成功。
- 浏览器和网页通道应共用校验；能力发现应包含新命令。

### Task 1: 详情宿主与沙箱 API

Files: native/script-widget.js, native/script-runner.js, tests/script-widget-lifecycle.test.ts, tests/script-runner.test.ts.
Interface: changeView(target,params), updateDetail(options), status(); GM_setDetailOptions(options).
- [x] 添加全屏首开、局部更新、重复打开、关闭重开及 ready/error 回归，运行见失败。
- [x] 实现宿主选项与状态，转发沙箱 API；执行对应测试至通过。

### Task 2: AI 精确运行时路由

Files: src/widget-runtime.ts, src/widget-runtime-bridge.ts, src/main.ts, src/ai-{commands,defaults,client,bridge,ui}.ts, public/dev/xtab-ai.mjs, tests/widget-runtime.test.ts, tests/widget-runtime-bridge.test.ts, tests/ai-commands.test.ts, tests/ai-bridge-server.test.ts.
Interface: executeWidgetRuntime(method,params), createWidgetRuntimeBridge(browser), installWidgetRuntimeReceiver(browser); deps.widgetRuntime.
- [x] 添加四种命令、参数校验、精确卡片定位、页面校验/响应及无目标错误测试，运行见失败。
- [x] 实现命令路由与扩展/网页接线，扩充能力发现与服务器白名单，执行相关测试。

### Task 3: 模板与文档

Files: native/script-model.js, public/dev/templates/detail-*.js, docs/custom-script-development.md, public/dev/xtab-ai.html.
- [x] 提供普通、无标题、全屏模板，校正独立沙箱生命周期、状态与参数规则，更新 AI 提示词。
- [x] 运行模板语法检查、相关测试、类型检查、lint、完整构建。

### Task 4: 验证与交付

- [x] 独立代码审查并修复实质问题，记录结果。
- [x] 使用指定 xTab 验证新接口打开/更新/关闭和状态；无法安全更新用户当前扩展时明确说明实机限制。
- [x] 更新 CHANGELOG，交付接口示例与验证结果，仅处理本次文件。

## Progress

- 已检查现有未提交修改：宿主回源缓存、AI 身份等改动与新增逻辑分离，保留原样。
- 执行方式：本会话实施，最后独立审查；用户已明确要求统一实现，不再重复请求方案确认。
- 独立审查确认一处重载后 cardReady 遗留问题，补充红测试并修复，复核通过，无遗留发现。
- 164 项相关回归、类型检查、范围内 ESLint、模板语法及完整构建通过。全工作区 diff 检查指出其他任务文件的既有空白问题，未修改这些文件。
- 指定 xTab 实测无标题全屏打开、900×720 还原、局部参数保持、关闭后更新拒绝、重新打开恢复默认；最终构建还验证电影站真实点击入口及自带返回按钮。
- browser.events 检查窗口未见控制台错误/未捕获异常，存在一条取消的 Media 请求 ERR_ABORTED；未将详情 ready 作为影片业务数据就绪的证据。完成后关闭详情并 detach。
- 本地构建与当前开发扩展已更新，线上文档/桥接部署不在此次操作范围；无审核提交、组件删除、桌面移除、Git 提交或推送。
