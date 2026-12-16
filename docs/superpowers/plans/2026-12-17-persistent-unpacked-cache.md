# 组件解压结果持久缓存

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 下载完成后保存解压文件，刷新或重新打开页面直接读取，不再重复解压。

**Architecture:** 在现有 IndexedDB packages 记录中新增带格式版本的 unpacked 数据，与 ZIP、发布版本及唯一缓存代次一起原子保存。源码、文件 Map、资源清单沿用解析结果；网络下载复用已校验的解析结果。旧记录首次读取时解压并补写，事务内核对代次，不能覆盖新包或复活已删除记录。持久缓存损坏时回退 ZIP；补写失败不阻断本次组件运行。

**Tech Stack:** 原生 IndexedDB、JavaScript/TypeScript、Vitest。

## 边界

- 保留 ZIP 供恢复、导出；增加的磁盘空间换取后续启动免解压。
- 无新增请求、无数据库版本升级、无依赖、构建配置或服务端改动。
- 现有路径、文件大小、解压体积与摘要校验继续在写入前执行。
- 仍保留页内 Promise 合并；持久缓存版本变化或被删除后不得误用旧结果。
- 不承诺真实浏览器毫秒数；按 AGENTS.md 仅本地提交，不创建分支、不推送。

## 步骤

- [x] 测试先复现刷新重复解压；覆盖旧 ZIP 补写、损坏恢复、更新/删除竞争与写入失败。
- [x] 实现原子保存解压数据、读取复用和旧记录条件补写；下载路径传入已解析结果。
- [x] 验证定向/全量测试、类型/Lint 与扩展打包，完成独立审查。
- [x] 更新开发文档和 CHANGELOG，本地提交。
