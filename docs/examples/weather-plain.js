// ==UserScript==
// @name 纯 JavaScript 天气
// @description 使用原生 DOM 显示天气卡片与详情，并保存选择的城市
// @version 1.0.0
// ==/UserScript==
/* global GM_addStyle, GM_info, GM_openDetail, GM_closeDetail, GM_cloudStorage, GM_onViewChange, GM_onDispose, root */

// 随宿主容器流式排版，字号同时参考宽高，不设置卡片像素尺寸或布局断点。
GM_addStyle(`
  #root { width:100%; height:100%; min-width:0; min-height:0; box-sizing:border-box;
    overflow:auto; background:#edf5ff; color:#183153;
    container:plain-weather / size; }
  #root [hidden] { display:none!important; }
  #root button { font:inherit; cursor:pointer; }
  #root button:focus-visible { outline:2px solid #245b9e; outline-offset:-3px; }
  #root .card { display:flex; flex-direction:column; align-items:center;
    justify-content:safe center; width:100%; height:100%; overflow:auto;
    box-sizing:border-box; gap:.4em; padding:.6em; border:0; color:inherit;
    background:transparent; font-size:clamp(12px, min(4cqw, 6cqh), 16px); line-height:1.3; }
  #root .card > * { max-width:100%; min-width:0; flex-shrink:0; }
  #root .summary { width:100%; display:flex; flex-wrap:wrap; align-items:center;
    justify-content:center; gap:.5em; }
  #root .location { flex:1 1 7em; min-width:0; max-width:100%;
    display:flex; flex-direction:column; gap:.3em; overflow-wrap:anywhere; }
  #root .city { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  #root .temperature { max-width:100%; overflow-wrap:anywhere;
    font-size:clamp(24px, min(14cqw, 22cqh), 48px); line-height:1.1; }
  #root .hint { overflow-wrap:anywhere; }
  #root .detail { padding:20px; }
  #root .cities { display:flex; flex-wrap:wrap; gap:8px; }
  #root [role="alert"] { color:#a52727; }
`);

// 静态 HTML 只创建一次；数据通过 textContent 更新，不拼接外部内容。
root.innerHTML = `
  <button type="button" class="card" data-card aria-label="查看天气详情">
    <span class="summary">
      <strong class="temperature" data-temperature></strong>
      <span class="location">
        <span class="city" data-city></span>
        <span data-condition></span>
      </span>
    </span>
    <small class="hint">演示数据 · 点击查看详情</small>
    <small class="hint" data-status role="status"></small>
  </button>
  <article class="detail" data-detail hidden>
    <h2><span data-city></span>天气</h2>
    <p>演示数据，不代表实时天气。</p>
    <div class="cities" aria-label="切换城市">
      <button type="button" data-select="杭州" disabled>杭州</button>
      <button type="button" data-select="北京" disabled>北京</button>
    </div>
    <p><strong class="temperature" data-temperature></strong> · <span data-condition></span></p>
    <p data-metrics></p>
    <p data-range></p>
    <p data-status role="status"></p>
    <button type="button" data-close>返回卡片</button>
  </article>
`;

// 示例数据无需联网，真实业务可通过 GM_fetch 获取并校验数据。
const samples = {
  杭州: { temp:26, condition:'多云', humidity:65, wind:'东风 2 级', low:22, high:28 },
  北京: { temp:21, condition:'晴', humidity:38, wind:'北风 3 级', low:14, high:23 },
};
let city = '杭州', view = GM_info.view, busy = true, error = '';
const card = root.querySelector('[data-card]');
const detail = root.querySelector('[data-detail]');
const cityButtons = [...root.querySelectorAll('[data-select]')];

// 卡片与详情共享数据，更新时保留 DOM 节点和已绑定的事件。
function render() {
  const weather = samples[city];
  const values = {
    city, temperature:weather.temp + '°C', condition:weather.condition,
    metrics:'湿度 ' + weather.humidity + '% · ' + weather.wind,
    range:'今天 ' + weather.low + '～' + weather.high + '°C',
    status:error || (busy ? '正在处理城市设置…' : ''),
  };
  for (const [key, value] of Object.entries(values)) {
    root.querySelectorAll('[data-' + key + ']').forEach(node => { node.textContent = value; });
  }
  card.hidden = view !== 'card';
  detail.hidden = view !== 'detail';
  root.querySelectorAll('[data-status]').forEach(node => {
    node.hidden = !values.status;
    node.setAttribute('role', error ? 'alert' : 'status');
  });
  cityButtons.forEach(button => {
    button.disabled = busy;
    button.setAttribute('aria-pressed', String(button.dataset.select === city));
  });
  root.querySelector('.city').title = city;
}

async function changeView(target) {
  try {
    if (target === 'detail') await GM_openDetail();
    else await GM_closeDetail();
  } catch (reason) {
    error = reason instanceof Error ? reason.message : '视图切换失败';
    render();
  }
}

async function changeCity(nextCity) {
  if (busy || !Object.hasOwn(samples, nextCity)) return;
  busy = true; error = ''; render();
  try {
    // 登录时实时同步云端，未登录时使用同名本地存储方法。
    await GM_cloudStorage.setItem('weather.city', nextCity);
    city = nextCity;
  } catch (reason) {
    error = reason instanceof Error ? reason.message : '城市保存失败';
  } finally {
    busy = false; render();
  }
}

card.addEventListener('click', () => { void changeView('detail'); });
root.querySelector('[data-close]').addEventListener('click', () => { void changeView('card'); });
cityButtons.forEach(button => {
  button.addEventListener('click', () => { void changeCity(button.dataset.select); });
});

// 宿主关闭按钮、遮罩和 Esc 也会通知视图变化。
const stopViewListener = GM_onViewChange(nextView => { view = nextView; render(); });
// 宿主停止实例时取消监听；主动拆除界面时也可直接调用 stopViewListener()。
GM_onDispose(stopViewListener);

async function initialize() {
  render();
  try {
    const saved = await GM_cloudStorage.getItem('weather.city');
    if (typeof saved === 'string' && Object.hasOwn(samples, saved)) city = saved;
  } catch (reason) {
    error = '读取城市失败：' + (reason instanceof Error ? reason.message : '请重试');
  } finally {
    busy = false; render();
  }
}
void initialize();
