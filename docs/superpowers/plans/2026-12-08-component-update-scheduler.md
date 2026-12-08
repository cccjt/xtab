# 组件统一更新调度 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans or superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 实现每个扩展配置文件共用的 6 小时组件版本检查，输出经过验证的候选更新，避免组件和标签页独立轮询。

**Architecture:** 单一后台管理器对固定静态签名清单执行条件 GET，本地持久化检查状态并筛选已安装组件。统一到期门控、可恢复租约和 alarm 调度覆盖启动、手动检查及网络恢复，检查结果交给后续安装器；不把组件包下载/热替换伪装成已完成。

**Tech Stack:** TypeScript、Chrome runtime/alarms、IndexedDB、Web Crypto、Vitest，Node 内置工具生成签名发布清单。复用 Vue/现有桥接，不引入新 UI 或状态框架。

**Spec:** `docs/superpowers/specs/2026-12-08-component-update-strategy.md`；离线/热更新接口要求另见 `docs/superpowers/specs/2026-12-08-offline-component-install-design.md` 新增需求章节。

## Global Constraints

- 6 小时即 `21_600_000 ms`，正常周期 ±20% 抖动；启动到期及恢复联网随机延迟 0–300000 ms。
- 手动检查至少 `60_000 ms` 冷却，不绕过 Retry-After；失败序列 5 分钟、15 分钟、1 小时、6 小时、24 小时，后续保持最多 24 小时基本间隔并应用合理抖动。
- 每轮版本检查只有一个固定 URL 的 GET；不能逐组件 HEAD、增加随机 query 或强制绕过公共缓存。
- 浏览器重启、后台终止、多标签页不能重置到期时间或造成重复风暴；网页和扩展分别协调同源实例。
- 明确离线不请求；实际网络失败保留最后成功清单/业务数据，不冒泡为组件错误。
- Chrome 最低 120、Firefox 最低 115；不依赖 Chrome 150+ alarm 属性。保持云同步 `xtab-sync` 行为不变。
- 新增方法/关键逻辑使用简洁中文注释；使用 pnpm；只本地提交，不推送或部署。

## Review Focus

- 后台在写入租约后立即终止：到期能恢复，不能永久认为检查仍进行中（任务 2/4）。
- CDN 返回 304 而本地清单缺失：仅一次有界恢复 GET，不循环请求（任务 3）。
- 手动点击遇到 429：不绕过 Retry-After、不会被多个标签页放大（任务 1/3/4）。
- 系统时间前后跳变：检查不得无限延期或每次唤醒都请求（任务 1/2）。
- 最新组件不兼容宿主或依赖缺失：保留当前版本，不能把它标成可安装更新（任务 3）。

## 范围拆分

本计划是整体组件系统的第一个独立可测子系统：可信版本发现与统一调度。组件包安装器、官方组件沙箱迁移、持久化业务快照、热切换 UI/状态迁移和生产发布分别需要后续计划；本阶段不改现有组件运行路径。安装器未接入时，候选结果是可测试的数据输出，不声称现有组件已经可以热更新。

## 文件职责与统一类型

- `src/component-updates/types.ts`：`InstalledComponent {id:string;version:string}`、`UpdateCandidate {id:string;version:string;descriptorUrl:string;sha256:string}`、`UpdateResult {status:'current'|'available'|'deferred'|'offline'|'unavailable'|'disabled';nextCheckAt:number;candidates:UpdateCandidate[]}`，以及检查/状态类型。
- `src/component-updates/policy.ts`：纯调度决策与时间边界。
- `src/component-updates/store.ts`：独立 IndexedDB `xtab-component-updates-v1` 中的状态、有效清单与租约；不与个人数据共用清理入口。
- `src/component-updates/manifest.ts`：信任根、协议/签名/发布序号校验和本地候选选择。
- `src/component-updates/manager.ts`：到期门控、条件请求、持久化提交、失败退避；公开 `checkUpdates(trigger:'automatic'|'manual'|'online', installed:InstalledComponent[]):Promise<UpdateResult>` 与 `readUpdateStatus():Promise<UpdateResult>`。
- `src/component-updates/config.ts`：固定渠道 URL、宿主 SDK 版本和信任根配置，缺少有效公钥时禁用网络检查并返回 disabled，不能接受未签名生产清单。
- `src/component-updates/scheduler.ts`：扩展 alarm/启动恢复与网页版同源调度适配，公开 `startUpdateScheduler():Promise<void>`，事件统一进入 manager。
- `src/background.ts`、`src/bridge.ts`：新增独立 `componentUpdates` 消息，只有可信扩展页面能请求；不让组件源码提供下载 URL/公钥或改调度时间。
- `tools/build-component-index.mjs`：生成规范签名信封的离线发布工具，不自动生成/保存生产私钥。
- `tests/component-update-{policy,store,manifest,manager,scheduler}.test.ts`：分别验证上述边界；真实浏览器验证结果记入任务日志。

### Task 1: 纯调度策略

**Files:** 新建 types/policy 及 `tests/component-update-policy.test.ts`。
**Interfaces:** `nextAutomaticAt(now:number,random:number):number`；`retryAt(now:number,failures:number,random:number,retryAfter?:number):number`；`canCheck(state:UpdateCheckState,trigger:UpdateTrigger,now:number,online:boolean):boolean`。`UpdateTrigger` 即 manager 的三种 trigger；`UpdateCheckState` 至少含 lastAttempt、lastSuccess、nextCheckAt、retryAfterUntil、failureCount。

- [x] 写红测：random 为 0/0.5/1 时正常延迟分别为 17,280,000 / 21,600,000 / 25,920,000 ms；离线恒不检查，手动 59,999 ms 被阻止，60,000 ms 可检查但 Retry-After 尚未到期仍被阻止。
- [x] 运行 `pnpm exec vitest run tests/component-update-policy.test.ts`，确认因缺少实现失败。
- [x] 实现纯函数，限制无效随机数/持久化时间输入；检测系统时间显著倒退或异常远期时重新安排一次错峰检查，禁止零间隔重试循环。
- [x] 补足失败序列、Retry-After 与时间跳变断言，再运行同一测试通过。
- [x] 本地提交 `feat: 增加统一组件更新的六小时调度策略`。

### Task 2: 持久化状态与跨上下文租约

**Files:** store 与 `tests/component-update-store.test.ts`。
**Interfaces:** `readUpdateState():Promise<UpdateState>`；`acquireUpdateLease(owner:string,now:number):Promise<boolean>`；`commitUpdateResult(owner:string,revision:number,patch:UpdateStatePatch):Promise<boolean>`；`releaseUpdateLease(owner:string):Promise<void>`。`UpdateState` 包含 Task 1 状态、单调递增 revision、可选 `{owner,expiresAt}` 租约及已验证清单/ETag，`UpdateStatePatch` 为可变业务状态白名单，不允许外部改 owner/revision。

- [x] 写红测：并发两次获取只有一个成功；60 秒租约过期后可接管；旧 owner 或过期 revision 不得覆盖新结果；提交/释放失败不能删除最后成功清单。
- [x] 运行 `pnpm exec vitest run tests/component-update-store.test.ts`，确认缺少实现失败。
- [x] 用 IndexedDB readwrite 短事务实现获取/提交；网络不在事务内；检查请求超时 20 秒，小于租约有效期。测试使用可注入事务适配器验证逻辑，并在最终真实浏览器验证原生事务竞争，不能只用两个内存对象冒充跨标签页测试。
- [x] 测试实例重建后 nextCheckAt/ETag 仍保留、遗留租约恢复及系统时间修正，再运行同一测试通过。
- [x] 本地提交 `feat: 持久化组件检查状态并协调跨页面任务`。

### Task 3: 签名清单与统一检查管理器

**Files:** manifest/config/manager、清单生成工具及对应 manifest/manager 测试。
**Interfaces:** `verifyIndex(envelope:unknown,keys:TrustedKey[],minimumRevision:number):Promise<ComponentIndex>`；`selectUpdates(index:ComponentIndex,installed:InstalledComponent[],hostSdk:number):UpdateCandidate[]`。信封固定 `{keyId,algorithm:'ECDSA-P256-SHA256',payload:base64url,signature:base64url}`，签名验证覆盖 payload 原始 UTF-8 字节；验证后再解析 payload。`TrustedKey={keyId,jwk:JsonWebKey}`；`ComponentIndex` 固定协议版本 1、stable 渠道、递增 revision、发布时间与最多 200 条组件记录，每条包含兼容 SDK 的候选版本/依赖。响应上限 256 KiB。

- [x] 写红测：相同摘要/同版本无候选；只安装两个组件只返回相关兼容更新；坏签名、倒退 revision、不兼容 SDK、依赖缺失、非法/越界 URL、超大响应全部不激活。生成测试专用密钥，不混入生产信任根。
- [x] 运行 `pnpm exec vitest run tests/component-update-manifest.test.ts tests/component-update-manager.test.ts`，确认缺少实现失败。
- [x] 实现受限类型/路径校验、Web Crypto 验证、ETag 条件 GET 与 Task 1/2 门控。固定 URL、credentials omit、禁止重定向、AbortController 20 秒超时；只有校验/持久化成功才保存新 ETag/revision。
- [x] 写并通过 manager 红绿回归：33 组件只 1 次 GET；10 个并发调用只 1 次网络；304 有缓存零包下载；304 无缓存仅一次无条件恢复 GET；恢复再失败则退避；离线/错误响应/存储失败不覆盖已验证清单；429/503 Retry-After 支持秒数与 HTTP 日期。
- [x] 工具从本地组件发布描述生成清单信封，生产私钥仅由显式外部文件或 CI secret 输入，不写仓库、不打印；未提供时明确失败。当前无生产公钥/发布端点，运行时返回 disabled，不自动尝试未知服务地址。
- [x] 本地提交 `feat: 通过签名静态清单统一发现组件更新`。

### Task 4: 后台、桥接与事件集成

**Files:** scheduler、background、bridge 与 `tests/component-update-scheduler.test.ts`。
**Interfaces:** 消息为 `{type:'componentUpdates';action:'status'|'check'}`；已安装列表从可信本机安装登记读取，不由沙箱/消息调用方提供。定义安装器接口 `readInstalledComponents():Promise<InstalledComponent[]>`，未安装任何动态组件时返回空数组；不把所有内置组件虚构为已下载安装。

- [x] 写红测：启动未到期仅恢复 alarm；到期合并启动/在线/手动触发；xtab-sync 仍调用原同步路径；非本扩展 sender 不可触发更新；页面数量不增加检查次数。
- [x] 运行 `pnpm exec vitest run tests/component-update-scheduler.test.ts`，确认失败。
- [x] 使用既有 chrome API 风格注册顶层 alarm listener，通过异步恢复检查 alarm 与存储；不用常驻 interval 保活。网页走同一 manager 租约及一次性到期定时器，online/visibility 事件只进入门控，并提供解绑函数供页面卸载清理。
- [x] bridge 增加 `requestComponentUpdates(action:'status'|'check'):Promise<UpdateResult>`；原 Message/WidgetRequest 路径保持兼容。安装登记适配器使用独立组件存储 key，后续安装器按同一契约接入。
- [x] 同步 runtimeconfig 未提供有效更新信任根/端点时不创建无效请求；有信任根的测试环境使用真实签名 fixture 验证事件流。跑通过定向测试后本地提交 `feat: 接入后台统一组件更新调度与页面查询入口`。
- [x] 增加无已安装动态组件时的回归：自动任务不产生更新请求，组件市场的显式目录读取与更新器区分，后续首次安装成功再启用周期检查；不以全量内置目录冒充安装登记。

### Task 5: 回归、缓存交付与验收记录

**Files:** 更新权限/外部地址/发布说明（只有启用正式端点时才增加相应 host/connect 权限）；CHANGELOG。后续组件中心 UI 复用 Task 4 接口，不能另起轮询。

- [x] 运行 `pnpm test`、`pnpm typecheck`、`pnpm build`，记录真实通过/跳过数，不沿用历史数字。
- [x] 在真实 Chromium 扩展环境验证多新标签页、后台停止恢复、重启、断网和 304 恢复；Firefox 分别验证。使用可控签名测试清单，不改生产组件或用户数据；不可用的平台明确记录未验证。
- [x] 用部署配置样例描述清单 ETag/5 分钟公共缓存与 hash 包 immutable；本地验证先上传包再切换索引的发布工具输出。生产发布和 CDN 配置在后续发布任务完成，不能为了测试擅自推送。
- [x] 记录请求量、异常路径与未完成项；核对 `git diff --check` 和工作区，进行最终独立代码审查后仅本地提交。

## 后续连接与完成口径

本计划完成的口径是“统一检查器及可信候选输出可用”，不是“全部组件支持热更新”。下一计划须将签名包安装登记接入 `readInstalledComponents`，把候选包交给下载/验证/激活生命周期，同时迁移天气新闻的数据快照回退；完整用户目标需这些能力共同验收后才可宣称完成。

## 自检

已逐项对应：统一清单/条件请求 → 任务 3；6 小时/错峰/退避 → 任务 1；持久化/并发/中断恢复 → 任务 2；扩展/网页/多标签页事件 → 任务 4；缓存交付/实际浏览器证据 → 任务 5。Review Focus 均有指定测试；执行前读取 Spec 全文，不能只依赖计划摘要。
