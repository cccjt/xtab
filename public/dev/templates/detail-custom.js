// ==UserScript==
// @name 无标题详情模板
// @description 自绘详情布局，隐藏宿主标题栏并提供关闭入口
// @version 1.0.0
// ==/UserScript==
/* global root, GM_info, GM_addStyle, GM_openDetail, GM_closeDetail */

GM_addStyle('#root{height:100%;box-sizing:border-box;padding:20px;overflow:auto;background:#162030;color:#fff;font:14px system-ui}button{font:inherit;padding:10px 16px}');
// 每个视图独立渲染；需要共享的用户设置通过 GM_storage / GM_cloudStorage 保存。
root.innerHTML = GM_info.view === 'card'
  ? '<button type="button">打开详情</button><p role="alert"></p>'
  : '<button type="button" aria-label="关闭详情">返回卡片</button><h2>自定义详情</h2><p>此处替换为组件内容。</p><p role="alert"></p>';
root.querySelector('button').onclick = () => {
  const task = GM_info.view === 'card'
    ? GM_openDetail({ header: false, width: '90%', height: '88%', resizable: true, radius: 20 })
    : GM_closeDetail();
  task.catch(error => { root.querySelector('[role="alert"]').textContent = error.message; });
};
