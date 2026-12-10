# 扩展更新检查

扩展与网页版共用同一套检查：打开「设置 → 关于」时请求官网地址，比较版本号；发现新版本时在关于页显示入口，侧栏 New 徽标只在确有新版时出现。

## 地址与请求

- 检查地址：`https://www.ycwlsoft.com/api/xtab/latest-version`，返回 `version` 与两个下载地址；接口允许跨域只读，服务端缓存 10 分钟。
- 请求时机：打开关于页时检查一次；成功结果在页面内缓存 6 小时，失败不缓存，下次打开关于页会重试。
- 超时 5 秒；接口不可达时显示「暂时无法检查更新」，不误报可更新。
- 只接受三段式版本号，按数值比较（`1.1.9` 小于 `1.1.16`）；只读取版本，不下载或执行远端代码。

## 下载落点

- 关于页「前往官网更新」与「官网」都指向 `https://www.ycwlsoft.com/products/xtab`。
- 官网安装包直链：`https://www.ycwlsoft.com/downloads/xtab/xtab-<版本>-chromium-mv3.zip` 与 `...-firefox-mv3.zip`，由官网 `/downloads/xtab/` 路由从只读挂载目录提供；文件尚未同步时 302 到同名 `latest-build` 资产。
- 安装包由 `deploy` 仓库的 `xtab-web.yml` 在网页发布后同步到服务器 `/datas/downloads/xtab/`，不删除旧版本。

## 发布顺序

1. 部署官网（更新接口 CORS、下载路由、`/datas/downloads/xtab` 挂载）。
2. 推送 `deploy` 仓库的 `xtab-web.yml` 改动，触发网页流水线，安装包才会同步到官网目录。
3. 发布扩展；旧版本用户下次打开关于页即可看到新版本提示。
