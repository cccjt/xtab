// ==UserScript==
// @name 纯 JavaScript 天气
// @description 使用原生 DOM 显示天气卡片与详情，并保存选择的城市
// @version 1.0.0
// ==/UserScript==

GM_addStyle(`
  #root { height:100%; overflow:auto; background:#edf5ff; color:#183153;
    container:plain-weather / size; }
  #root [hidden] { display:none!important; }
  #root button { font:inherit; cursor:pointer; }
  #root button:focus-visible { outline:2px solid #245b9e; outline-offset:-3px; }
  #root .card { display:flex; flex-direction:column; align-items:center;
    justify-content:safe center; width:100%; height:100%; overflow:auto;
    box-sizing:border-box; gap:4px; padding:8px; border:0; color:inherit;
    background:transparent; font-size:clamp(11px, 3.5cqw, 14px); }
  #root .card > * { max-width:100%; min-width:0; flex-shrink:0; }
  #root .city { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  #root .temperature { font-size:clamp(24px, 14cqw, 48px); line-height:1.1; }
  #root .extra, #root .forecast { display:none; }
  #root .detail { padding:20px; }
  #root .cities { display:flex; flex-wrap:wrap; gap:8px; }
  #root [role="alert"] { color:#a52727; }
  @container plain-weather (min-width:220px) and (max-height:190px) {
    #root .card { display:grid; grid-template-columns:1fr 1fr; align-content:safe center; }
    #root .card .temperature { grid-column:1; grid-row:1 / span 2; }
    #root .card .hint { grid-column:1 / -1; }
  }
  @container plain-weather (min-width:120px) and (min-height:191px) {
    #root .extra { display:block; }
  }
  @container plain-weather (min-width:220px) and (min-height:220px) {
    #root .forecast { display:block; }
  }
`);

// 静态 HTML 只创建一次；数据通过 textContent 更新，不拼接外部内容。
root.innerHTML = `
  <button type="button" class="card" data-card aria-label="查看天气详情">
    <span class="city" data-city></span>
    <strong class="temperature" data-temperature></strong>
    <span data-condition></span>
    <span class="extra" data-metrics></span>
    <span class="forecast" data-range></span>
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
    await GM_storage.setItem('weather.city', nextCity);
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
// 若脚本主动卸载此界面，应先调用 stopViewListener() 取消监听。

async function initialize() {
  render();
  try {
    const saved = await GM_storage.getItem('weather.city');
    if (typeof saved === 'string' && Object.hasOwn(samples, saved)) city = saved;
  } catch (reason) {
    error = '读取城市失败：' + (reason instanceof Error ? reason.message : '请重试');
  } finally {
    busy = false; render();
  }
}
void initialize();
