# 统一定位信息实施计划

> **For agentic workers:** 使用 executing-plans 按任务实施并验证，不创建分支、不提交、不部署。

**Goal:** config 按请求附带 IP 城市定位，所有组件通过只读 GM_getLocation() 复用；天气不再单独访问定位接口。

**Architecture:** 用户已确认 location 放在 config 顶层，包含状态及城市、省份、国家、坐标，不返回原始 IP。动态信息不进入公共默认缓存、内置默认文件或 cloudstrong。宿主只读统一配置缓存；首次缓存未到时有界等待本地变更，不发起网络。天气业务响应继续使用独立接口及既有 Redis 两小时缓存与并发锁。

**Tech Stack:** Java/Spring/Redis，TypeScript/Vue，组件 JavaScript。

**Approaches:** 单独定位请求违反本次要求；将定位放入默认 desktop 会串用户且混入配置同步。因此在公共缓存外附加请求定位，并通过宿主只读 API 暴露。缓存未就绪时等待最多 10 秒，失败返回 unavailable；不影响手动选城和已有天气显示。

- [x] 后端：先补 config 请求隔离、失败降级测试；Controller 在公共响应复制后附加 location；核对既有天气缓存 TTL，验证并发及错误隔离。
- [x] 宿主：先补校验、只读、首次迟到及超时测试；实现 config-location.ts，接入 config 校验、桌面沙箱及网页插件 GM_getLocation()，预览不读取真实定位。
- [x] 天气：先补零定位网络请求与无独立定位缓存测试；云组件与原生适配读取宿主位置，更新插件版本、默认嵌入源与生成副本，不覆盖手动选择。
- [x] 交付：更新 SDK 契约与内部文档，全量测试、类型检查、lint、Java 验证与构建，生成本地扩展及天气组件包；只读审查，追加变更日志，不部署或上传。
