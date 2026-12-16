// ==UserScript==
// @name 普通详情模板
// @description 卡片打开带宿主标题栏的详情窗口
// @version 1.0.0
// ==/UserScript==
/* global root, GM_info, GM_addStyle, GM_openDetail */

GM_addStyle('#root{height:100%;box-sizing:border-box;padding:16px;overflow:auto;font:14px system-ui}button{font:inherit;padding:10px 16px}');
// 卡片和详情分别执行脚本，直接根据初始视图渲染，不共享内存变量。
if (GM_info.view === 'card') {
  root.innerHTML = '<button type="button">打开详情</button><p role="alert"></p>';
  root.querySelector('button').onclick = () => {
    GM_openDetail({ width: '80%', height: '80%', resizable: true, header: true, fullscreen: false })
      .catch(error => { root.querySelector('[role="alert"]').textContent = error.message; });
  };
} else {
  root.innerHTML = '<h2>详情内容</h2><p>这里放表单、列表或组件设置。标题栏提供关闭和全屏按钮。</p>';
}
