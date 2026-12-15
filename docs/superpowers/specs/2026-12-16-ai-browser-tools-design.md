# AI 浏览器开发通道

用户要求：AI 客户端配对后尽可能获得浏览器能力，便于开发和调试爬虫，包括截图、日志、存储、DOM 和浏览器 API。

## 方案

在现有本地桥接和配对机制上扩展，保留组件命令。仅逐项添加业务命令会不断遗漏 API；仅暴露 CDP 又不能覆盖扩展存储、下载等 API。因此采用浏览器 API 通用调用和 CDP 调试通道，并提供页面操作快捷命令。

- `browser.capabilities` 列出实际暴露的 API、事件和当前权限，网页版明确报告不支持扩展能力。
- `browser.call` 用 API 路径和 JSON 参数调用扩展后台可用的浏览器方法，支持 Promise、同步和显式 callback 模式；禁止原型路径和把函数字符串当扩展代码执行。
- `browser.subscribe/unsubscribe/events` 订阅浏览器事件并按游标读取有界缓冲。CDP 事件也在此读取，包含目标和方法。缓冲截断有明确标识。
- `debugger.attach/command/detach` 提供浏览器允许的 CDP 域，支持子会话。仅管理此连接建立的调试会话。
- `page.evaluate` 支持异步表达式、返回对象句柄和执行上下文；`page.dom` 读取 DOM；`page.screenshot` 截取视口或整页。DOM 修改和网页存储操作使用 evaluate 或原始 CDP。
- 关闭、撤销配对和连接断开后释放调试会话及监听；已经开始的浏览器操作不承诺回滚，待执行旧命令不再运行。命令有超时，超时不伪装为取消成功。
- Chromium 增加 debugger、tabs、activeTab、webNavigation、webRequest、downloads、browsingData、tabGroups 和 `<all_urls>`。保留既有权限；Firefox 打包去掉不支持的 debugger，能力以运行时发现为准。
- 更新设置、配对说明和 AI 安装文档；现有组件发布/删除确认语义保留。

## 边界

不绕过浏览器页面限制、企业策略、用户手势和系统授权。已有配对授权覆盖新增开发能力，说明同步更新。浏览器事件和截图只通过既有本机桥接返回。大结果明确报错，事件丢弃可由游标检测。

## 验证

测试真实命令路由、API 接收者绑定、callback 错误、原型路径拒绝、CDP 目标隔离、异常和超时、事件缓冲、断连清理与排队取消，以及服务器新命令接受。运行类型检查、相关测试和项目测试、构建。真实浏览器测试可用时验证截图、DOM 修改、日志和存储往返；无法实测则明确说明。
