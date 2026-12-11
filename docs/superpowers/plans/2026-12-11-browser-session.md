# 浏览器会话互通 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 同一浏览器内网页与扩展自动接续登录，在自动同步发现退出时清理会话并提示。
**Architecture:** 专用浏览器 Cookie + Redis 版本化会话 + 独立 Sa-Token，客户端在现有同步协调器接入。
**Tech Stack:** Vue / TypeScript / Chrome cookies API / Spring Boot / Redis / Sa-Token。
**Spec:** ../specs/2026-12-11-browser-session-design.md

## Global Constraints

只影响同一浏览器配置文件；不向生产提交真实账号、短信或配置；保留中文注释；仅本地提交，禁止推送。

## Review Focus

不同 Cookie 的同账号退出隔离；离线旧退出不能覆盖新登录；首次安装且网页已关闭；网络失败不能清空会话；被动退出时未上传本机内容不丢失。

### Task 1: 客户端浏览器会话协议

- [x] 在 tests/browser-session.test.ts 写 transport 与状态恢复测试并运行确认失败。
- [x] 新增 src/browser-session.ts：status/bind/logout 专用请求、扩展 Cookie 访问、退出重试和版本记录；manifest 增加 cookies 并禁止无痕。
- [x] 相关测试通过，检查固定域名、网络错误与旧退出的处理。

### Task 2: 后端独立会话

- [x] 在 ycwlsoft-java 的 xtab 模块增加 service / impl / params / controller；使用随机 256 位浏览器凭证与有 TTL 的 Redis CAS。
- [x] bind 根据 Bearer 身份新建不共享 token 的会话；status 只读取 Cookie 对应记录；logout 按版本 CAS 并且只撤销对应 token；检查 Origin 与请求标记。
- [x] 编译并用不连接生产的独立 Java 校验覆盖 Cookie、来源、CAS 与 token 隔离。

### Task 3: 协调器与提示

- [x] 增加协调器测试：接续登录、被动退出保留内容、错误不退出、已登录后的旧消息不得跨账号执行。
- [x] coordinator 在登录/退出/同步/启动接入协议，复用账号切换基线逻辑；App 显示可关闭单次提示，网页每分钟自动检查。
- [x] 运行相关测试、全量测试、类型检查与构建；独立代码审查后修复必要问题；记录 CHANGELOG 并仅本地提交。
