天气 ZIP 插件

入口 main.js，卡片建议宽 4 格、高 2 格。通过 xTab「导入插件」导入 ZIP，点击天气卡片打开详情。
城市查询、IP 自动定位、逐小时和七日预报使用现有 api.ycwlsoft.com 天气接口。首次需要联网，成功结果由 GM_poll 在本地缓存两小时，失败后十分钟重试并保留上次天气。城市和历史记录保存在当前插件实例的 GM_storage 中。

迁移来源：现有 xTab 天气卡片、native/weather-detail.js、天气数据模型及其 CSS。详情的折线图以 SVG 保留原有坐标、数值标签和交互布局，不携带 ECharts 运行库。天气图标与背景均随包提供；不依赖项目外归档。

资源归属：
- 原有 xTab 天气界面、样式和天气背景由本项目迁移。
- Tabler 图标：@tabler/icons-vue v3.46.0，MIT。
- Lucide 图标：v0.468.0，ISC（见下方原许可）。
- 天气 SVG：原项目的 weather-icons 素材，保留原始文件。

ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
