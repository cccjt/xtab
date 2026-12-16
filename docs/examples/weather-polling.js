// ==UserScript==
// @name 定时天气示例
// @description 本地缓存天气，到期刷新，失败时保留上次数据
// @version 1.0.0
// ==/UserScript==
/* global GM_addStyle, GM_poll, GM_fetch, GM_onDispose, root */

// 填写对应杭州、摄氏温度的真实接口地址；切换城市或单位时同时修改缓存 key。
// 此例约定返回 { "temp": 26, "condition": "多云" }，接入时按实际接口调整校验与转换。
const WEATHER_URL = '';

// 根容器跟随用户设置，内容自然换行，空间不足时在卡片内部滚动。
GM_addStyle(`
  #root { width:100%; height:100%; min-width:0; min-height:0; box-sizing:border-box;
    overflow:auto; background:#edf5ff; color:#183153; container:poll-weather / size; }
  .weather { width:100%; min-height:100%; box-sizing:border-box; padding:.6em;
    display:flex; flex-direction:column; gap:.5em; justify-content:safe center;
    font-size:clamp(12px, min(4cqw, 6cqh), 16px); overflow-wrap:anywhere; }
  .weather > * { min-width:0; max-width:100%; }
  .temperature { font-size:clamp(24px, min(12cqw, 18cqh), 44px); }
  .actions { display:flex; flex-wrap:wrap; gap:.5em; }
  button { font:inherit; cursor:pointer; }
  button:focus-visible { outline:2px solid #245b9e; outline-offset:2px; }
  [role="alert"] { color:#a52727; }
`);

root.innerHTML = `
  <section class="weather">
    <strong>杭州天气</strong>
    <span class="temperature" data-weather>等待配置接口</span>
    <small data-updated></small>
    <small data-status role="status"></small>
    <div class="actions">
      <button type="button" data-refresh disabled>刷新</button>
      <button type="button" data-force disabled>强制刷新</button>
    </div>
  </section>
`;
const weatherNode = root.querySelector('[data-weather]');
const updatedNode = root.querySelector('[data-updated]');
const statusNode = root.querySelector('[data-status]');
const buttons = [...root.querySelectorAll('button')];

function showError(error) {
  statusNode.setAttribute('role', 'alert');
  statusNode.textContent = '更新失败，稍后重试：' + (error instanceof Error ? error.message : '请检查接口');
}

if (!WEATHER_URL) {
  statusNode.textContent = '请先配置真实天气接口；当前不会发出请求。';
} else {
  weatherNode.textContent = '正在读取天气…';
  statusNode.textContent = '优先读取本地缓存';

  // 向框架调度器注册一次；框架按系统时间恢复持久化的 nextRunAt。
  // 重开浏览器不从头倒计时，渲染和详情切换不注册新任务，无需自建计时器。
  const task = GM_poll({
    key: 'weather:hangzhou:celsius:v1',
    interval: 2 * 60 * 60 * 1000,
    retryInterval: 10 * 60 * 1000,
    async load({ signal }) {
      const response = await GM_fetch(WEATHER_URL, { signal, timeout:30000 });
      if (!response.ok) throw Error('HTTP ' + response.status);
      const data = await response.json();
      if (!data || !Number.isFinite(data.temp) || typeof data.condition !== 'string') {
        throw Error('响应需要有限数字 temp 和字符串 condition');
      }
      return { temp:data.temp, condition:data.condition };
    },
    onData(data, info) {
      weatherNode.textContent = data.temp + '°C · ' + data.condition;
      updatedNode.textContent = '更新于 ' + new Date(info.updatedAt).toLocaleString();
      statusNode.setAttribute('role', 'status');
      statusNode.textContent = info.stale ? '使用过期缓存，等待更新'
        : info.fromCache ? '使用本地缓存，到期自动更新' : '天气已更新';
    },
    onError: showError,
  });

  // 普通刷新遵守缓存有效期；只有明确点击强制刷新才跳过有效期。
  async function refresh(force) {
    buttons.forEach(button => { button.disabled = true; });
    try {
      await task.refresh({ force });
    } catch {
      // 失败已经通过 onError 显示，此处接住手动刷新 Promise 的拒绝。
    } finally {
      buttons.forEach(button => { button.disabled = false; });
    }
  }
  root.querySelector('[data-refresh]').addEventListener('click', () => { void refresh(false); });
  root.querySelector('[data-force]').addEventListener('click', () => { void refresh(true); });
  buttons.forEach(button => { button.disabled = false; });
  // 停止后保留缓存和 nextRunAt；主动拆除界面时也可直接调用 task.stop()。
  GM_onDispose(() => task.stop());
}
