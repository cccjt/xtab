// ==UserScript==
// @name 百度热搜采集示例
// @description 用 GM_renderPage 在隐藏框架中采集百度热搜，不打开标签页或弹窗
// @category 资讯
// @size 2x4
// @version 1.0.0
// @author 作者
// ==/UserScript==
/* global GM_addStyle, GM_renderPage, GM_poll, GM_onDispose, root */

// 入门示例：目标页由 JS 渲染，直接 GM_fetch HTML 拿不到数据，改用 GM_renderPage。
// 换站点时只需要修改 TARGET_URL、EXTRACT 与展示逻辑，采集机制保持不变。
const TARGET_URL = 'https://top.baidu.com/board?tab=realtime&sa=pc_index_homepage_all&source=hotsearch_card_searcha';
const EXTRACT = {
  items: {
    selector: '[data-rank-list] > div',
    limit: 20,
    fields: {
      title: { selector: '[data-rank-title-text]' },
      url: { selector: '[data-rank-body]', mode: 'attr', attr: 'href' },
      desc: { selector: '[data-rank-desc]' },
      hot: { selector: '[data-rank-count] > div:first-child' },
    },
  },
};

GM_addStyle(`
  #root { width:100%; height:100%; box-sizing:border-box; overflow:auto; padding:.75em;
    font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;
    display:flex; flex-direction:column; gap:.5em; container-type:size; }
  .head { display:flex; align-items:center; justify-content:space-between; gap:.5em; }
  .head strong { font-size:clamp(13px,3.2cqw,16px); }
  button { font:inherit; font-size:12px; padding:.25em .7em; cursor:pointer; }
  button:disabled { opacity:.5; cursor:default; }
  .status { font-size:12px; opacity:.75; }
  .status.error { color:#c81e24; opacity:1; }
  ol { margin:0; padding-left:1.4em; display:flex; flex-direction:column; gap:.35em; }
  li { font-size:clamp(12px,2.8cqw,14px); line-height:1.4; }
  li a { color:inherit; text-decoration:none; }
  li a:hover { text-decoration:underline; }
  .hot { margin-left:.4em; font-size:11px; opacity:.65; }
`);

root.innerHTML = `
  <div class="head">
    <strong>百度热搜</strong>
    <button type="button" data-refresh disabled>刷新</button>
  </div>
  <div class="status" role="status">正在获取热搜…</div>
  <ol data-list></ol>
`;
const listNode = root.querySelector('[data-list]');
const statusNode = root.querySelector('.status');
const refreshButton = root.querySelector('[data-refresh]');

/** 把提取结果渲染为列表；失败时不清空已有内容。 */
function render(items) {
  listNode.textContent = '';
  for (const item of items) {
    const li = document.createElement('li');
    const link = document.createElement('a');
    link.textContent = item.title;
    link.href = item.url || '#';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    // 链接点击交给浏览器默认行为即可；不要用 innerHTML 拼接外部标题。
    li.append(link);
    if (item.hot) {
      const hot = document.createElement('span');
      hot.className = 'hot';
      hot.textContent = item.hot;
      li.append(hot);
    }
    listNode.append(li);
  }
}

/** 采集并校验数据；失败抛出可读原因，由 GM_poll 保留上次缓存。 */
async function fetchHotList(signal) {
  const result = await GM_renderPage(TARGET_URL, {
    mode: 'hidden', // 无感方案：隐藏 iframe，不新建标签页/窗口，不抢焦点
    waitFor: '[data-rank-list] [data-rank-title-text]', // 等待 JS 渲染出的条目
    timeout: 20000,
    delay: 150,
    signal,
    extract: EXTRACT,
  });
  const raw = Array.isArray(result?.data?.items) ? result.data.items : [];
  const items = raw
    .filter((item) => item && typeof item.title === 'string' && item.title.trim())
    .map((item) => ({
      title: item.title.trim(),
      url: typeof item.url === 'string' ? item.url : '',
      desc: typeof item.desc === 'string' ? item.desc.trim() : '',
      hot: typeof item.hot === 'string' ? item.hot.trim() : '',
    }))
    .slice(0, 20);
  if (!items.length) throw Error('页面已加载但未匹配到条目，请检查选择器或稍后重试');
  return items;
}

const task = GM_poll({
  key: 'crawler:baidu-hot:hidden:v1',
  interval: 5 * 60 * 1000, // 采集频率保持克制，避免给目标站点造成压力
  retryInterval: 60 * 1000,
  async load({ signal }) {
    return fetchHotList(signal);
  },
  onData(items, info) {
    render(items);
    refreshButton.disabled = false;
    statusNode.classList.remove('error');
    const stamp = new Date(info.updatedAt).toLocaleTimeString();
    statusNode.textContent = (info.stale ? '旧缓存，等待更新' : info.fromCache ? '本地缓存' : '已更新') + ' · ' + stamp;
  },
  onError(error) {
    refreshButton.disabled = false;
    statusNode.classList.add('error');
    statusNode.textContent = '获取失败：' + String(error?.message || error) + (listNode.children.length ? '（显示上次数据）' : '');
  },
});

refreshButton.onclick = () => {
  refreshButton.disabled = true;
  task.refresh({ force: true }).catch((error) => {
    refreshButton.disabled = false;
    statusNode.classList.add('error');
    statusNode.textContent = '刷新失败：' + String(error?.message || error);
  });
};
GM_onDispose(() => task.stop());
