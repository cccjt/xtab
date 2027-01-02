// 声明式缓存榜单只由宿主呈现，不保留组件执行环境。
const MAX_BYTES = 64 * 1024;
const controls = /[\u0000-\u001f\u007f-\u009f]/;
let renderId = 0;

// 只读取普通 JSON 的数据属性，避免访问器或未知字段混入渲染协议。
function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('静态榜单对象无效');
  const proto = Object.getPrototypeOf(value);
  if (proto !== null && (Object.getPrototypeOf(proto) !== null || proto.constructor?.name !== 'Object')) throw Error('静态榜单必须是普通 JSON');
  const descriptors = Object.getOwnPropertyDescriptors(value);
  for (const key of Reflect.ownKeys(descriptors)) {
    const descriptor = descriptors[key];
    if (typeof key !== 'string' || !allowed.includes(key) || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw Error('静态榜单字段无效');
  }
}

// 数组不接受空洞、自定义属性或访问器，数量在遍历前限制。
function array(value, max) {
  if (!Array.isArray(value) || value.length > max) throw Error('静态榜单数量超限');
  const keys = Reflect.ownKeys(value);
  if (keys.length !== value.length + 1) throw Error('静态榜单数组无效');
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw Error('静态榜单数组无效');
  }
  return value;
}

// 长度与控制字符在协议边界校验，正文只作为 textContent 呈现。
function text(value, max, empty = false) {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim()) || controls.test(value)) throw Error('静态榜单文本无效');
  return value;
}

// 网址只允许无凭据的绝对 HTTP(S)，禁止浏览器自动忽略控制字符或前后空白。
function link(value) {
  const input = text(value, 4096);
  if (input.trim() !== input || !/^https?:\/\//i.test(input)) throw Error('静态榜单网址无效');
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('静态榜单网址仅支持无凭据 HTTP/HTTPS');
  return text(url.href, 4096);
}

/** 校验显示缓存并返回独立副本；此协议不接受 HTML、样式或组件回调。 */
export function validateStaticTabs(value) {
  fields(value, ['active', 'boards']);
  const active = text(value.active, 80);
  const boards = array(value.boards, 12);
  if (!boards.length) throw Error('静态榜单不能为空');
  const ids = new Set();
  let count = 0;
  const result = { active, boards: boards.map(board => {
    fields(board, ['id', 'label', 'items', 'message']);
    const id = text(board.id, 80), label = text(board.label, 80);
    if (ids.has(id)) throw Error('静态榜单标识重复');
    ids.add(id);
    const entries = array(board.items, 50);
    count += entries.length;
    if (count > 300) throw Error('静态榜单条目总数超限');
    const items = entries.map(item => {
      fields(item, ['title', 'url', 'meta']);
      return { title: text(item.title, 500), url: link(item.url), ...(Object.hasOwn(item, 'meta') ? { meta: text(item.meta, 80, true) } : {}) };
    });
    return { id, label, items, ...(Object.hasOwn(board, 'message') ? { message: text(board.message, 500, true) } : {}) };
  }) };
  if (!ids.has(active)) throw Error('静态榜单当前项不存在');
  if (new TextEncoder().encode(JSON.stringify(result)).length > MAX_BYTES) throw Error('静态榜单超过 64 KiB');
  return result;
}

const css = `
:host{display:block;min-width:0;min-height:0;border-radius:inherit}
*{box-sizing:border-box}
*::-webkit-scrollbar{display:none;width:0;height:0}
.static-tabs{display:flex;flex-direction:column;width:100%;height:100%;min-width:0;min-height:0;overflow:hidden;border-radius:inherit;background:#303744;color:#f5f7fa;font:inherit;line-height:1.5;container-type:inline-size}
.toolbar{display:flex;flex:0 0 auto;min-width:0;min-height:0;max-height:45%;overflow:auto;scrollbar-width:none}
.tabs{display:flex;flex:1 1 0;min-width:0;min-height:0;overflow:auto;gap:.33em;padding:.5em .67em 0;scrollbar-width:none;overscroll-behavior:contain}
.tab{flex:0 0 auto;max-width:100%;border:0;border-radius:.25em;background:transparent;color:#b4bac5;padding:0 .25em;font:inherit;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer}
.tab[aria-selected="true"]{background:#ffffff15;color:#fff;font-weight:600}
.tab:hover{background:#ffffff0d;color:#fff}
.tab:focus-visible,.item:focus-visible,.panel:focus-visible{outline:2px solid #9bc3ff;outline-offset:-2px}
.panel{flex:1 1 0;min-width:0;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:none;padding:.25em .67em 0}
.list{margin:0;padding:0;list-style:none;height:100%;display:flex;flex-direction:column}
.list>li{flex:0 0 25%;min-height:0;display:flex;align-items:center;overflow:hidden}
.item{display:flex;align-items:center;gap:.33em;flex:1 1 0;min-width:0;min-height:0;height:100%;font-size:clamp(12px,calc(14px + (100cqw - 320px) * .02),14px);line-height:1.25;padding:.33em 0;color:inherit;text-decoration:none;border-radius:.33em}
.item:hover{background:#ffffff0b}
.rank{flex:0 0 1em;text-align:center;color:#9da5b3;font-variant-numeric:tabular-nums}
li:nth-child(-n+3) .rank{color:#ffac78}
.title{flex:1 1 0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.meta{flex:0 1 auto;max-width:28%;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#9da5b3;font-size:.92em;text-align:right}
.message{margin:16px 4px;color:#b4bac5;overflow-wrap:anywhere;white-space:pre-wrap}
`;

/** 在调用方的影子根中呈现固定列表；回调只供可信宿主传入，不能来自组件 JSON。 */
export function renderStaticTabs(root, data, { onOpen, onChange, onDetail } = {}) {
  const safe = validateStaticTabs(data), doc = root.ownerDocument;
  const listeners = [], itemListeners = [], scroll = new Map();
  let active = safe.boards.findIndex(board => board.id === safe.active), disposed = false;
  const prefix = `static-tabs-${++renderId}`;
  // 统一建节点并只写文本，杜绝把标题、榜单名或提示插入 HTML。
  const node = (tag, className, content) => {
    const element = doc.createElement(tag);
    element.className = className;
    if (content !== undefined) element.textContent = content;
    return element;
  };
  const listen = (element, type, handler, bucket = listeners) => {
    element.addEventListener(type, handler);
    bucket.push(() => element.removeEventListener(type, handler));
  };
  const style = node('style', '', css), wrapper = node('section', 'static-tabs');
  const toolbar = node('div', 'toolbar'), tablist = node('div', 'tabs'), panel = node('div', 'panel');
  tablist.setAttribute('role', 'tablist');
  tablist.setAttribute('aria-label', '新闻榜单');
  panel.setAttribute('role', 'tabpanel');
  panel.id = `${prefix}-panel`;
  panel.tabIndex = 0;
  const tabs = safe.boards.map((board, index) => {
    const button = node('button', 'tab', board.label);
    button.type = 'button';
    button.id = `${prefix}-${index}`;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', panel.id);
    tablist.append(button);
    return button;
  });
  // 只为当前榜建立列表节点，切换时卸除旧监听，避免累积不可见 DOM 和闭包。
  function paint() {
    itemListeners.splice(0).forEach(remove => remove());
    const board = safe.boards[active];
    tabs.forEach((tab, index) => {
      tab.setAttribute('aria-selected', String(index === active));
      tab.tabIndex = index === active ? 0 : -1;
    });
    panel.setAttribute('aria-labelledby', tabs[active].id);
    const list = node('ol', 'list');
    for (const [index, item] of board.items.entries()) {
      const row = node('li', ''), anchor = node('a', 'item');
      anchor.href = item.url;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      const rank = node('span', 'rank', String(index + 1));
      rank.setAttribute('aria-hidden', 'true');
      anchor.append(rank, node('span', 'title', item.title));
      if (item.meta) anchor.append(node('span', 'meta', item.meta));
      if (typeof onOpen === 'function') listen(anchor, 'click', event => {
        // 修饰键和中键仍使用原生链接语义；普通点击可由扩展宿主接管打开方式。
        if (event.defaultPrevented || event.button > 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        onOpen(item.url, event);
      }, itemListeners);
      row.append(anchor);
      list.append(row);
    }
    panel.replaceChildren(list);
    if (!board.items.length || board.message) panel.append(node('p', 'message', board.message || '暂无内容'));
    panel.scrollTop = scroll.get(board.id) || 0;
  }
  // 切换只改变缓存呈现，既不唤醒 iframe，也不写回组件业务或配置数据。
  function select(index, focus = false) {
    if (disposed) return;
    if (index !== active) {
      scroll.set(safe.boards[active].id, panel.scrollTop);
      active = index;
      paint();
      if (typeof onChange === 'function') onChange(safe.boards[active].id);
    }
    if (focus) tabs[active].focus();
  }
  // 榜单切换只由点击或键盘触发，鼠标滑过不改变当前榜单。
  tabs.forEach((tab, index) => {
    listen(tab, 'focus', () => select(index));
    listen(tab, 'click', () => select(index));
    listen(tab, 'keydown', event => {
      const next = { ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      select(next, true);
    });
  });
  // 阻止卡片级详情/拖动/滚轮监听处理内部交互，但保留链接与滚动的默认行为。
  for (const type of ['click', 'dblclick', 'auxclick', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'keydown', 'keyup', 'wheel']) listen(wrapper, type, event => event.stopPropagation());
  // 榜单标签与文章链接保留各自交互；点击卡片其余空白区域打开详情，文本选择或修饰键不触发。
  function interactiveTarget(target) {
    let node = target;
    while (node && node !== wrapper) {
      if (typeof node.closest === 'function' && node.closest('.tab,.item')) return true;
      const classes = typeof node.className === 'string' ? node.className.split(/\s+/) : [];
      if (classes.includes('tab') || classes.includes('item')) return true;
      node = node.parentElement || node.parent;
    }
    return false;
  }
  listen(wrapper, 'click', event => {
    if (typeof onDetail !== 'function' || event.defaultPrevented || event.button > 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (interactiveTarget(event.target)) return;
    if (String(doc.getSelection?.()?.toString?.() || '').trim()) return;
    onDetail(event);
  });
  toolbar.append(tablist);
  wrapper.append(toolbar, panel);
  paint();
  root.replaceChildren(style, wrapper);
  return () => {
    if (disposed) return;
    disposed = true;
    itemListeners.splice(0).forEach(remove => remove());
    listeners.splice(0).forEach(remove => remove());
    root.replaceChildren();
  };
}
