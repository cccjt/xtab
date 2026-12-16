# 组件详情与 AI 调试统一接口

用户已批准统一实现 2026-12-16 对话中的方案。目标是让组件作者一次声明详情外观，并让 AI 无需坐标点击即可调试指定实例。

## 方案与边界

复用现有桌面卡片注册表和宿主控制器；不增加第二套弹窗，也不依赖 DOM 注入。保留浏览器模拟点击用于验证脚本真实入口。编辑器专用调试协议继续兼容。

- `GM_openDetail({fullscreen:true,header:false,width:1100,height:720,radius:16})` 首帧铺满标签页；旧调用默认普通窗口，小屏仍按现有 CSS 自动铺满。
- 新增 `GM_setDetailOptions(options)` 局部更新已打开的详情；未传字段保持原值，关闭状态拒绝更新。`GM_setDetailFullscreen` 保持兼容。
- 新一次打开使用该次选项与默认值；已打开时重复 open 只合并明确字段，不重建实例。退出全屏恢复声明宽高。
- AI 增加 `widget.detail.open/close/update`、`widget.runtime.status`。扩展必须传有效 `tabId` 和 `itemId`，网页桥接仅控制自身页面并拒绝 tabId。
- 返回 `tabId/itemId`、卡片状态及详情的 open/loading/ready/error/fullscreen/header/options/bounds；ready 表示沙箱脚本初始化成功，不代表组件自有网络数据加载完成。
- 不存在的页面、非 xTab 页面、缺失/未挂载实例、错误参数明确失败；禁止猜测目标或批量控制同款卡片。
- 状态与调试操作不修改源码、桌面存储或持久化布局。提交审核、删除、移除仍需要用户明确确认。
- 三种可复制模板：普通、无标题、全屏；自绘布局带关闭入口。修正文档独立沙箱生命周期，更新 AI 开发提示词和桥接说明。

## 实现约束

沿用 Vue/TypeScript/原生 JS，无新依赖。工作区已有他人修改，保持原样；用户禁止未经允许创建分支，因此不创建分支，不推送。测试仅执行当前 tests，排除 artifacts 历史副本。
