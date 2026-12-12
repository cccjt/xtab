# 网站动态图标抓取 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 按用户已确认方案，使用扩展临时标签页执行目标页面 JS，优先高清、无高清时允许低清并标注。

**Architecture:** 保留静态发现和图片解码；无高清时通过可信宿主请求后台新建非激活标签页，等待页面运行后只读取图标/Logo/清单地址。后台负责超时、取消和标签页回收，网页版本降级到静态结果。

**Tech Stack:** TypeScript、Chrome MV3 tabs/scripting、现有原生 Vue 弹窗、Vitest。

**Spec:** 用户本轮两项选择：扩展临时标签页抓取；优先高清，找不到时允许较小图标并标注低清。

## Global Constraints

- 不增加依赖，不放宽扩展 CSP；只新增 scripting 权限，沿用 HTTP(S) host_permissions。
- 高清保持 16KB 且有效边长至少 64px（SVG 免像素门槛）；没有高清才返回低清候选。
- 临时页不抢焦点，运行目标页面正常 JS；不点击、不提交、不注入目标代码到扩展页面。
- 只允许顶层 newtab.html 发起后台抓取，不接受内容脚本或沙箱调用。

## Review Focus

- 取消发生在 tabs.create 尚未返回时，迟到的标签页仍需关闭。
- 页面永不完成加载、注入失败或用户关闭页，不得泄漏标签页。
- 页面重定向、相对路径、动态清单与 CSS Logo 的发现。
- 已有高清时不得额外打开页面；动态失败不丢弃静态低清。
- 关闭/换网址后的迟到结果不能覆盖新输入，低清提示不得残留到新候选。

### Task 1: 后台临时页面抓取

Files: src/website-icon-renderer.ts, src/website-icon-client.ts, src/background.ts, src/App.vue, public/manifest.json, tests/website-icon-renderer.test.ts.

- [x] 写失败测试：成功读取并关闭、取消/迟到创建、超时、调用者隔离。
- [x] 实现受信消息路由、独立 DOM 采集、12 秒预算与所有退出路径清理。
- [x] 运行定向测试和类型检查。

### Task 2: 高清优先与动态兜底界面

Files: native/url-icon-image.js, native/url-icon-dialog.js, tests/url-icon-image.test.ts, tests/url-icon-dialog.test.ts；构建同步 public 资源。

- [x] 将原“全部过滤”测试改为低清兜底；增加动态高清替换、失败降级、取消和界面低清标识测试并运行确认失败。
- [x] 静态无高清后请求 websiteIconRender，继续解码动态候选，返回 lowQuality 状态；弹窗逐个标注并说明。
- [x] 全量测试、构建、检查生成包权限，复核 diff，更新 CHANGELOG 并本地提交。

## Execution record

- 用户已批准抓取方式和质量策略，直接执行，无需重复审批。

- 验证：634 项测试通过、2 项跳过；类型检查、定向 ESLint、网页及 Chromium/Firefox 构建通过。
- 审查：修复动态候选被静态队列挤占，256 个失效声明回归先失败后通过；独立复核通过。
- 界面：独立浏览器测试页使用真实 48px PNG 解码，确认低清候选提示及选中状态；截图 artifacts/dynamic-icons/low-quality-preview.png。临时测试页已删除。当前无可控制的已安装扩展浏览器，临时标签页 API 生命周期以边界测试验证，未声称实机联调完成。
