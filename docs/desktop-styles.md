# 桌面样式维护

保持现有外观与交互，桌面样式由项目源码直接维护。`reference-desktop.css` 和覆盖生产样式的旧提取工具已经移除；旧构建中的 35 组哈希作用域迁为有含义的 `data-xtab-*` 属性。属性选择器仍占一个属性优先级，避免迁移改变层叠结果。Vue 自己为本项目 `<style scoped>` 生成的标记属于正常构建产物，与手工保留旧哈希不同。

| 文件 | 负责内容 |
| --- | --- |
| `src/desktop/shell.css` | 桌面骨架、搜索、分组、图标和通用控件 |
| `src/desktop/desktop.css` | 桌面配置变量、卡片、工具类和交互状态 |
| `src/desktop/settings.css` | 设置面板、输入控件、主题与侧边栏选项 |
| `src/desktop/wallpaper-picker.css` | 壁纸库、分类、预览与参数面板 |
| `src/desktop/help-dialog.css` | 使用指南与布局提示 |
| `src/desktop/search-history.css` | 搜索历史与建议列表 |

例如侧栏使用 `data-xtab-sidebar`，网格使用 `data-xtab-grid`，设置容器使用 `data-xtab-settings`，共享页签使用 `data-xtab-tabs`。模板、手写渲染函数及 `__scopeId` 使用同一语义属性；新增控件继续使用对应项目作用域，不从参考包复制编译标记。

迁移保留有效声明和级联顺序，删除 19 条无现有模板对应的规则/动画。保持外观需要保留部分来自参考实现的声明；迁移不改变来源归属，来源说明见 `public/NOTICE.txt`。

## 验证记录

固定数据、相同视口，禁用过渡动画后比较几何与 15 项计算样式，排除时钟动态数字：桌面 124 节点、图标设置 479 节点、桌面外观（含侧边栏）535 节点、壁纸设置 283 节点、纯色壁纸库采样 2000 节点、深色/右侧栏/独立间距/不换行桌面 108 节点、展开文件夹 125 节点，差异均为 0。仅代表这些状态的采样，不宣称所有屏幕尺寸或动画帧已穷尽。

证据在 `artifacts/owned-assets/visual-comparison.json` 和截图。迁移前源码副本、旧样式及映射保存在项目外 `xtab-crx-reference/audit/2026-12-13-owned-assets`，另有逐文件 SHA-256 清单；生产页面不读取这些文件。
