// 采集节点经过白名单重建成图片；展示层不执行组件 HTML、脚本或外部资源。
import {validateStaticTabs,renderStaticTabs} from './static-card-tabs.js';
export const STATIC_CARD_PREFIX = 'xtab:static-card:v1:';
const RENDERER_VERSION = 2;
const MAX_ITEM = 256 * 1024, MAX_TOTAL = 2 * 1024 * 1024;
const tags = new Set('div button span p b strong em i small br ul ol li section article header footer main h1 h2 h3 h4 img svg g path circle ellipse rect line polyline polygon text tspan time label figure figcaption dl dt dd abbr mark hr'.split(' '));
const svgTags = new Set('svg g path circle ellipse rect line polyline polygon text tspan'.split(' '));
const attrs = new Set('viewBox d cx cy r rx ry x y x1 x2 y1 y2 width height points fill stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset fill-rule clip-rule preserveAspectRatio'.split(' '));
export const staticStyleKeys = ('display position box-sizing width height min-width min-height max-width max-height padding padding-top padding-right padding-bottom padding-left margin margin-top margin-right margin-bottom margin-left border border-width border-style border-color border-radius border-top border-right border-bottom border-left background-color background-image background-size background-position background-repeat color opacity font-family font-size font-weight font-style line-height letter-spacing text-align text-decoration white-space word-break overflow overflow-x overflow-y text-overflow flex flex-direction flex-wrap flex-grow flex-shrink flex-basis align-items align-self align-content justify-content justify-items justify-self gap row-gap column-gap grid-template-columns grid-template-rows grid-column grid-row vertical-align top right bottom left transform transform-origin object-fit object-position box-shadow fill stroke stroke-width stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin text-shadow list-style-type list-style-position word-spacing font-variant font-variant-numeric isolation z-index').split(' ');
const styles = new Set(staticStyleKeys);
const bytes = value => new TextEncoder().encode(JSON.stringify(value)).length;
const raster = value => typeof value === 'string' && value.length <= 64000 && /^data:image\/(?:png|jpeg|webp|gif);base64,[a-zA-Z0-9+/=]+$/.test(value);
const plain = value => value && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === null || Object.getPrototypeOf(value)?.constructor?.name === 'Object');
// 动作只携带声明式路由、HTTP(S) 网址或详情选项；不能携带任意回调。
export function validateStaticAction(value) {
  if (!plain(value) || !['detail', 'page', 'url'].includes(value.type)) throw Error('静态卡片动作无效');
  if (Object.keys(value).some(key => !['type', {detail:'options',page:'route',url:'url'}[value.type]].includes(key))) throw Error('静态卡片动作字段无效');
  if (value.type === 'url') {
    if (typeof value.url !== 'string' || value.url.length > 4096 || /[\u0000-\u001f\u007f]/.test(value.url)) throw Error('网址无效');
    const url = new URL(value.url);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw Error('网址仅支持无凭据的 HTTP/HTTPS');
    return { type: 'url', url: url.href };
  }
  if (value.type === 'page') {
    if (typeof value.route !== 'string' || value.route.length > 200 || /[\u0000-\u001f\u007f]/.test(value.route)) throw Error('页面路由无效');
    return { type: 'page', route: value.route };
  }
  if (value.options !== undefined && (!plain(value.options) || bytes(value.options) > 4096)) throw Error('详情选项无效');
  return { type: 'detail', ...(value.options ? { options: JSON.parse(JSON.stringify(value.options)) } : {}) };
}
export function validateStaticCard(value) {
  try {
    if (!plain(value) || bytes(value) > MAX_ITEM || ![value.width, value.height].every(n => Number.isFinite(n) && n > 0 && n <= 4096)) return null;
    if (!['light', 'dark'].includes(value.theme)) return null;
    // 图片只作为 img 资源解码，永远不插入 SVG/HTML 文档。
    if (typeof value.image === 'string') return value.image.startsWith('data:image/svg+xml;charset=utf-8,') && value.image.length <= MAX_ITEM ? {width:value.width,height:value.height,theme:value.theme,image:value.image} : null;
    // 字体只接受有限内嵌字节与描述符；不能借字体规则引入外站或任意 CSS。
    if(value.fonts!==undefined&&(!Array.isArray(value.fonts)||value.fonts.length>4))return null;
    let fontBytes=0;const fonts=[];
    for(const font of value.fonts||[]){
      if(!plain(font)||Object.keys(font).some(key=>!['family','src','weight','style','stretch'].includes(key))||typeof font.family!=='string'||!font.family||font.family.length>100||/["'\\;{}<>@\r\n]/.test(font.family)||typeof font.src!=='string'||!/^data:font\/(?:woff2?|ttf|otf);base64,[A-Za-z0-9+/=]+$/.test(font.src))return null;
      if((fontBytes+=font.src.length)>64000)return null;
      const next={family:font.family,src:font.src};for(const key of ['weight','style','stretch']){const val=font[key]||'normal';if(typeof val!=='string'||val.length>40||!/^[a-zA-Z0-9.% -]+$/.test(val))return null;next[key]=val;}fonts.push(next);
    }
    let count = 0;
    // 重复计算样式用表索引保存，月历等多节点卡片不会因重复字段撑满缓存。
    const styleTable = [], styleIndex = new Map();
    const visit = (node, depth = 0) => {
      if (++count > 500 || depth > 24) throw Error('静态卡片过于复杂');
      if (typeof node === 'string') return node;
      if (!plain(node) || !tags.has(node.tag)) throw Error('不支持此静态节点');
      const style = {}, attributes = {};
      if (Number.isInteger(node.style) && (node.style < 0 || !Array.isArray(value.styles) || !plain(value.styles[node.style]))) throw Error('静态样式引用无效');
      const inputStyle = Number.isInteger(node.style) ? value.styles[node.style] : node.style;
      if (inputStyle !== undefined && !plain(inputStyle)) throw Error('静态样式无效');
      for (const [key, val] of Object.entries(inputStyle || {})) {
        if (!styles.has(key) || typeof val !== 'string' || val.length > 1000 || /url|image-set|expression|var\s*\(|[\\@;{}<>]/i.test(val) || key === 'position' && !['static', 'relative', 'absolute'].includes(val)) throw Error('静态样式不安全');
        style[key] = val;
      }
      for (const [key, val] of Object.entries(node.attrs || {})) {
        if (node.tag === 'img' && key === 'src' && raster(val)) { attributes.src = val; continue; }
        if (!svgTags.has(node.tag) || !attrs.has(key) || typeof val !== 'string' || val.length > 32000 || /url|[<>\\]/i.test(val)) throw Error('静态属性不安全');
        attributes[key] = val;
      }
      if (node.children !== undefined && !Array.isArray(node.children)) throw Error('静态节点无效');
      const signature = JSON.stringify(style);
      if (!styleIndex.has(signature)) { styleIndex.set(signature, styleTable.length); styleTable.push(style); }
      return { tag: node.tag, style: styleIndex.get(signature), attrs: attributes, children: (node.children || []).map(child => visit(child, depth + 1)) };
    };
    const result = { width: value.width, height: value.height, theme: value.theme, tree: visit(value.tree), styles: styleTable, ...(fonts.length?{fonts}:{}) };
    return bytes(result) <= MAX_ITEM ? result : null;
  } catch { return null; }
}
// 沿用旧快照的 SVG 图片封装：白名单重建后仅保存图片，刷新不再重建组件 DOM。
export function snapshotStaticCard(value) {
  const safe=validateStaticCard(value);if(!safe||safe.image)return safe;
  // XML 1.0 不接受控制字符与孤立代理项；仅修正显示副本，不改业务原文。
  const escape=text=>String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu,'�').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[c]);
  const visit=node=>{
    if(typeof node==='string')return escape(node);
    const ns=node.tag==='svg'?' xmlns="http://www.w3.org/2000/svg"':'';
    const attrs=Object.entries(node.attrs).map(([key,val])=>` ${key}="${escape(val)}"`).join('');
    return `<${node.tag}${ns}${attrs} class="s${node.style}">${node.children.map(visit).join('')}</${node.tag}>`;
  };
  // 图片无滚动交互，去掉滚动条占位，保持原先内容的可用宽度。
  const fontCss=(safe.fonts||[]).map(font=>`@font-face{font-family:"${font.family}";src:url("${font.src}");font-weight:${font.weight};font-style:${font.style};font-stretch:${font.stretch};font-display:block}`).join('');
  const css=fontCss+safe.styles.map((style,index)=>`.s${index}{${Object.entries(style).map(([key,val])=>`${key}:${/^overflow(?:-[xy])?$/.test(key)&&/auto|scroll/.test(val)?'hidden':val}`).join(';')}}`).join('');
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${safe.width}" height="${safe.height}" viewBox="0 0 ${safe.width} ${safe.height}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;overflow:hidden"><style>${escape(css)}</style>${visit(safe.tree)}</div></foreignObject></svg>`;
  return validateStaticCard({width:safe.width,height:safe.height,theme:safe.theme,image:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)});
}
// 首屏只挂一张图片；组件文字、按钮和样式不会成为宿主交互节点。
export function renderStaticCard(root, card, options = {}) {
  if(options.tabs)return renderStaticTabs(root,options.tabs,options);
  const safe = snapshotStaticCard(card); if (!safe) throw Error('静态卡片无效');
  const image=root.ownerDocument.createElement('img');image.src=safe.image;image.alt='';image.draggable=false;
  image.style.cssText='display:block;width:100%;height:100%;object-fit:fill;pointer-events:none';
  root.replaceChildren(image);
  return () => root.replaceChildren();
}
// 容量和保存失败只影响显示缓存；永不接触配置或业务存储。
export function createStaticCardCache(storage) {
  const revisions = new Map();
  const keyOf = key => STATIC_CARD_PREFIX + encodeURIComponent(key);
  function read(key) {
    try {
      const value = JSON.parse(storage.getItem(keyOf(key)));
      if (!value || !Number.isFinite(value.savedAt) || value.savedAt > Date.now() || Date.now() - value.savedAt > 7 * 86400000) return null;
      value.card=snapshotStaticCard(value.card);if(!value.card)return null;
      if(value.tabs!==undefined)value.tabs=validateStaticTabs(value.tabs);
      // 采集器更新只使显示失效；旧图片继续首屏展示，新画面就绪后替换。
      if(value.rendererVersion!==RENDERER_VERSION){value.mode='cover';delete value.action;}
      if (value.mode !== 'cover') value.action = validateStaticAction(value.action);
      return value;
    } catch { return null; }
  }
  // 首屏只匹配账号、实例、源码、主题与资源包；配置随后确认，确认前不能执行旧动作。
  function findLatest(identity) {
    let latest = null;
    try {
      for (let i = 0; i < storage.length; i++) {
        const name = storage.key(i); if (!name?.startsWith(STATIC_CARD_PREFIX)) continue;
        let key, parts;
        try { key = decodeURIComponent(name.slice(STATIC_CARD_PREFIX.length)); parts = JSON.parse(key); } catch { continue; }
        if (![0, 1, 2, 3, 5].every(index => parts[index] === identity[index])) continue;
        const record = read(key);
        if (record && (!latest || record.savedAt > latest.record.savedAt)) latest = { key, record };
      }
    } catch { /* 本机缓存不可用时直接显示启动状态。 */ }
    return latest;
  }
  function begin(key) { const revision = Symbol(); revisions.set(key, revision); return revision; }
  function write(key, record, revision) {
    try {
      if (revisions.get(key) !== revision) return false;
      const card = snapshotStaticCard(record.card); if (!card) return false;
      const value = { card, rendererVersion:RENDERER_VERSION, ...(record.tabs?{tabs:validateStaticTabs(record.tabs)}:{}), refreshOnDetailClose: record.refreshOnDetailClose === true, mode: record.mode === 'cover' ? 'cover' : 'static', ...(record.mode === 'cover' ? {} : { action: validateStaticAction(record.action) }), nextRefreshAt: Number.isFinite(record.nextRefreshAt) ? record.nextRefreshAt : null, savedAt: Date.now() };
      const text = JSON.stringify(value); if (bytes(value) > MAX_ITEM) return false;
      // 先写入再淘汰，配额不足时旧记录保持原样。
      storage.setItem(keyOf(key), text);
      const entries = [];
      for (let i = 0; i < storage.length; i++) { const name = storage.key(i); if (name?.startsWith(STATIC_CARD_PREFIX)) { const raw = storage.getItem(name); let at = 0; try { at = JSON.parse(raw)?.savedAt || 0; } catch { /* 损坏缓存优先回收。 */ } entries.push({ name, size: new TextEncoder().encode(raw || '').length, at }); } }
      entries.sort((a, b) => a.at - b.at);
      let total = entries.reduce((sum, item) => sum + item.size, 0);
      while (entries.length > 24 || total > MAX_TOTAL) { const item = entries.shift(); storage.removeItem(item.name); total -= item.size; }
      return true;
    } catch { return false; }
  }
  function invalidate(key) { revisions.delete(key); try { storage.removeItem(keyOf(key)); } catch { /* 可丢弃缓存。 */ } }
  function release(key, revision) { if (revisions.get(key) === revision) revisions.delete(key); }
  function clearWhere(predicate = () => true) {
    // 缓存身份可在其他标签页被删除；每次扫描只删除匹配记录，不回写整张索引。
    for (const key of revisions.keys()) if (predicate(key)) revisions.delete(key);
    try { const keys = []; for (let i = 0; i < storage.length; i++) { const name = storage.key(i); if (name?.startsWith(STATIC_CARD_PREFIX) && predicate(decodeURIComponent(name.slice(STATIC_CARD_PREFIX.length)))) keys.push(name); } for (const key of keys) storage.removeItem(key); } catch { /* 显示清理失败不阻断用户操作。 */ }
  }
  return { read, findLatest, begin, write, invalidate, release, clearWhere };
}
let sharedCache;
export function staticCardCache() { return sharedCache ||= createStaticCardCache(globalThis.localStorage); }
