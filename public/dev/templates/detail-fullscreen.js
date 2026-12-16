// ==UserScript==
// @name 全屏应用模板
// @description 打开即铺满标签页，可还原窗口并返回卡片
// @version 1.0.0
// ==/UserScript==
/* global root, GM_info, GM_addStyle, GM_openDetail, GM_closeDetail, GM_setDetailOptions */

GM_addStyle('#root{height:100%;box-sizing:border-box;padding:20px;overflow:auto;background:#10151d;color:#fff;font:14px system-ui}button{font:inherit;padding:10px 16px;margin:4px}');
// fullscreen 是页面内最大化，不触发浏览器 F11；宽高用于还原后的窗口。
if (GM_info.view === 'card') {
  root.innerHTML = '<button type="button">打开全屏应用</button><p role="alert"></p>';
  root.querySelector('button').onclick = () => {
    GM_openDetail({ fullscreen: true, header: false, width: '90%', height: '88%', resizable: true })
      .catch(showError);
  };
} else {
  root.innerHTML = '<nav><button data-action="close" type="button">返回卡片</button><button data-action="window" type="button">还原窗口</button><button data-action="full" type="button">铺满页面</button></nav><h2>应用内容</h2><p role="alert"></p>';
  root.querySelector('[data-action="close"]').onclick = () => GM_closeDetail().catch(showError);
  root.querySelector('[data-action="window"]').onclick = () => GM_setDetailOptions({ fullscreen: false }).catch(showError);
  root.querySelector('[data-action="full"]').onclick = () => GM_setDetailOptions({ fullscreen: true }).catch(showError);
}
// 请求失败显示在组件内，避免未处理 Promise。
function showError(error) { root.querySelector('[role="alert"]').textContent = error.message; }
