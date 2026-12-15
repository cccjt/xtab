# AI 浏览器工具实施计划

设计：`docs/superpowers/specs/2026-12-16-ai-browser-tools-design.md`。

1. 在 `tests/ai-browser.test.ts` 建立 API 和 CDP 边界夹具，先验证新命令尚不可用；覆盖参数、绑定、事件游标、错误、清理和目标隔离。
2. 实现 `src/ai-browser.ts`：能力发现、API 调用、事件订阅、有界结果和超时、调试会话及页面快捷命令。浏览器实现作为依赖注入便于测试。
3. 在 `ai-commands`、`ai-defaults`、`ai-client`、`ai-bridge` 中连接控制器；确保断连后旧排队命令失效并释放控制器资源。
4. 更新参考服务白名单并扩展其 HTTP/WebSocket 集成测试；更新 manifest 和 Firefox 构建转换。
5. 更新 AI 接入页和配对/设置文案，给出爬虫调试命令和存储读写示例。
6. 运行相关测试、类型检查、全量测试和构建，审查差异及权限边界。

审查重点：不支持的 API、callback 报错、用户关闭调试、断开期间 attach 完成、事件丢弃和大返回值、Firefox 能力差异、网页模式、旧命令排队。

## 完成验证

- 类型检查及本次修改文件 ESLint 通过；Chromium/Firefox 构建通过。
- 全量测试以 4 workers 运行：1267 通过、2 个后端 live 测试跳过。默认并发曾使既有备忘录打包测试超过 5 秒；降低并发后通过，未放宽测试限时。
- `node tools/check-ai-browser.mjs` 在独立 Edge 配置实测 13 项通过：能力发现、DOM、DOM 修改、localStorage、Cache Storage、IndexedDB、扩展存储、Cookie、console、network、整页截图、扩展页截图、调试清理。
- 独立审查发现的二进制请求体丢失及调试恢复命令串行阻塞均已用回归测试复现并修复。
