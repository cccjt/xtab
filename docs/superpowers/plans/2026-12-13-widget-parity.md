# 四个独立组件完整对齐旧版内置实现

> **For agentic workers:** Use superpowers:executing-plans or subagent-driven-development. 按独立组件划分修改范围，主代理统一验收与提交。

**Goal:** 天气、日历、新闻（热搜榜）、备忘录在独立 ZIP 沙箱中恢复旧版五种尺寸、详情外观及全部交互。

**Architecture:** 以项目外只读归档的原实现和 native 补丁为依据，移植必要组件源码/样式/素材；不恢复旧宿主，不引入整包或原站 API。共享宿主补充实际网格尺寸、主题与详情窗口选项，备忘录继续使用隔离存储，富文本仅迁入编辑器所需依赖。

**Tech Stack:** Vue 3、现有 GM SDK、隔离 iframe、ZIP 本机资源、Vitest。

**Spec:** 用户明确选择“外观和全部交互功能都对齐”；参考 native/xtab-{weather,calendar,topsearch,notes}.js 与 ../xtab-crx-reference/public/xtab 的对应组件。

## Global Constraints

- 保留独立 ZIP 导入方式、现有数据与自有接口；归档只读，构建不得依赖归档。
- 不改无关创建页按钮，不改构建配置，不新建分支，不推送。
- 不把“固定到桌面”简化为列表置顶，不把富文本替换为简化 contenteditable。
- 保留既有错误/重试/账号与实例隔离；外观相同不意味着复刻旧版错误。

## Review Focus

- 1x1 与 2x2 必须由实际网格尺寸区分，调整尺寸不得重启组件或丢失草稿。
- 详情不应重复宿主标题栏；关闭、Esc、全屏、窄窗口均能恢复卡片。
- 预览不得读真实账号/私有数据，浮动内容不能截获桌面空白区域事件。
- 备忘录保存失败、远端变更、账号变化、HTML/Markdown 和图片不得静默丢失。
- 销毁后异步网络/库加载/计时器/监听不得继续写状态。

## Task 1: 通用沙箱布局信息与详情选项（主代理）

Files: native/script-{widget,host,runner}.js, src/desktop/script-widget.css, DesktopAddDialog.vue 的预览数据字段, tests/script-*。

Interface: GM_info.size 为行x列字符串，GM_info.theme 为 light/dark；GM_onLayoutChange(callback) 在 size/theme 变化时回调 {size,theme}，返回取消函数。GM_openDetail({width,height,header,radius}) 可选，省略保持旧行为；GM_closeDetail 保持。GM_setDetailFullscreen(boolean) 用于自定义标题栏。

- [x] 添加运行时消息和无重启布局更新测试，确认失败。
- [x] 实现白名单/数值限界、动态字段与事件，避免暴露 DOM/宿主服务。
- [x] 对自定义详情、关闭返回及动态大小/主题做浏览器核验。

## Task 2: 天气（weather_parity）

Files: plugins/weather/**, tests/widget-plugin-weather.test.ts。

- [x] 按旧版五尺寸 DOM 写测试，覆盖零温、负温和缺失值图表。
- [x] 恢复尺寸分支和字号；用原详情尺寸、标题和按钮；校正曲线点/标签，保留城市搜索/定位/历史与逐时翻页交互。
- [x] 运行天气测试并报告迁移资源来源。

## Task 3: 日历（calendar_parity）

Files: plugins/calendar/**, tests/widget-plugin-calendar.test.ts。

- [x] 测试五尺寸、宽卡60秒回今天、独立日期工具与重置、节日月分组。
- [x] 恢复卡片、年月选择、详情信息、星座/数九/三伏/月相、节日时间线、工具行为及小屏布局。
- [x] 运行日历测试，覆盖公历改革跳日、跨年、班休与周起始。

## Task 4: 新闻（news_parity）

Files: plugins/news/**, tests/widget-plugin-news.test.ts。

- [x] 测试尺寸、订阅上下限、三处排序、搜索/视图切换与刷新范围。
- [x] 恢复小卡 logo、榜单卡点击/hover、原详情/分类/侧面板/网格布局、拖拽排序和增量加载。
- [x] 保留自有白名单接口、真实错误提示和并发/销毁边界，运行新闻测试。

## Task 5: 备忘录（主代理）

Files: plugins/notes/**, tests/widget-plugin-notes.test.ts, 必要通用浮动视图 SDK。

- [x] 从原编辑器及浮动便签实现提取功能清单与依赖，测试 HTML/Markdown、格式命令、图片/表格/链接和固定到桌面。
- [x] 移入必要富文本依赖并适配 GM 存储/上传，不复制原宿主账号与接口。
- [x] 恢复原卡片、标题/列表/编辑器布局及浮动固定便签，验证写入/失败/重载和编辑状态。

## Task 6: 集成验收

- [x] 更新四包版本/说明，运行 tools/build-widget-plugins.mjs，确认 ZIP 与源码一致。
- [x] 浏览器对照旧版与当前各尺寸卡片和详情，保存验收截图；修复差异后复测。
- [x] 全量测试、类型检查、相关 lint、构建扩展包；独立审查。
- [x] 更新 CHANGELOG，仅本地提交本任务变更。

## 验收记录

- 最终全量测试 1076 通过、2 个既有在线测试跳过；类型检查及构建通过，生成 Chromium/Firefox 扩展包。
- 浏览器检查五尺寸、天气切城/指标/逐时翻页、日历日期工具、新闻搜索/订阅拖拽/网格、备忘录 Markdown/表格/图片粘贴/固定便签/菜单 Escape。截图位于 artifacts/*-parity.jpg 与 artifacts/widgets-*.jpg。
- 当前 IAB 公开天气/新闻接口无法连通；正常数据界面使用仅在 fixture 显式 sample=1 启用的固定样本，生产插件不含样本。实际触屏硬件未测试。
- 天气折线仍以 SVG 绘制，保留原版定义的交互；备忘录图片内嵌保存，旧宿主数据不自动迁入新实例。
- 独立审查后修复浮动卡片跟随位置、停止代次和视口缩小限界。
