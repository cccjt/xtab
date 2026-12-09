# 自定义脚本运行时 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Independent scheduler and storage modules use superpowers:dispatching-parallel-agents.

**Goal:** 实现已确认的脚本开发文档，使纯 JS / 可选 Vue 脚本拥有直连网络、统一存储、持久化调度、详情与清理能力。
**Architecture:** 宿主持有网络、持久化与调度，隔离沙箱通过带运行 ID 的 RPC 使用能力。DOM 与 Vue 在同一 iframe 中运行，详情切换不移动或重建 iframe。开发文档作为唯一 API 规范。
**Tech Stack:** Vue 3.5.26、JavaScript、TypeScript、Vitest、浏览器扩展 MV3、现有 Java 云存储接口。
**Spec:** `docs/custom-script-development.md`

## Global Constraints
- 头部 @name/@description 必填且为名称唯一来源；仅 JS，@require vue3 按需加载本地完整构建。
- 卡片至少 2×2，实际尺寸由容器决定；详情保留同一实例。
- GM_fetch 浏览器直连，无服务端代理；本地/云存储方法统一、未登录回退本地。
- GM_poll 按系统时间与持久化 nextRunAt 统一调度；关闭浏览器不清空到期时间。
- 实施范围包含必要的沙箱资源构建和服务端容量规则调整；不部署、不推送。

## Review Focus
- 重启/休眠/失败重试与手动刷新竞争，旧结果不可覆盖新结果。
- 切换账号期间的读写与通知必须绑定原账号，不泄露旧账号数据。
- FormData/二进制/取消/超时在沙箱 RPC 中完整传递。
- 详情切换和尺寸调整不重建 iframe，关闭后焦点恢复。
- 大源码/JSON/快照不能在中间传输或验证层再次受旧额度限制。

### Task 1: 头部与协议
Files: native/script-model.js, src/native-model.ts, tests/script-widget.test.ts.
Interfaces: scriptMetadata(source), scriptSource(source), widgetStorage(value), scriptRequest(value).
- [x] 添加缺失/重复头部、长源码、普通 JSON、HTTP 与鉴权头失败测试，执行确认失败。
- [x] 实现元信息、开放请求与 JSON 验证；保留桌面非脚本数据安全验证。
- [x] 更新默认示例和内嵌开发文档，运行协议测试。

### Task 2: 持久化统一调度器
Files: native/script-scheduler.js, tests/script-scheduler.test.ts.
Interfaces: createScriptScheduler({read,write,now,setTimer,clearTimer,onError}) -> {register(id,options),wake(),dispose()}; register 返回 refresh/stop。
- [x] 先测试缓存恢复、绝对时间、失败重试、共享请求、停止和回调异常。
- [x] 实现单唤醒调度器，原子持久化数据/时间，参数变更沿用原时间。
- [x] 运行完整调度器测试；记录明确的集成接口。

### Task 3: 存储与云端
Files: src/script-storage.ts, src/widget-service.ts, storage tests; ycwlsoft-java xtab 脚本存储及快照规则。
Interfaces: widgetService service='scriptStorage', params={component,action,key,value?,kind:'local'|'cloud'}; actions get/set/remove/keys/poll; poll 接收已订阅键及版本，用于通知。
- [x] 先测试本地回执、登录路由、账号竞争、通知和大数据。
- [x] 实现本地持久化与云端路由，支持跨页面/设备变更检查；服务端按现有接口放宽额度。
- [x] 执行存储与后端相关测试，不部署。

### Task 4: 沙箱、网络、界面
Files: native/script-runner.js, native/script-widget.js, native/add-dialog.js, native/component-library.css, native/script-runner.html, src/script-network.ts, src/App.vue, public/manifest.json, tools/sync-shared-assets.mjs; integration tests.
Interfaces: 沙箱 RPC service={fetch,storage,poll,detail}; 运行 ID 与来源窗口必须匹配。
- [x] 添加真实协议/沙箱运行测试，验证错误路径后实施。
- [x] 实现直连请求与可取消正文读取、在线库、Vue 按需加载、异步存储、视图和销毁 API。
- [x] 宿主接入调度与存储，详情使用固定定位但不替换 iframe，编辑器从头部取名并提供动态预览。
- [x] 同步交付资源、完整 Vue 库、权限/CSP 与内嵌文档，运行相关测试。

### Task 5: 集成验证与交付
- [x] 执行 pnpm test、pnpm typecheck、pnpm build 和必要浏览器验证。
- [x] 独立审阅全部改动，修复重要问题并验证回归。
- [x] 更新 CHANGELOG，记录无法在本地验证的真实云服务限制；本地提交，不推送。

## 执行结果（2026-12-09）

- 实现头部、纯 JavaScript / 可选完整 Vue 3.5.26、GM_fetch、GM_loadLibrary、统一存储、GM_poll、详情和清理接口。
- 独立审查修复账号切换绑定、并发通知分类、停止期间初始化、DOM 移除前清理、备份真实存储导出及在途写入覆盖恢复等问题。
- 最终测试：74 个测试文件通过、1 个跳过；478 项通过、2 项跳过。vue-tsc、ESLint、git diff 空白检查通过。
- 使用已有依赖直接运行 Node CLI，等价执行测试、类型检查和 Vite 构建，避免 pnpm 自动安装环境工具。Chromium 与 Firefox 扩展包构建成功。
- Edge 实际浏览器验证：完整 Vue 模板、动态尺寸、详情同实例及状态保留、内层弹窗 Escape、停用与删除清理、文档纯 JS 天气示例渲染通过；未执行 Firefox 浏览器运行测试。
- 服务端配套本地提交 f10efa1，放宽脚本存储和快照容量规则；未部署、未执行线上账号跨设备端到端测试。
- 按工作区约定记录 CHANGELOG 并仅本地提交，不推送。