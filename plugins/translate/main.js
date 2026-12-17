// ==UserScript==
// @name 百度翻译
// @description 桌面直接输入翻译，支持免密钥词典与百度翻译开放平台接口
// @version 1.0.3
// @require vue3
// @category 效率
// @size 2x4
// ==/UserScript==
/* global Vue, root, GM_info, GM_addStyle, GM_onViewChange, GM_onDetailClose, GM_onBeforeDetailClose, GM_setDetailData, GM_openDetail, GM_closeDetail, GM_fetch, GM_cloudStorage, GM_storage, GM_openURL, GM_onDispose */

const { createApp, ref, computed, onMounted, onBeforeUnmount, nextTick } = Vue;

// 词典接口免密钥，支持中英单词与短语；官方接口需要 APPID 与密钥，支持整句与多语言。
const DICT_URL = 'https://fanyi.baidu.com/sug';
const API_URL = 'https://fanyi-api.baidu.com/api/trans/vip/translate';
// 官方接口常用语言代码；auto 只用于源语言。
const LANGUAGES = [
  { code: 'zh', label: '中文' },
  { code: 'en', label: '英语' },
  { code: 'jp', label: '日语' },
  { code: 'kor', label: '韩语' },
  { code: 'fra', label: '法语' },
  { code: 'de', label: '德语' },
  { code: 'spa', label: '西班牙语' },
  { code: 'ru', label: '俄语' },
  { code: 'pt', label: '葡萄牙语' },
  { code: 'it', label: '意大利语' },
  { code: 'th', label: '泰语' },
  { code: 'vie', label: '越南语' },
  { code: 'ara', label: '阿拉伯语' },
];
// 官方接口错误码 → 可读提示，未收录的错误码直接显示接口原文。
const API_ERRORS = {
  52001: '请求超时，请重试',
  52002: '百度服务异常，请稍后重试',
  52003: 'APPID 或密钥不正确',
  54000: '翻译参数为空',
  54001: '签名错误，请检查密钥',
  54003: '访问频率受限，请稍后重试',
  54004: '账户余额不足',
  54005: '长文本请求过于频繁，请稍后重试',
  58000: '客户端 IP 非法',
  58001: '该语言方向暂不支持',
  58002: '翻译服务当前已关闭',
  90107: '认证未通过或尚未生效',
};
// 单次翻译的字符上限；官方接口同时受 6000 字节限制。
const MAX_LENGTH = 2000;

/** 计算 MD5（32 位小写十六进制），百度翻译开放平台签名需要。 */
function md5(text) {
  // 先按 UTF-8 编码为字节，避免直接处理 Unicode 字符。
  const source = new TextEncoder().encode(String(text));
  const bitLength = source.length * 8;
  const size = ((source.length + 8) >> 6) * 64 + 64;
  const bytes = new Uint8Array(size);
  bytes.set(source);
  bytes[source.length] = 0x80;
  const view = new DataView(bytes.buffer);
  // MD5 以 64 位小端记录原始长度；本组件的文本远小于 2^32 位，高 32 位为 0。
  view.setUint32(size - 8, bitLength >>> 0, true);
  view.setUint32(size - 4, Math.floor(bitLength / 0x100000000), true);
  const shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const table = new Uint32Array(64);
  for (let i = 0; i < 64; i += 1) table[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const block = new Uint32Array(16);
  for (let offset = 0; offset < size; offset += 64) {
    for (let i = 0; i < 16; i += 1) block[i] = view.getUint32(offset + i * 4, true);
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i += 1) {
      let f;
      let g;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      const shift = shifts[(i >> 4) * 4 + (i % 4)];
      const sum = (a + f + table[i] + block[g]) >>> 0;
      const rotated = ((sum << shift) | (sum >>> (32 - shift))) >>> 0;
      const next = (b + rotated) >>> 0;
      a = d;
      d = c;
      c = b;
      b = next;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }
  // 输出按小端逐字节转十六进制。
  const output = new Uint8Array(16);
  const outView = new DataView(output.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  let hash = '';
  for (const byte of output) hash += byte.toString(16).padStart(2, '0');
  return hash;
}

/** 按语言代码取中文名称，未知代码原样返回。 */
function languageName(code) {
  if (!code) return '';
  if (code === 'auto') return '自动检测';
  const target = LANGUAGES.find(item => item.code === code);
  return target ? target.label : code;
}

/** 剪贴板不可用时的兜底复制：临时选中文本并按浏览器旧接口复制。 */
function legacyCopy(value) {
  const area = document.createElement('textarea');
  area.value = value;
  area.setAttribute('readonly', '');
  area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.append(area);
  area.select();
  let copied = false;
  try { copied = document.execCommand('copy'); } catch (error) { copied = false; }
  area.remove();
  return copied;
}

GM_addStyle(`
  #root{container-type:size;width:100%;height:100%;box-sizing:border-box;overflow:hidden}
  .translator{height:100%;box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;
    color:#1b2a4a;background:linear-gradient(160deg,#eef4ff 0%,#ffffff 46%,#edf2ff 100%);
    font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
    font-size:clamp(12px,min(4.2cqw,5.4cqh),18px);line-height:1.45}
  .translator *{box-sizing:border-box}
  .translator button,.translator input,.translator select,.translator textarea{font:inherit;color:inherit}
  .translator button{cursor:pointer}
  /** 主要操作按钮文字保持白色，避免被通用按钮的 color:inherit 覆盖。 */
  .translator .go,.translator .primary{color:#fff}
  .translator button:focus-visible,.translator select:focus-visible{outline:2px solid #4e6ef2;outline-offset:1px}
  .card{height:100%;display:flex;flex-direction:column;min-height:0;cursor:pointer}
  .top{display:flex;align-items:center;gap:.45em;padding:.6em .75em .35em}
  .mark{display:grid;place-items:center;width:1.35em;height:1.35em;border-radius:.42em;flex-shrink:0;
    background:linear-gradient(135deg,#5b7cff,#2b3ee0);color:#fff;font-size:.72em;font-weight:700;
    box-shadow:0 .12em .3em rgba(43,62,224,.35)}
  .name{font-weight:600;font-size:.92em;white-space:nowrap}
  .pair{margin-left:auto;flex-shrink:0;max-width:60%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
    border:0;padding:.24em .58em;border-radius:999px;background:rgba(78,110,242,.1);color:#3049c8;
    font-size:.72em;line-height:1.4}
  .pair:hover{background:rgba(78,110,242,.18)}
  .query{display:flex;gap:.4em;padding:.12em .75em 0}
  .query input{flex:1;min-width:0;border:1px solid rgba(78,110,242,.26);border-radius:.55em;
    background:rgba(255,255,255,.88);padding:.42em .6em;outline:none;transition:border-color .15s,box-shadow .15s}
  .query input::placeholder{color:#8b96ad}
  .query input:focus{border-color:#4e6ef2;box-shadow:0 0 0 3px rgba(78,110,242,.14)}
  .go{flex-shrink:0;border:0;border-radius:.55em;background:#4e6ef2;color:#fff;padding:.42em .66em;
    font-size:.85em;font-weight:600;transition:transform .15s,background .15s}
  .go:hover:not(:disabled){background:#3b5bed}
  .go:active:not(:disabled){transform:scale(.96)}
  .go:disabled{opacity:.45;cursor:default}
  .out{flex:1;min-height:0;margin:.5em .75em .45em;padding:.5em .6em;border-radius:.6em;
    background:rgba(78,110,242,.07);overflow:auto;white-space:pre-wrap;word-break:break-word;
    font-size:.9em;cursor:text}
  /* 沙箱默认禁止文本选择，译文区域需要显式放开并提升优先级。 */
  #root .translator .out,#root .translator .panel .result{-webkit-user-select:text!important;user-select:text!important}
  .out.tip{color:#7c88a0}
  .out.bad{background:rgba(200,45,45,.08);color:#a52424}
  .foot{display:flex;align-items:center;gap:.4em;padding:0 .75em .5em;font-size:.7em;color:#8591a8}
  .foot .dot{width:.45em;height:.45em;border-radius:50%;background:#4e6ef2;opacity:.65;flex-shrink:0}
  .foot .more{margin-left:auto;color:#4e6ef2}
  .detail{flex:1;min-height:0;display:flex;flex-direction:column;gap:.65em;padding:.9em 1em 1.1em;
    overflow:auto;font-size:clamp(13px,min(2.8cqw,3.5cqh),18px)}
  .field{display:flex;flex-direction:column;border:1px solid rgba(78,110,242,.24);border-radius:.7em;
    background:rgba(255,255,255,.9);transition:border-color .15s,box-shadow .15s}
  .field:focus-within{border-color:#4e6ef2;box-shadow:0 0 0 3px rgba(78,110,242,.13)}
  .field textarea{width:100%;min-height:5em;max-height:12em;resize:vertical;border:0;background:transparent;
    padding:.6em .7em 0;outline:none;line-height:1.5}
  .meta{display:flex;align-items:center;justify-content:space-between;padding:.1em .7em .38em;
    font-size:.72em;color:#8591a8}
  .link{border:0;background:none;color:#4e6ef2;padding:0;font-size:inherit}
  .bar{display:flex;flex-wrap:wrap;align-items:center;gap:.45em}
  .bar select{flex:1;min-width:5em;border:1px solid rgba(78,110,242,.24);border-radius:.5em;
    background:rgba(255,255,255,.92);padding:.38em .4em;font-size:.88em;outline:none}
  .swap{flex-shrink:0;width:2em;height:2em;border:1px solid rgba(78,110,242,.24);border-radius:.5em;
    background:rgba(255,255,255,.92);color:#3049c8;font-size:.9em;line-height:1}
  .primary{flex-shrink:0;border:0;border-radius:.55em;background:#4e6ef2;color:#fff;padding:.48em 1.05em;
    font-weight:600}
  .primary:hover:not(:disabled){background:#3b5bed}
  .primary:disabled{opacity:.45;cursor:default}
  .panel{min-height:5.5em;max-height:16em;overflow:auto;padding:.6em .7em;border-radius:.7em;
    background:rgba(78,110,242,.06);font-size:.94em}
  .panel.bad{background:rgba(200,45,45,.08);color:#a52424}
  .panel .result{margin:0;white-space:pre-wrap;word-break:break-word}
  .panel .related{display:flex;flex-direction:column;gap:.2em;margin:.5em 0 0;padding-top:.45em;
    border-top:1px dashed rgba(78,110,242,.25);font-size:.85em;color:#5d6b85}
  .panel .from{margin:.45em 0 0;font-size:.72em;color:#8591a8}
  .panel .msg{margin:0;color:#7c88a0}
  .actions{display:flex;flex-wrap:wrap;align-items:center;gap:.45em;font-size:.85em}
  .actions button{border:1px solid rgba(78,110,242,.26);border-radius:.5em;background:rgba(255,255,255,.88);
    padding:.35em .72em;color:#3049c8}
  .actions button:hover:not(:disabled){background:rgba(78,110,242,.1)}
  .actions button:disabled{opacity:.45;cursor:default}
  .mode{margin-left:auto;color:#8591a8;font-size:.9em}
  .notice{margin:0;color:#4e6ef2;font-size:.8em}
  .settings{border-top:1px solid rgba(78,110,242,.18);padding-top:.55em;font-size:.85em}
  .settings-header{display:flex;align-items:center;gap:.4em;color:#3049c8;font-weight:600;
    user-select:none;cursor:pointer;background:none;border:0;padding:0;text-align:left}
  .settings-header span{margin-left:auto;font-weight:400;color:#8591a8;font-size:.9em}
  .setting-body{display:flex;flex-direction:column;gap:.5em;margin-top:.55em}
  .setting-body label{display:flex;align-items:center;gap:.5em;color:#5d6b85}
  .setting-body input{flex:1;min-width:0;border:1px solid rgba(78,110,242,.24);border-radius:.45em;
    background:rgba(255,255,255,.9);padding:.35em .5em;outline:none}
  .setting-body input:focus{border-color:#4e6ef2;box-shadow:0 0 0 3px rgba(78,110,242,.13)}
  .setting-actions{display:flex;gap:.45em}
  .setting-actions button{border:1px solid rgba(78,110,242,.26);border-radius:.45em;
    background:rgba(255,255,255,.88);padding:.32em .78em;color:#3049c8}
  .note{margin:0;color:#8591a8;font-size:.8em;line-height:1.5}
  @container (max-width:250px){.name{display:none}}
  @container (max-height:132px){.foot{display:none}}
`);

const app = createApp({
  setup() {
    // GM_info.view 不是响应式变量，用 ref 接收宿主通知。
    const view = ref(GM_info.view);
    const text = ref('');
    const from = ref('auto');
    const to = ref('zh');
    const appid = ref('');
    const secret = ref('');
    const savedAppid = ref('');
    const savedSecret = ref('');
    const loading = ref(false);
    const result = ref('');
    const related = ref([]);
    const detailNote = ref('');
    const error = ref('');
    const hint = ref('');
    const copied = ref(false);
    const settingsOpen = ref(false);
    const notice = ref('');
    const textarea = ref(null);
    let controller = null;
    let alive = true;
    let pointer = null;

    // 已保存的 APPID 与密钥同时存在时才启用官方接口。
    const configured = computed(() => Boolean(savedAppid.value && savedSecret.value));
    const modeLabel = computed(() => (configured.value ? '官方接口' : '词典模式 · 仅中英'));
    const pairLabel = computed(() => (from.value === 'auto' ? '自动' : languageName(from.value)) + ' → ' + languageName(to.value));
    const cardText = computed(() => {
      if (loading.value) return '翻译中…';
      if (error.value) return error.value;
      if (result.value) return result.value;
      if (hint.value) return hint.value;
      return '输入文字后回车翻译';
    });
    const cardClass = computed(() => ({
      tip: !loading.value && !error.value && !result.value,
      bad: Boolean(error.value),
    }));

    const unwatchView = GM_onViewChange(next => {
      view.value = next;
      // 进入详情后聚焦输入框，便于直接继续输入。
      if (next === 'detail') nextTick(() => textarea.value?.focus());
    });
    // 卡片接收详情关闭时回传的数据；详情在关闭前把最新内容交给宿主回传。
    const unwatchDetailClose = view.value === 'card'
      ? GM_onDetailClose(data => {
          if (data && typeof data === 'object') applySnapshot(data);
        })
      : null;
    const unwatchBeforeClose = view.value === 'detail'
      ? GM_onBeforeDetailClose(async () => {
          try {
            await GM_setDetailData(snapshot());
          } catch {
            /* 回传失败不阻止关闭，卡片保留原内容。 */
          }
        })
      : null;

    /** 展示宿主调用失败的提示，不清空已显示的译文。 */
    function report(reason) {
      if (alive) error.value = reason?.message || String(reason);
    }

    /** 组装卡片与详情之间临时传递的普通 JSON 数据，不写入存储。 */
    function snapshot() {
      return {
        text: String(text.value || ''),
        result: String(result.value || ''),
        related: related.value.map(item => String(item)),
        detailNote: String(detailNote.value || ''),
        hint: String(hint.value || ''),
        from: from.value,
        to: to.value,
      };
    }

    /** 应用卡片或详情传入的数据，并校验语言代码。 */
    function applySnapshot(source) {
      if (!source || typeof source !== 'object') return;
      if (typeof source.text === 'string') text.value = source.text;
      if (typeof source.result === 'string') result.value = source.result;
      if (Array.isArray(source.related)) related.value = source.related.filter(item => typeof item === 'string').map(item => String(item));
      if (typeof source.detailNote === 'string') detailNote.value = source.detailNote;
      if (typeof source.hint === 'string') hint.value = source.hint;
      if (source.from === 'auto' || LANGUAGES.some(item => item.code === source.from)) from.value = source.from;
      if (LANGUAGES.some(item => item.code === source.to)) to.value = source.to;
    }

    /** 打开宿主详情并通过参数传递当前内容，不使用存储。 */
    function openDetail() {
      GM_openDetail({}, snapshot()).catch(report);
    }

    /** 关闭详情并把当前内容回传卡片。 */
    function closeDetail() {
      GM_closeDetail(snapshot()).catch(report);
    }

    /** 记录卡片按下位置，用于区分点击与滚动拖动。 */
    function rememberPointer(event) {
      pointer = { x: event.clientX, y: event.clientY };
    }

    /** 点击卡片空白区域打开详情，输入框与按钮保持自身交互。 */
    function handleCardClick(event) {
      if (pointer && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 8) return;
      if (event.target.closest('input,button,select,textarea,a')) return;
      openDetail();
    }

    /** 卡片输入框回车翻译，忽略中文输入法组词期间的回车。 */
    function handleCardKeydown(event) {
      if (event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      translate();
    }

    /** 读取词典接口，返回主释义与最多三条相关词条。 */
    async function requestDictionary(query, signal) {
      const response = await GM_fetch(DICT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ kw: query }),
        signal,
        timeout: 15000,
      });
      if (!response.ok) throw Error('词典接口 HTTP ' + response.status);
      const data = await response.json();
      if (data.errno !== 0) throw Error(data.errmsg || '词典接口返回异常');
      const list = Array.isArray(data.data)
        ? data.data.filter(item => item && typeof item.k === 'string' && typeof item.v === 'string')
        : [];
      if (!list.length) {
        return {
          text: '',
          items: [],
          label: '词典模式',
          hint: '词典未收录该内容；可在详情中配置官方接口，支持整句翻译。',
        };
      }
      return {
        text: list[0].v,
        items: list.slice(1, 4).map(item => item.k + '  ' + item.v),
        label: '词典 · ' + list[0].k,
      };
    }

    /** 读取百度翻译开放平台接口，签名格式为 MD5(appid + query + salt + 密钥)。 */
    async function requestOfficial(query, signal) {
      const salt = String(Date.now());
      const sign = md5(savedAppid.value + query + salt + savedSecret.value);
      const response = await GM_fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          q: query,
          from: from.value,
          to: to.value,
          appid: savedAppid.value,
          salt,
          sign,
        }),
        signal,
        timeout: 15000,
      });
      if (!response.ok) throw Error('翻译接口 HTTP ' + response.status);
      const data = await response.json();
      if (data.error_code) {
        const known = API_ERRORS[data.error_code];
        throw Error(known || ('翻译失败（' + data.error_code + '）：' + (data.error_msg || '未知错误')));
      }
      const list = Array.isArray(data.trans_result) ? data.trans_result : [];
      const translated = list.map(item => item?.dst).filter(Boolean).join('\n');
      if (!translated) throw Error('翻译接口没有返回译文');
      return {
        text: translated,
        items: [],
        label: '官方接口 · ' + languageName(data.from) + ' → ' + languageName(data.to),
      };
    }

    /** 翻译当前输入；配置官方接口时优先使用官方接口。 */
    async function translate() {
      const query = text.value.trim();
      if (!query || loading.value) return;
      if (query.length > MAX_LENGTH) {
        error.value = '文本不能超过 ' + MAX_LENGTH + ' 个字符';
        return;
      }
      if (configured.value && new TextEncoder().encode(query).length > 6000) {
        error.value = '官方接口单次上限为 6000 字节，请缩短文本';
        return;
      }
      // 新请求会取消上一次未完成的请求，避免旧结果覆盖新结果。
      controller?.abort();
      const current = new AbortController();
      controller = current;
      loading.value = true;
      error.value = '';
      hint.value = '';
      copied.value = false;
      try {
        const outcome = configured.value
          ? await requestOfficial(query, current.signal)
          : await requestDictionary(query, current.signal);
        if (!alive || controller !== current) return;
        result.value = outcome.text;
        related.value = outcome.items;
        detailNote.value = outcome.label;
        if (!outcome.text) hint.value = outcome.hint || '没有找到翻译结果';
      } catch (reason) {
        if (reason?.name === 'AbortError' || !alive || controller !== current) return;
        error.value = reason?.message || '翻译失败，请重试';
      } finally {
        if (alive && controller === current) loading.value = false;
      }
    }

    /** 清空输入、译文与提示。 */
    function clearText() {
      text.value = '';
      result.value = '';
      related.value = [];
      detailNote.value = '';
      error.value = '';
      hint.value = '';
      copied.value = false;
      notice.value = '';
    }

    /** 交换源语言与目标语言；源语言为自动检测时退化为常见方向。 */
    function swapLanguages() {
      const previousFrom = from.value;
      const previousTo = to.value;
      from.value = previousTo;
      to.value = previousFrom === 'auto' ? (previousTo === 'zh' ? 'en' : 'zh') : previousFrom;
      saveLanguages();
    }

    let preferencesReady = false, preferencesRevision = 0;
    let preferencesWriting = 0, preferencesReload = false;
    let unwatchPreferences;
    // 合并写入期间的配置通知，避免第一键的回读覆盖尚未保存的第二键。
    function finishPreferenceWrite() {
      if (--preferencesWriting === 0 && preferencesReload) { preferencesReload = false; void readPreferences(); }
    }
    /** 语言偏好仅通过宿主配置入口保存。 */
    async function saveLanguages() {
      if (!preferencesReady || !alive) return;
      const nextFrom = from.value, nextTo = to.value;
      ++preferencesRevision; ++preferencesWriting;
      try {
        await GM_cloudStorage.setItem('from', nextFrom);
        await GM_cloudStorage.setItem('to', nextTo);
      } catch (reason) {
        notice.value = '语言偏好保存失败：' + (reason?.message || '未知错误');
      } finally { finishPreferenceWrite(); }
    }

    /** 保存官方接口的 APPID 与密钥，两个都确认写入后才切换模式。 */
    async function saveApiSettings() {
      if (!preferencesReady || !alive) return;
      const nextAppid = appid.value.trim();
      const nextSecret = secret.value.trim();
      if (!nextAppid || !nextSecret) {
        notice.value = 'APPID 与密钥都需要填写';
        return;
      }
      notice.value = '保存中…';
      ++preferencesRevision; ++preferencesWriting;
      try {
        await GM_cloudStorage.setItem('appid', nextAppid);
        await GM_cloudStorage.setItem('secret', nextSecret);
        if (!alive) return;
        savedAppid.value = nextAppid;
        savedSecret.value = nextSecret;
        notice.value = '已保存，之后优先使用官方接口';
      } catch (reason) {
        notice.value = '保存失败：' + (reason?.message || '未知错误');
      } finally { finishPreferenceWrite(); }
    }

    /** 清除官方接口配置，恢复免密钥词典模式。 */
    async function clearApiSettings() {
      if (!preferencesReady || !alive) return;
      ++preferencesRevision; ++preferencesWriting;
      try {
        await GM_cloudStorage.removeItem('appid');
        await GM_cloudStorage.removeItem('secret');
        if (!alive) return;
        savedAppid.value = '';
        savedSecret.value = '';
        appid.value = '';
        secret.value = '';
        notice.value = '已清除，恢复词典模式';
      } catch (reason) {
        notice.value = '清除失败：' + (reason?.message || '未知错误');
      } finally { finishPreferenceWrite(); }
    }

    /** 复制译文；沙箱禁止剪贴板时退回选中译文，方便用户按 Ctrl+C。 */
    async function copyResult() {
      if (!result.value) return;
      try {
        await navigator.clipboard.writeText(result.value);
        copied.value = true;
        notice.value = '';
      } catch (reason) {
        copied.value = legacyCopy(result.value);
        if (copied.value) {
          notice.value = '';
          return;
        }
        // 复制被浏览器拒绝时选中译文，至少让快捷键复制可用。
        const node = document.querySelector('.panel .result');
        if (node) {
          const range = document.createRange();
          range.selectNodeContents(node);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        }
        notice.value = '复制失败，已选中译文，请按 Ctrl+C';
      }
    }

    /** 在真实点击事件中打开百度翻译网页版并带上当前文本。 */
    function openInBaidu() {
      const query = text.value.trim();
      if (!query) return;
      const source = from.value === 'auto' ? 'auto' : from.value;
      GM_openURL('https://fanyi.baidu.com/#' + source + '/' + to.value + '/' + encodeURIComponent(query));
    }

    /** 详情输入框支持 Ctrl/Cmd + Enter 快速翻译。 */
    function handleTextareaKeydown(event) {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        translate();
      }
    }

    // 只接受最新配置读取，失败时保留界面并阻止默认值写回。
    async function readPreferences() {
      const revision = ++preferencesRevision;
      try {
        const [savedFrom, savedTo, savedAppidValue, savedSecretValue] = await Promise.all([
          GM_cloudStorage.getItem('from'),
          GM_cloudStorage.getItem('to'),
          GM_cloudStorage.getItem('appid'),
          GM_cloudStorage.getItem('secret'),
        ]);
        if (!alive || revision !== preferencesRevision) return;
        from.value = savedFrom === 'auto' || LANGUAGES.some(item => item.code === savedFrom) ? savedFrom : 'auto';
        to.value = LANGUAGES.some(item => item.code === savedTo) ? savedTo : 'zh';
        const nextAppid = typeof savedAppidValue === 'string' ? savedAppidValue : '', nextSecret = typeof savedSecretValue === 'string' ? savedSecretValue : '';
        if (appid.value === savedAppid.value) appid.value = nextAppid;
        if (secret.value === savedSecret.value) secret.value = nextSecret;
        savedAppid.value = nextAppid; savedSecret.value = nextSecret;
        preferencesReady = true;
      } catch (reason) {
        if (!alive || revision !== preferencesRevision) return;
        preferencesReady = false;
        notice.value = '读取偏好失败：' + (reason?.message || '未知错误');
      }
    }
    onMounted(async () => {
      unwatchPreferences = GM_cloudStorage.onChange(event => {
        if (event.key != null && !['from','to','appid','secret'].includes(event.key)) return;
        if (preferencesWriting) preferencesReload = true;
        else void readPreferences();
      });
      await readPreferences();
      if (!alive) return;
      // 清理旧版曾持久化的译文与临时交接键；当前版本翻译内容只在内存与详情参数中传递。
      GM_storage.removeItem('lastResult').catch(() => {});
      GM_storage.removeItem('detailHandoff').catch(() => {});
      // 详情按打开参数读取卡片传入的内容，刷新后不保留译文。
      if (view.value === 'detail') applySnapshot(GM_info.detailData);
    });

    // 组件销毁时停止请求并解除视图监听；关闭详情不会触发这里。
    onBeforeUnmount(() => {
      alive = false;
      unwatchPreferences?.();
      controller?.abort();
      unwatchView();
      unwatchDetailClose?.();
      unwatchBeforeClose?.();
    });

    return {
      view, text, from, to, appid, secret, loading, result, related, detailNote, error, hint,
      copied, settingsOpen, notice, textarea, configured, modeLabel, pairLabel, cardText, cardClass,
      languages: LANGUAGES, maxLength: MAX_LENGTH,
      openDetail, closeDetail, rememberPointer, handleCardClick, handleCardKeydown, translate, clearText, swapLanguages,
      saveLanguages, saveApiSettings, clearApiSettings, copyResult, openInBaidu, handleTextareaKeydown,
    };
  },
  template: `
    <main class="translator">
      <!-- 桌面卡片：可直接输入翻译，点击非交互区域打开详情。 -->
      <div v-if="view === 'card'" class="card" @click="handleCardClick" @pointerdown="rememberPointer">
        <header class="top">
          <span class="mark">译</span>
          <span class="name">百度翻译</span>
          <button class="pair" type="button" title="打开详情与设置" @click.stop="openDetail">{{ pairLabel }}</button>
        </header>
        <div class="query">
          <input v-model="text" type="text" :maxlength="maxLength" placeholder="输入要翻译的内容" @click.stop @keydown.enter="handleCardKeydown">
          <button class="go" type="button" :disabled="loading || !text.trim()" @click.stop="translate">{{ loading ? '…' : '翻译' }}</button>
        </div>
        <div class="out" :class="cardClass" @click.stop>{{ cardText }}</div>
        <footer class="foot">
          <span class="dot"></span>
          <span>{{ modeLabel }}</span>
          <span class="more">详情 ›</span>
        </footer>
      </div>
      <!-- 详情弹窗：完整输入、语言选择、译文操作与官方接口设置。 -->
      <section v-else class="detail">
        <div class="field">
          <textarea ref="textarea" v-model="text" :maxlength="maxLength"
            placeholder="输入或粘贴要翻译的文字，Ctrl + Enter 翻译" @keydown="handleTextareaKeydown"></textarea>
          <div class="meta">
            <span>{{ text.length }}/{{ maxLength }}</span>
            <button class="link" type="button" @click="clearText">清空</button>
          </div>
        </div>
        <div class="bar">
          <select v-model="from" aria-label="源语言" @change="saveLanguages">
            <option value="auto">自动检测</option>
            <option v-for="item in languages" :key="item.code" :value="item.code">{{ item.label }}</option>
          </select>
          <button class="swap" type="button" title="交换语言" @click="swapLanguages">⇄</button>
          <select v-model="to" aria-label="目标语言" @change="saveLanguages">
            <option v-for="item in languages" :key="item.code" :value="item.code">{{ item.label }}</option>
          </select>
          <button class="primary" type="button" :disabled="loading || !text.trim()" @click="translate">
            {{ loading ? '翻译中…' : '翻译' }}
          </button>
        </div>
        <div class="panel" :class="{ bad: Boolean(error) }">
          <p v-if="error" class="msg">{{ error }}</p>
          <template v-else-if="result">
            <p class="result">{{ result }}</p>
            <p v-if="related.length" class="related">
              <span v-for="(item, index) in related" :key="index">{{ item }}</span>
            </p>
            <p class="from">{{ detailNote }}</p>
          </template>
          <p v-else-if="hint" class="msg">{{ hint }}</p>
          <p v-else class="msg">{{ loading ? '正在翻译…' : '译文会显示在这里' }}</p>
        </div>
        <div class="actions">
          <button type="button" :disabled="!result" @click="copyResult">{{ copied ? '已复制' : '复制译文' }}</button>
          <button type="button" :disabled="!text.trim()" @click="openInBaidu">在百度翻译中打开</button>
          <button type="button" @click="closeDetail">关闭</button>
          <span class="mode">{{ modeLabel }}</span>
        </div>
        <p v-if="notice" class="notice">{{ notice }}</p>
        <section class="settings">
          <button class="settings-header" type="button" @click="settingsOpen = !settingsOpen">
            官方接口设置（可选）<span>{{ configured ? '已配置' : '未配置' }}</span>
          </button>
          <div v-if="settingsOpen" class="setting-body">
            <label>APPID <input v-model="appid" type="text" autocomplete="off" placeholder="百度翻译开放平台 APPID"></label>
            <label>密钥 <input v-model="secret" type="password" autocomplete="off" placeholder="百度翻译开放平台密钥"></label>
            <div class="setting-actions">
              <button type="button" @click="saveApiSettings">保存</button>
              <button v-if="configured" type="button" @click="clearApiSettings">清除</button>
            </div>
            <p class="note">
              未配置时使用免密钥词典，仅支持中英单词与短语；配置后支持整句与多语言。
              密钥保存在当前组件的本地设置中，仅在调用百度翻译接口时使用。
            </p>
          </div>
        </section>
      </section>
    </main>
  `,
});

app.mount(root);
GM_onDispose(() => app.unmount());
