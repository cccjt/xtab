# 素材使用清单

审计范围：`public/media`。依据正式入口依赖、CSS/字体依赖、动态枚举及历史配置路径。

未读取用户快照或线上后端配置；“当前未使用”表示当前正式代码无引用证据，不表示任意用户配置都不会使用。此次只删除品牌资源，其他候选保留。

复查命令：`node tools/audit-media.mjs`。本轮清理前的完整快照保存在项目外归档及 `artifacts/owned-assets/media-before.json`；带该参数运行可包含已删除条目。

| 分类 | 文件数 | 字节 |
| --- | ---: | ---: |
| 正式使用 | 40 | 85576 |
| 动态配置兼容保留 | 183 | 8007522 |
| 当前未使用候选 | 76 | 1612675 |
| 品牌已移除 | 15 | 113348 |

## 正式使用

| 文件 | 字节 | 依据 / 历史用途 |
| --- | ---: | --- |
| `assets/startup-wallpaper.svg` | 606 | src/bootstrap-defaults.json:51；src/bootstrap-defaults.json:52 |
| `catalog/001.png` | 4765 | src/desktop/DesktopShell.vue:1299 |
| `offline/71aec2c8a89d44f0.svg` | 2336 | src/desktop/DesktopShell.vue:1400；src/desktop/DesktopWallpaperPicker.vue:104 |
| `offline/84f188bef706a074.svg` | 2263 | src/desktop/DesktopShell.vue:1401；src/desktop/DesktopWallpaperPicker.vue:104 |
| `offline/cd26d57de65ec6a7.svg` | 5139 | src/desktop/DesktopSearchEngines.vue:100；src/desktop/DesktopShell.vue:1399；src/desktop/DesktopShell.vue:1579；src/desktop/DesktopWallpaperPicker.vue:106 |
| `offline/unavailable.svg` | 189 | src/desktop/DesktopGuide.vue:47；src/desktop/layout.ts:89 |
| `search/360.svg` | 290 | src/desktop/DesktopLocalSearch.vue / DesktopSearchEngines.vue：搜索引擎枚举 |
| `search/baidu.svg` | 288 | src/desktop/DesktopLocalSearch.vue / DesktopSearchEngines.vue：搜索引擎枚举 |
| `search/bing.svg` | 286 | src/desktop/DesktopLocalSearch.vue / DesktopSearchEngines.vue：搜索引擎枚举 |
| `search/custom.svg` | 318 | src/desktop/DesktopSearchEngines.vue:101；src/desktop/DesktopSearchEngines.vue:145；src/desktop/DesktopLocalSearch.vue / DesktopSearchEngines.vue：搜索引擎枚举 |
| `setting/icon_about.svg` | 1784 | src/desktop/DesktopSettings.vue：tabs 枚举与动态 img 路径 |
| `setting/icon_account.svg` | 943 | src/desktop/DesktopSettings.vue：tabs 枚举与动态 img 路径 |
| `setting/icon_icon.svg` | 555 | src/desktop/DesktopSettings.vue：tabs 枚举与动态 img 路径 |
| `setting/icon_layout.svg` | 1753 | src/desktop/DesktopSettings.vue：tabs 枚举与动态 img 路径 |
| `setting/icon_wallpaper.svg` | 2210 | native/content-api.js:10；src/desktop/DesktopSettings.vue：tabs 枚举与动态 img 路径 |
| `setting/icon-wallpaper-bing.svg` | 264 | native/content-api.js:13；src/desktop/wallpaper-picker.ts：wallpaperCategories；DesktopWallpaperPicker.vue 动态 mask |
| `setting/icon-wallpaper-color.svg` | 207 | src/desktop/wallpaper-picker.ts：wallpaperCategories；DesktopWallpaperPicker.vue 动态 mask |
| `setting/icon-wallpaper-commons.svg` | 299 | native/content-api.js:13；src/desktop/wallpaper-picker.ts：wallpaperCategories；DesktopWallpaperPicker.vue 动态 mask |
| `setting/icon-wallpaper-custom.svg` | 286 | src/desktop/wallpaper-picker.ts：wallpaperCategories；DesktopWallpaperPicker.vue 动态 mask |
| `setting/icon-wallpaper-favorite.svg` | 351 | src/desktop/wallpaper-picker.ts：wallpaperCategories；DesktopWallpaperPicker.vue 动态 mask |
| `setting/icon-wallpaper-mixed.svg` | 274 | native/content-api.js:13；src/desktop/wallpaper-picker.ts：wallpaperCategories；DesktopWallpaperPicker.vue 动态 mask |
| `setting/icon-wallpaper-picsum.svg` | 376 | native/content-api.js:13；src/desktop/wallpaper-picker.ts：wallpaperCategories；DesktopWallpaperPicker.vue 动态 mask |
| `setting/icon-wallpaper-video.svg` | 228 | native/content-api.js:13；src/desktop/wallpaper-picker.ts：wallpaperCategories；DesktopWallpaperPicker.vue 动态 mask |
| `setting/icon-wallpaper-wallhaven.svg` | 225 | native/content-api.js:13；src/desktop/wallpaper-picker.ts：wallpaperCategories；DesktopWallpaperPicker.vue 动态 mask |
| `webfont/AbrilFatface-Regular.woff` | 4072 | public/media/webfont/index.css：CSS url(./AbrilFatface-Regular.woff) |
| `webfont/Aldrich-Regular.woff` | 3596 | public/media/webfont/index.css：CSS url(./Aldrich-Regular.woff) |
| `webfont/Arial-Rounded-Bold.woff` | 3344 | public/media/webfont/index.css：CSS url(./Arial-Rounded-Bold.woff) |
| `webfont/Bebas.woff` | 2692 | public/media/webfont/index.css：CSS url(./Bebas.woff) |
| `webfont/ds-digi.woff` | 2768 | public/media/webfont/index.css：CSS url(./ds-digi.woff) |
| `webfont/Expansiva.woff` | 3304 | public/media/webfont/index.css：CSS url(./Expansiva.woff) |
| `webfont/HarmonyOS_Sans.woff` | 2684 | public/media/webfont/index.css：CSS url(./HarmonyOS_Sans.woff) |
| `webfont/index.css` | 1737 | src/desktop/DesktopShell.vue:254；src/desktop/DesktopShell.vue：字体样式表加载 |
| `webfont/JetBrainsMono.woff` | 4040 | public/media/webfont/index.css：CSS url(./JetBrainsMono.woff) |
| `webfont/Merriweather-Regular.woff` | 3972 | public/media/webfont/index.css：CSS url(./Merriweather-Regular.woff) |
| `webfont/MiSans-Normal.woff` | 2816 | public/media/webfont/index.css：CSS url(./MiSans-Normal.woff) |
| `webfont/Nabla.woff` | 8400 | public/media/webfont/index.css：CSS url(./Nabla.woff) |
| `webfont/Orbitron-VariableFont_wght.woff` | 3844 | public/media/webfont/index.css：CSS url(./Orbitron-VariableFont_wght.woff) |
| `webfont/PlusJakartaSans.woff` | 4252 | public/media/webfont/index.css：CSS url(./PlusJakartaSans.woff) |
| `webfont/Silkscreen-Regular.woff` | 3252 | public/media/webfont/index.css：CSS url(./Silkscreen-Regular.woff) |
| `webfont/TrainOne-Regular.woff` | 4568 | public/media/webfont/index.css：CSS url(./TrainOne-Regular.woff) |

## 动态配置兼容保留

这些资源可通过后端默认桌面、云同步快照、图标编辑或历史 `/xtab/` 路径进入 `assetPath`；静态代码没有逐个写死名称，因此保留。

| 文件 | 字节 | 依据 / 历史用途 |
| --- | ---: | --- |
| `catalog/000.webp` | 32516 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/002.svg` | 206 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/003.svg` | 206 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/004.jpg` | 47690 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/005.svg` | 2042 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/006.svg` | 11641 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/007.svg` | 5343 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/008.jpg` | 23077 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/009.svg` | 206 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/011.svg` | 2963 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/012.svg` | 3294 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/013.svg` | 4408 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/014.svg` | 2938 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/015.svg` | 2489 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/016.png` | 13773 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/017.webp` | 11184 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/018.svg` | 3334 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/019.svg` | 14241 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/020.png` | 27505 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/021.png` | 9251 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/022.png` | 48921 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/023.jpg` | 23259 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/024.svg` | 3340 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/025.svg` | 1216 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/026.svg` | 4191 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/027.svg` | 1106 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/028.svg` | 2314 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/029.svg` | 3665 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/030.svg` | 1388 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/031.svg` | 233 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/032.svg` | 6234 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/033.svg` | 935 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/034.svg` | 579 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/035.svg` | 3755 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/036.svg` | 1558 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/037.svg` | 641 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/038.svg` | 471 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/039.svg` | 1559 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/040.svg` | 1067 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/041.svg` | 574 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/042.svg` | 3199 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/043.svg` | 768 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/044.svg` | 5220 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/045.svg` | 3431 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/046.svg` | 3120 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/047.svg` | 3087 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/048.svg` | 1343 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/049.jpg` | 5735 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/050.svg` | 1507 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/051.svg` | 1846 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/052.svg` | 206 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/053.svg` | 2194 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/054.svg` | 2837 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/055.svg` | 2143 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/056.svg` | 448 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/057.png` | 93195 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/058.svg` | 1255 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/059.svg` | 2777 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/060.svg` | 3485 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/061.svg` | 2640 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/062.svg` | 4252 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/063.svg` | 2015 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/064.svg` | 2419 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/065.svg` | 1610 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/066.png` | 5596 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/067.jpg` | 6055 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/068.png` | 4773 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/069.svg` | 2349 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/070.png` | 21719 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/071.svg` | 851 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/072.svg` | 4029 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/073.svg` | 1892 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/074.svg` | 3546 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/075.svg` | 2579 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/076.svg` | 3330 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/077.svg` | 1118 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/078.svg` | 2161 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/079.svg` | 2127 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/080.svg` | 2136 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/081.svg` | 6099 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/082.svg` | 1528 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/083.svg` | 1813 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/084.webp` | 10026 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/085.svg` | 1596 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/086.svg` | 2051 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/087.png` | 9783 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/088.webp` | 17866 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/089.png` | 17127 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/090.svg` | 1806 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/091.svg` | 3942 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/092.svg` | 3873 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/093.png` | 10375 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/094.png` | 4597 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/095.svg` | 3649 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/096.svg` | 2136 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/097.svg` | 2412 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/098.png` | 70826 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/099.png` | 47571 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/100.png` | 33629 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/101.svg` | 3869 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/102.png` | 23588 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/103.png` | 4108 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/104.svg` | 3240 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/105.png` | 29994 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/106.png` | 10018 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/107.svg` | 3423 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/108.svg` | 1617 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/109.svg` | 1307 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/110.svg` | 6750 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/111.svg` | 1266 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/112.svg` | 2481 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/113.svg` | 2489 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/114.svg` | 855 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/115.svg` | 1402 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/116.svg` | 5061 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/117.svg` | 6927 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/118.png` | 6124 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/119.svg` | 2086 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/120.png` | 7325 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/121.svg` | 663 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/122.svg` | 2494 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/123.svg` | 2226 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/124.png` | 8428 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `catalog/125.svg` | 5717 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径 |
| `offline/002de32e36924b84.svg` | 1028 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:33 |
| `offline/023d06ac065d3cc7.jpg` | 29457 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:47 |
| `offline/04ec6a54e309dfe9.svg` | 1022 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:28 |
| `offline/04f88096e67c7dd6.svg` | 670 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:5 |
| `offline/082247a9aaf3d4e9.svg` | 9390 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:19 |
| `offline/172e46267b9b264e.svg` | 4112 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:26 |
| `offline/1a022cf91b048c56.svg` | 7072 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:17 |
| `offline/1e4ef807fb623627.svg` | 6711 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:27 |
| `offline/2034fe697f2089fa.jpg` | 207630 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:41 |
| `offline/2ad4ef9d9997f6e9.png` | 301291 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:25 |
| `offline/2ea8ec431fbd2f40.svg` | 1500 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:22 |
| `offline/31b826f8fcf4429d.jpg` | 108949 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:48 |
| `offline/3211d360b20b020d.svg` | 926 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:32 |
| `offline/38d9e73fd11e5f01.jpg` | 758968 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:38 |
| `offline/3f3be28a884a478a.jpg` | 83113 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:39 |
| `offline/3fbce86b774811b3.svg` | 1645 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:20 |
| `offline/42ed4e6abd053fb5.jpg` | 1588751 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:49 |
| `offline/4405a4fbc4d13d5c.svg` | 2788 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:15 |
| `offline/51a1cd41a4b8dede.svg` | 3799 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:10 |
| `offline/5659ac89f4054a1d.svg` | 2967 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:3 |
| `offline/5757d51a58de9b0f.svg` | 8452 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:29 |
| `offline/5802b83a592ba8c1.jpg` | 816867 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:36 |
| `offline/58c507565b1650ce.svg` | 1422 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:31 |
| `offline/59543b1a1e9a4fac.jpg` | 15232 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:52 |
| `offline/5ad28c62e729b468.png` | 24188 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:8 |
| `offline/5d1023e41e0b840f.svg` | 5179 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:21 |
| `offline/600c940d0e30288d.png` | 12330 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:2 |
| `offline/60a7c84386104e1a.jpg` | 35753 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:45 |
| `offline/68bbbecf1db58971.jpg` | 40636 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:40 |
| `offline/6ea04ea4ac812215.svg` | 2484 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:18 |
| `offline/734ca91b80cca60f.jpg` | 101356 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:44 |
| `offline/777bba05cf5ee700.jpg` | 26633 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:53 |
| `offline/7822784a40c3c58e.jpg` | 1416260 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:51 |
| `offline/8099d3ba171f9d1a.svg` | 1687 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:16 |
| `offline/82740fa8e938036e.svg` | 3113 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:12 |
| `offline/84207019bbf43063.svg` | 820 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:14 |
| `offline/8956f165e75454fd.svg` | 1490 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:11 |
| `offline/8e4b39725718351e.jpg` | 29934 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:46 |
| `offline/8f100dc2d2d8ce9e.svg` | 7845 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:7 |
| `offline/8f215ae4ad896856.png` | 5033 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:23 |
| `offline/948c8aa4722cdaab.svg` | 3391 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:13 |
| `offline/afaca8de044b2fb5.jpg` | 50422 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:43 |
| `offline/b6da75206023e90b.jpg` | 684556 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:50 |
| `offline/b782fe8b8cd7acdc.svg` | 4766 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:4 |
| `offline/baece94fe412bbc0.jpg` | 215534 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:37 |
| `offline/bda35d7ebe0efa75.jpg` | 83116 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:42 |
| `offline/bfb19f90438791c9.svg` | 2758 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:6 |
| `offline/c22d3405864de7b9.svg` | 1282 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:9 |
| `offline/cca7a7a35a7db48c.svg` | 2736 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:30 |
| `offline/ddd37fee3d378bd8.png` | 331899 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:24 |
| `offline/f7ffd80dafdfa368.svg` | 1055 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；仅旧适配代码：native/offline-assets.json:34 |
| `offline/hotsearch/74KvxwokxM.png` | 1671 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；plugins/news/assets/74KvxwokxM.png：字节相同的独立插件资源；不读取 public/media |
| `offline/hotsearch/DpQvNABoNE.png` | 1677 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；plugins/news/assets/DpQvNABoNE.png：字节相同的独立插件资源；不读取 public/media |
| `offline/hotsearch/Jb0vmloB1G.png` | 892 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；plugins/news/assets/Jb0vmloB1G.png：字节相同的独立插件资源；不读取 public/media |
| `offline/hotsearch/KqndgxeLl9.png` | 3070 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；plugins/news/assets/KqndgxeLl9.png：字节相同的独立插件资源；不读取 public/media |
| `offline/hotsearch/mproPpoq6O.png` | 1777 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；plugins/news/assets/mproPpoq6O.png：字节相同的独立插件资源；不读取 public/media |
| `offline/hotsearch/Om4ejxvxEN.png` | 519 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；plugins/news/assets/Om4ejxvxEN.png：字节相同的独立插件资源；不读取 public/media |
| `offline/hotsearch/toutiao.png` | 898 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；plugins/news/assets/toutiao.png：字节相同的独立插件资源；不读取 public/media |
| `offline/hotsearch/Y2KeDGQdNP.png` | 531 | src/desktop/layout.ts：assetPath/readEntry/wallpaperSource 动态路径；plugins/news/assets/Y2KeDGQdNP.png：字节相同的独立插件资源；不读取 public/media |

## 当前未使用候选

| 文件 | 字节 | 依据 / 历史用途 |
| --- | ---: | --- |
| `app/calculator/icon-angle.svg` | 758 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-area.svg` | 913 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-bmi.svg` | 2457 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-calculator.svg` | 2138 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-date.svg` | 3203 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-exchangerate.svg` | 1325 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-hex.svg` | 2120 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-house.svg` | 1286 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-length.svg` | 1880 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-power.svg` | 1265 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-pressure.svg` | 1474 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-relationship.svg` | 4608 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-speed.svg` | 2626 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-strength.svg` | 1594 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-tax.svg` | 1862 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-temperature.svg` | 1352 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-time.svg` | 895 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-uppercase.svg` | 2413 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-volume.svg` | 1413 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-weight.svg` | 1903 | 正式依赖和动态枚举未命中 |
| `app/calculator/icon-work.svg` | 2685 | 正式依赖和动态枚举未命中 |
| `app/muyu/hammer.webp` | 5946 | 正式依赖和动态枚举未命中 |
| `app/muyu/muyu.webp` | 6604 | 正式依赖和动态枚举未命中 |
| `app/muyu/muyu0.mp3` | 2341 | 正式依赖和动态枚举未命中 |
| `app/muyu/muyu1.mp3` | 5923 | 正式依赖和动态枚举未命中 |
| `app/muyu/muyu10.mp3` | 10493 | 正式依赖和动态枚举未命中 |
| `app/muyu/muyu2.mp3` | 4360 | 正式依赖和动态枚举未命中 |
| `app/muyu/muyu3.mp3` | 10493 | 正式依赖和动态枚举未命中 |
| `app/muyu/muyu4.mp3` | 4878 | 正式依赖和动态枚举未命中 |
| `app/muyu/muyu5.mp3` | 10493 | 正式依赖和动态枚举未命中 |
| `app/muyu/muyu6.mp3` | 10493 | 正式依赖和动态枚举未命中 |
| `app/muyu/muyu7.mp3` | 5923 | 正式依赖和动态枚举未命中 |
| `app/muyu/muyu8.mp3` | 5923 | 正式依赖和动态枚举未命中 |
| `app/muyu/muyu9.mp3` | 10493 | 正式依赖和动态枚举未命中 |
| `assets/bg-CJNxJb1Y.jpg` | 5748 | 正式依赖和动态枚举未命中 |
| `assets/dida-DXPjLSJj.mp3` | 10467 | 正式依赖和动态枚举未命中 |
| `assets/like-_AH1HjVf.png` | 11351 | 正式依赖和动态枚举未命中 |
| `assets/PDF-21-CZ-8NfjM.svg` | 25602 | 正式依赖和动态枚举未命中 |
| `assets/PDF-22-D7P0N7q6.svg` | 26543 | 正式依赖和动态枚举未命中 |
| `assets/PDF-24-DQQ0HGyC.svg` | 19752 | 正式依赖和动态枚举未命中 |
| `assets/pdf.worker-CAsDwngN.js` | 1182430 | 正式依赖和动态枚举未命中 |
| `assets/thumb-BIjxUlrO.png` | 5620 | 正式依赖和动态枚举未命中 |
| `assets/translate-logo-Z2XXEDg4.svg` | 11471 | 正式依赖和动态枚举未命中 |
| `assets/x-icon-qPAB74ev.png` | 6009 | 正式依赖和动态枚举未命中 |
| `audio/complete.mp3` | 7596 | 正式依赖和动态枚举未命中 |
| `icon/edge.ico` | 9662 | 正式依赖和动态枚举未命中 |
| `img/bilibili.svg` | 4118 | 正式依赖和动态枚举未命中 |
| `img/wechat.svg` | 1677 | 正式依赖和动态枚举未命中 |
| `login/qq.svg` | 5920 | 正式依赖和动态枚举未命中 |
| `login/weibo.svg` | 3250 | 正式依赖和动态枚举未命中 |
| `setting/icon_backup.svg` | 943 | 正式依赖和动态枚举未命中 |
| `setting/icon_experiment.svg` | 1776 | 正式依赖和动态枚举未命中 |
| `setting/icon_open.svg` | 940 | 正式依赖和动态枚举未命中 |
| `setting/icon_reset.svg` | 2478 | 正式依赖和动态枚举未命中 |
| `setting/icon_search.svg` | 1928 | 正式依赖和动态枚举未命中 |
| `setting/icon_sidebar.svg` | 953 | 正式依赖和动态枚举未命中 |
| `setting/icon_subscription.svg` | 1644 | 正式依赖和动态枚举未命中 |
| `setting/icon_theme.svg` | 2448 | 正式依赖和动态枚举未命中 |
| `setting/icon_time.svg` | 1027 | 正式依赖和动态枚举未命中 |
| `tide.png` | 1970 | 正式依赖和动态枚举未命中 |
| `todo-done.png` | 23769 | 正式依赖和动态枚举未命中 |
| `videoposter.webp` | 1220 | 正式依赖和动态枚举未命中 |
| `weather/cloud.webp` | 10708 | 正式依赖和动态枚举未命中；仅旧适配代码：native/xtab-weather.css:26；plugins/weather/assets/cloud.webp：字节相同的独立插件资源；不读取 public/media |
| `weather/cloudy_d.webp` | 2892 | 正式依赖和动态枚举未命中 |
| `weather/cloudy_n.webp` | 2476 | 正式依赖和动态枚举未命中 |
| `weather/foggy_d.webp` | 3444 | 正式依赖和动态枚举未命中 |
| `weather/foggy_n.webp` | 18078 | 正式依赖和动态枚举未命中 |
| `weather/rain_d.webp` | 9886 | 正式依赖和动态枚举未命中；仅旧适配代码：native/xtab-weather.css:34；plugins/weather/assets/rain_d.webp：字节相同的独立插件资源；不读取 public/media |
| `weather/snow_d.webp` | 7886 | 正式依赖和动态枚举未命中；仅旧适配代码：native/xtab-weather.css:35；plugins/weather/assets/snow_d.webp：字节相同的独立插件资源；不读取 public/media |
| `weather/snow_n.webp` | 6304 | 正式依赖和动态枚举未命中；仅旧适配代码：native/xtab-weather.css:36；plugins/weather/assets/snow_n.webp：字节相同的独立插件资源；不读取 public/media |
| `weather/sunny_d.webp` | 8314 | 正式依赖和动态枚举未命中 |
| `weather/sunny_n.webp` | 8356 | 正式依赖和动态枚举未命中 |
| `weather/thunder_d.webp` | 8026 | 正式依赖和动态枚举未命中；仅旧适配代码：native/xtab-weather.css:37；plugins/weather/assets/thunder_d.webp：字节相同的独立插件资源；不读取 public/media |
| `weather/thunder_n.webp` | 6588 | 正式依赖和动态枚举未命中；仅旧适配代码：native/xtab-weather.css:38；plugins/weather/assets/thunder_n.webp：字节相同的独立插件资源；不读取 public/media |
| `weather/yin_d.webp` | 3436 | 正式依赖和动态枚举未命中 |
| `weather/yin_n.webp` | 3436 | 正式依赖和动态枚举未命中 |

## 品牌已移除

旧图标路径回落到自有扩展图标；赞助/公众号/支付图片回落到本地占位。仅覆盖本地路径，不改写外部 URL。

| 文件 | 字节 | 依据 / 历史用途 |
| --- | ---: | --- |
| `assets/pay-bg-D11GbeJ3.png` | 4337 | 原品牌/支付素材；从发布目录移除，原件外部备份 |
| `assets/paysuccess-bg-BVjqE5HZ.jpg` | 31008 | 原品牌/支付素材；从发布目录移除，原件外部备份 |
| `catalog/010.svg` | 1928 | 原品牌/支付素材；从发布目录移除，原件外部备份 |
| `favicon.ico` | 9662 | 原品牌/支付素材；从发布目录移除，原件外部备份 |
| `icon/icon_128.png` | 8197 | 原品牌/支付素材；从发布目录移除，原件外部备份 |
| `icon/icon_192.png` | 13207 | 原品牌/支付素材；从发布目录移除，原件外部备份 |
| `icon/icon_32.png` | 2198 | 原品牌/支付素材；从发布目录移除，原件外部备份 |
| `icon/icon_48.png` | 3250 | 原品牌/支付素材；从发布目录移除，原件外部备份 |
| `icon/icon_64.png` | 3921 | 原品牌/支付素材；从发布目录移除，原件外部备份 |
| `icon/logo.svg` | 3339 | 原品牌/支付素材；从发布目录移除，原件外部备份 |
| `icon/logo2.svg` | 1101 | 原品牌/支付素材；从发布目录移除，原件外部备份 |
| `img/wechat-gzh.webp` | 6506 | 原品牌/支付素材；从发布目录移除，原件外部备份 |
| `sponsor/ali-pay.webp` | 11816 | 原品牌/支付素材；从发布目录移除，原件外部备份 |
| `sponsor/sponsor-bg.webp` | 3996 | 原品牌/支付素材；从发布目录移除，原件外部备份 |
| `sponsor/wechat-pay.webp` | 8882 | 原品牌/支付素材；从发布目录移除，原件外部备份 |
