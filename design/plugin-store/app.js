/* xTab 插件商城交互原型：弹窗形态，筛选统一放在顶部，仅演示界面。 */

const body = document.body;
const mktBody = document.getElementById('mkt-body');
const scrollFade = document.getElementById('scroll-fade');
const views = [...document.querySelectorAll('.mkt-view')];
const titleEl = document.getElementById('mkt-title');
const subEl = document.getElementById('mkt-sub');
const toastEl = document.getElementById('toast');
let toastTimer;

const PAGE_META = {
  store: ['插件商城', '发现好用的新标签页插件'],
  library: ['我的插件', '管理已安装的插件与本地数据'],
  detail: ['插件详情', '番茄专注 · 效率'],
  create: ['创建插件', '从一段脚本开始，或打包 zip 插件包'],
  upload: ['上传插件包', '支持 zip 包与单文件脚本'],
};

/** 顶部短暂提示，用于演示安装、复制、提交等动作。 */
function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.add('is-show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('is-show'), 1800);
}

/** 切换弹窗内的页面；同一时间只显示一个页面，标题跟随变化。 */
function setPage(name) {
  if (!PAGE_META[name]) return;
  const target = document.querySelector(`.mkt-view[data-page="${name}"]`);
  if (!target) return;
  views.forEach((view) => view.classList.toggle('is-active', view === target));
  body.dataset.page = name;
  mktBody.scrollTop = 0;
  requestAnimationFrame(updateScrollFade);
  titleEl.textContent = PAGE_META[name][0];
  subEl.textContent = PAGE_META[name][1];
}

/** 关闭 / 打开弹窗，表现为新标签页里的一个插件页面。 */
function closeDialog() {
  body.classList.add('is-closed');
}
function openDialog() {
  body.classList.remove('is-closed');
}

/* ---------- 导航、关闭与弹窗 ---------- */
document.addEventListener('click', (event) => {
  // 我的插件卡片：详情直接复用商城卡片的详情逻辑。
  const detailBtn = event.target.closest('[data-detail]');
  if (detailBtn) {
    document.querySelector(`.p-card[data-plugin="${detailBtn.dataset.detail}"]`)?.click();
    return;
  }

  // 我的插件卡片：卸载只移除本地卡片，不改桌面布局。
  const uninstallBtn = event.target.closest('[data-uninstall]');
  if (uninstallBtn) {
    const plugin = uninstallBtn.dataset.uninstall;
    uninstallBtn.closest('.lib-card')?.remove();
    installed.delete(plugin);
    document.querySelectorAll(`.p-card[data-plugin="${plugin}"] .add-btn`).forEach((btn) => setAdded(btn, false));
    const count = document.querySelectorAll('.lib-grid .lib-card[data-plugin]').length;
    const countEl = document.querySelector('.view-head .count');
    if (countEl) countEl.textContent = count;
    const chipCount = document.querySelector('.fchip.action em');
    if (chipCount) chipCount.textContent = count;
    toast('插件已卸载');
    return;
  }

  const nav = event.target.closest('[data-nav]');
  if (nav) {
    setPage(nav.dataset.nav);
    return;
  }

  if (event.target.closest('[data-quick-close]')) {
    closeDialog();
    return;
  }

  const open = event.target.closest('[data-modal-open]');
  if (open) {
    if (open.dataset.modalOpen === 'share') {
      const name = document.getElementById('detail-name')?.textContent?.trim();
      const title = document.querySelector('#modal-share .share-plugin b');
      if (name && title) title.textContent = name;
    }
    openModal(open.dataset.modalOpen);
    return;
  }

  if (event.target.closest('[data-modal-close]')) {
    closeModals();
    return;
  }

  const modal = event.target.closest('.modal');
  if (modal && event.target === modal) closeModals();
});

document.getElementById('back-btn')?.addEventListener('click', () => setPage('store'));
document.getElementById('close-btn')?.addEventListener('click', closeDialog);
document.getElementById('reopen')?.addEventListener('click', openDialog);

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (document.querySelector('.modal.is-open')) closeModals();
    else if (!body.classList.contains('is-closed')) closeDialog();
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    document.getElementById('search-input')?.focus();
  }
});

function openModal(name) {
  closeModals();
  const modal = document.getElementById(`modal-${name}`);
  if (!modal) return;
  modal.classList.add('is-open');
}

function closeModals() {
  document.querySelectorAll('.modal').forEach((modal) => modal.classList.remove('is-open'));
}

/* ---------- 安装状态 ---------- */
const installed = new Set(['focus', 'github', 'currency', 'weather']);

document.querySelectorAll('.add-btn').forEach((btn) => {
  btn.dataset.label = btn.dataset.added === 'true' ? '添加' : btn.textContent.trim();
  btn.dataset.addedLabel = btn.closest('.parse-result') ? '已安装' : '已添加';
});

function setAdded(btn, added) {
  btn.dataset.added = added ? 'true' : 'false';
  btn.textContent = added ? btn.dataset.addedLabel : btn.dataset.label;
}

document.addEventListener('click', (event) => {
  const btn = event.target.closest('.add-btn');
  if (!btn) return;
  event.stopPropagation();
  const added = btn.dataset.added === 'true';
  setAdded(btn, !added);
  const plugin = btn.closest('.p-card')?.dataset.plugin;
  if (plugin) {
    if (added) installed.delete(plugin);
    else installed.add(plugin);
  }
  toast(added ? '已从桌面移除' : '已添加到「主页」分组');
});

/* ---------- 组件预览：灰色底板 + 1×1 / 2×2 尺寸 ---------- */
const DEFAULT_PREVIEW_SIZES = ['1x1', '1x2', '2x1'];
const PREVIEW_SIZES = { weather: '2x2', calendar: '2x2', news: '2x1', notes: '1x2', focus: '2x2', github: '2x1', currency: '1x1', music: '2x1', water: '1x1', ai: '2x2' };

/** 把卡片顶部预览包进带边距的方形组件卡，灰色预览底板由外层承担。 */
function wrapPreviews() {
  document.querySelectorAll('.b-art, .p-art').forEach((stage) => {
    const card = stage.closest('.b-card, .p-card');
    const key = card.dataset.plugin || card.dataset.name;
    const size = PREVIEW_SIZES[key] || '2x2';
    const art = [...stage.classList].find((name) => name.startsWith('art-'));
    if (!art) return;

    stage.classList.remove(art);
    const tile = document.createElement('div');
    tile.className = `widget-tile ${art} is-${size}`;
    [...stage.childNodes].forEach((node) => {
      // 精选角标留在灰色底板上，不进入组件卡。
      if (node.nodeType === 1 && node.classList.contains('p-badge')) return;
      tile.appendChild(node);
    });

    const switcher = document.createElement('div');
    switcher.className = 'size-switch';
    const options = DEFAULT_PREVIEW_SIZES.includes(size) ? DEFAULT_PREVIEW_SIZES : [...DEFAULT_PREVIEW_SIZES, size];
    switcher.innerHTML = options
      .map((item) => `<button type="button" data-size="${item}" class="${item === size ? 'is-active is-rec' : ''}">${item.replace('x', '×')}</button>`)
      .join('');
    stage.append(tile, switcher);

    // 推荐尺寸作为组件元数据展示，切换预览尺寸不会改掉推荐值。
    const meta = card.querySelector('.p-meta');
    if (meta && !meta.querySelector('.rec-size')) {
      const tag = document.createElement('span');
      tag.className = 'rec-size';
      tag.textContent = `推荐 ${size.replace('x', '×')}`;
      meta.prepend(tag);
    }
  });
}

wrapPreviews();

document.addEventListener('click', (event) => {
  const btn = event.target.closest('.size-switch button');
  if (!btn) return;
  event.stopPropagation();
  const switcher = btn.parentElement;
  const tile = switcher.parentElement.querySelector('.widget-tile');
  const size = btn.dataset.size;
  switcher.querySelectorAll('button').forEach((item) => item.classList.toggle('is-active', item === btn));
  ['1x1', '1x2', '2x1', '2x2'].forEach((name) => tile.classList.toggle(`is-${name}`, name === size));
});

/* ---------- 详情 ---------- */
const detailName = document.getElementById('detail-name');
const detailDesc = document.getElementById('detail-desc');
const detailArt = document.getElementById('detail-art');
const detailStage = detailArt.querySelector('.da-stage');
const detailCodeText = document.getElementById('detail-code-text');
const copyCode = document.getElementById('copy-code');
let currentPlugin = 'focus';

/** 生成详情里的只读代码示例，头部信息跟随当前组件。 */
function buildDetailCode(name, desc, version, author) {
  return [
    '<span class="c">// ==UserScript==</span>',
    '<span class="c">// @name ' + name + '</span>',
    '<span class="c">// @description ' + desc + '</span>',
    '<span class="c">// @version ' + version + '</span>',
    '<span class="c">// @author ' + author + '</span>',
    '<span class="c">// @require vue3</span>',
    '<span class="c">// ==/UserScript==</span>',
    '',
    '<span class="k">const</span> { createApp, ref } = Vue;',
    '<span class="k">const</span> count = <span class="fn">ref</span>(<span class="fn">GM_getValue</span>(<span class="s">\'count\'</span>, <span class="n">0</span>));',
    '',
    '<span class="fn">GM_addStyle</span>(<span class="s">`</span>',
    '  .card { height: 100%; display: grid; place-items: center;',
    '          background: #fff; color: #183153; }',
    '<span class="s">`</span>);',
    '',
    '<span class="fn">createApp</span>({',
    '  <span class="fn">setup</span>() {',
    '    <span class="k">const</span> add = () => {',
    '      count.value += <span class="n">1</span>;',
    '      <span class="fn">GM_setValue</span>(<span class="s">\'count\'</span>, count.value);',
    '    };',
    '    <span class="k">return</span> { count, add };',
    '  },',
    '  template: <span class="s">`<div class="card" @click="add">{{ count }}</div>`</span>',
    '}).<span class="fn">mount</span>(root);'
  ].join('\n');
}

function updateDetailCode(name, desc, version, author) {
  detailCodeText.innerHTML = buildDetailCode(name, desc, version, author);
  const editor = detailCodeText.closest('.editor');
  if (editor) editor.scrollTop = 0;
}

copyCode.addEventListener('click', async () => {
  const text = detailCodeText.textContent || '';
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // file:// 预览环境可能拒绝剪贴板，这里只保留提示不阻断。
  }
  toast('代码已复制');
});

const UPDATED_AT = { weather: '2026-12-11', calendar: '2026-12-11', news: '2026-12-11', notes: '2026-12-11', focus: '2026-12-08', github: '2026-12-09', currency: '2026-12-06', music: '2026-12-05', water: '2026-12-11', ai: '2026-12-07' };

/** 把安装量格式化成卡片上的短文本。 */
function formatInstalls(value) {
  const count = Number(value) || 0;
  if (count >= 10000) return `${(count / 10000).toFixed(1).replace('.0', '')} 万`;
  return count.toLocaleString('en-US');
}

document.querySelectorAll('.p-card').forEach((card) => {
  card.addEventListener('click', (event) => {
    if (event.target.closest('.add-btn') || event.target.closest('.size-switch')) return;
    const { name, desc, author, version, cat } = card.dataset;
    currentPlugin = card.dataset.plugin;

    detailName.textContent = name;
    detailDesc.textContent = desc;
    const rec = (PREVIEW_SIZES[card.dataset.plugin] || '2x2').replace('x', '×');
    document.getElementById('detail-size').textContent = `推荐 ${rec}`;
    document.getElementById('detail-version').textContent = `v${version}`;
    document.getElementById('detail-updated').textContent = `最近更新 ${UPDATED_AT[card.dataset.plugin] || '2026-12-08'}`;
    document.getElementById('detail-rating').textContent = card.dataset.rating;
    document.getElementById('detail-installs').textContent = formatInstalls(card.dataset.installs);
    document.getElementById('spec-version').textContent = version;
    document.getElementById('spec-size').textContent = rec;
    document.getElementById('spec-cat').textContent = cat;
    document.getElementById('detail-intro').textContent = `${desc} 安装后可添加到桌面，支持 1×1 / 1×2 / 2×1 / 2×2 预览。`;

    const authorEl = document.querySelector('.dh-meta .author b');
    const authorAvatar = document.querySelector('.dh-meta .author .avatar');
    if (authorEl) authorEl.textContent = author;
    if (authorAvatar) authorAvatar.textContent = author.slice(0, 1);

    // 番茄专注使用完整计时预览，其余插件使用统一的信息占位，避免伪造界面。
    if (card.dataset.plugin === 'focus') {
      detailArt.querySelector('.da-generic')?.remove();
      detailStage.hidden = false;
    } else {
      detailStage.hidden = true;
      let generic = detailArt.querySelector('.da-generic');
      if (!generic) {
        generic = document.createElement('div');
        generic.className = 'da-generic';
        detailArt.appendChild(generic);
      }
      generic.innerHTML = `<b>${name}</b><small>安装后在桌面查看完整界面 · 支持卡片与详情两种尺寸</small>`;
    }

    const install = document.querySelector('[data-foot="detail"] .add-btn');
    setAdded(install, installed.has(currentPlugin));

    updateDetailCode(name, desc, version, author);

    setPage('detail');
    const meta = PAGE_META.detail;
    titleEl.textContent = meta[0];
    subEl.textContent = `${name} · ${cat}`;
  });
});

document.querySelector('[data-foot="detail"] .add-btn')?.addEventListener('click', (event) => {
  const btn = event.currentTarget;
  setTimeout(() => {
    const added = btn.dataset.added === 'true';
    if (added) installed.add(currentPlugin);
    else installed.delete(currentPlugin);
    document.querySelectorAll(`.p-card[data-plugin="${currentPlugin}"] .add-btn`).forEach((cardBtn) => setAdded(cardBtn, added));
  }, 0);
});

/* ---------- 顶部筛选、搜索与排序 ---------- */
const searchInput = document.getElementById('search-input');
const sortSelect = document.getElementById('sort-select');
const grid = document.getElementById('all-grid');
const empty = document.getElementById('search-empty');
const state = { source: 'all', cat: '全部', query: '' };

/** 顶部筛选只有一组选中态：来源或分类二选一。 */
function syncChips() {
  document.querySelectorAll('.fchip[data-source]').forEach((chip) => {
    const active = state.source === chip.dataset.source && state.cat === '全部';
    chip.classList.toggle('is-active', active);
  });
  document.querySelectorAll('.fchip[data-cat]').forEach((chip) => {
    const active = state.source === 'all' && state.cat === chip.dataset.cat;
    chip.classList.toggle('is-active', active);
  });
}

/** 全部组件共用同一个网格，按来源、分类和关键词叠加过滤。 */
function applyFilters() {
  const query = state.query.toLowerCase();
  let visible = 0;

  grid.querySelectorAll('.p-card').forEach((card) => {
    const text = `${card.dataset.name}${card.dataset.desc}${card.dataset.author}`.toLowerCase();
    const sourceOk = state.source === 'all' || card.dataset.source === state.source;
    const catOk = state.cat === '全部' || card.dataset.cat === state.cat;
    const queryOk = !query || text.includes(query);
    const show = sourceOk && catOk && queryOk;
    card.hidden = !show;
    if (show) visible += 1;
  });

  empty.hidden = visible !== 0;
  updateScrollFade();
}

/** 列表还有内容未露出时，在底栏上方显示渐变遮罩。 */
function updateScrollFade() {
  const more = mktBody.scrollTop + mktBody.clientHeight < mktBody.scrollHeight - 6;
  scrollFade.classList.toggle('is-visible', body.dataset.page === 'store' && more);
}

mktBody.addEventListener('scroll', updateScrollFade, { passive: true });
window.addEventListener('resize', updateScrollFade);

searchInput?.addEventListener('input', () => {
  state.query = searchInput.value.trim();
  state.source = 'all';
  state.cat = '全部';
  syncChips();
  applyFilters();
});

document.querySelectorAll('.fchip[data-source]').forEach((chip) => {
  chip.addEventListener('click', () => {
    state.source = chip.dataset.source;
    state.cat = '全部';
    state.query = '';
    searchInput.value = '';
    syncChips();
    applyFilters();
    mktBody.scrollTop = 0;
  });
});

document.querySelectorAll('.fchip[data-cat]').forEach((chip) => {
  chip.addEventListener('click', () => {
    state.source = 'all';
    state.cat = chip.dataset.cat;
    state.query = '';
    searchInput.value = '';
    syncChips();
    applyFilters();
    mktBody.scrollTop = 0;
  });
});

const originalOrder = [...grid.children];

function sortPlugins(kind) {
  const cards = [...grid.children];
  cards.sort((a, b) => {
    if (kind === 'hot') return Number(b.dataset.installs) - Number(a.dataset.installs);
    if (kind === 'rating') return Number(b.dataset.rating) - Number(a.dataset.rating);
    return originalOrder.indexOf(a) - originalOrder.indexOf(b);
  });
  cards.forEach((card) => grid.appendChild(card));
  updateScrollFade();
}

sortSelect?.addEventListener('change', () => sortPlugins(sortSelect.value));

const previewCard = document.querySelector('.create-preview .preview-card');
const previewSizes = document.getElementById('preview-size');
const previewHint = document.querySelector('.rec-hint');
const recSizeSelect = document.getElementById('rec-size-select');

/** 创建页预览：默认 1×1 / 1×2 / 2×1，再补上当前选中的推荐尺寸。 */
function renderPreviewSizes(rec) {
  const options = DEFAULT_PREVIEW_SIZES.includes(rec) ? DEFAULT_PREVIEW_SIZES : [...DEFAULT_PREVIEW_SIZES, rec];
  previewSizes.innerHTML = options
    .map((item) => `<button type="button" data-size="${item}" class="${item === rec ? 'is-active is-rec' : ''}">${item.replace('x', '×')}</button>`)
    .join('');
  ['1x1', '1x2', '2x1', '2x2'].forEach((name) => previewCard.classList.toggle(`is-${name}`, name === rec));
  previewHint.textContent = `推荐 ${rec.replace('x', '×')}`;
}

previewSizes?.addEventListener('click', (event) => {
  const btn = event.target.closest('button[data-size]');
  if (!btn) return;
  const size = btn.dataset.size;
  previewSizes.querySelectorAll('button').forEach((item) => item.classList.toggle('is-active', item === btn));
  ['1x1', '1x2', '2x1', '2x2'].forEach((name) => previewCard.classList.toggle(`is-${name}`, name === size));
});

recSizeSelect?.addEventListener('change', () => renderPreviewSizes(recSizeSelect.value));
renderPreviewSizes(recSizeSelect?.value || '1x1');

/* ---------- 编辑器帮助浮层 ---------- */
const helpToggle = document.getElementById('help-toggle');
const helpPopover = document.getElementById('help-popover');
const copyHelp = document.getElementById('copy-help');

function setHelpOpen(open) {
  if (!helpPopover) return;
  helpPopover.hidden = !open;
  helpToggle?.classList.toggle('is-active', open);
}

helpToggle?.addEventListener('click', (event) => {
  event.stopPropagation();
  setHelpOpen(helpPopover.hidden);
});

document.addEventListener('click', (event) => {
  if (helpPopover && !helpPopover.hidden && !event.target.closest('.help-popover') && !event.target.closest('#help-toggle')) {
    setHelpOpen(false);
  }
});

copyHelp?.addEventListener('click', async (event) => {
  event.stopPropagation();
  const text = helpPopover.querySelector('.help-prompt')?.textContent || '';
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // file:// 预览环境可能拒绝剪贴板，这里只保留提示不阻断。
  }
  toast('AI 提示词已复制');
});

/* ---------- 分享与导入 ---------- *//* ---------- 分享与导入 ---------- */
document.getElementById('copy-link')?.addEventListener('click', async () => {
  const input = document.querySelector('#modal-share .copy-line input');
  try {
    await navigator.clipboard.writeText(input.value);
  } catch {
    input.select();
    document.execCommand?.('copy');
  }
  toast('分享链接已复制');
});

document.querySelectorAll('.radio-cards label').forEach((label) => {
  label.addEventListener('click', () => {
    document.querySelectorAll('.radio-cards label').forEach((item) => item.classList.toggle('is-active', item === label));
  });
});

document.getElementById('parse-btn')?.addEventListener('click', () => {
  document.getElementById('parse-result').hidden = false;
  toast('已解析插件信息');
});

document.getElementById('import-btn')?.addEventListener('click', () => openModal('import'));

/* ---------- 其它按钮演示 ---------- */

// 上传页：已发布插件直接发布新版，保存只落本地。
document.getElementById('save-upload')?.addEventListener('click', () => toast('已保存到本地'));
document.getElementById('publish-upload')?.addEventListener('click', () => {
  const stateEl = document.getElementById('upload-state');
  if (stateEl) {
    stateEl.innerHTML = '<i></i>已发布 v1.4.3';
    stateEl.classList.add('is-published');
  }
  toast('新版已发布到市场');
});

// 创建页：保存只落本地；发布直接进入市场，发布后按钮变为“发布新版”。
let published = false;
document.getElementById('save-plugin')?.addEventListener('click', () => toast('已保存到本地'));
document.getElementById('publish-plugin')?.addEventListener('click', () => {
  if (published) {
    toast('新版已发布到市场');
    return;
  }
  published = true;
  const label = document.getElementById('publish-label');
  const stateEl = document.getElementById('create-state');
  if (label) label.textContent = '发布新版';
  if (stateEl) {
    stateEl.innerHTML = '<i></i>已发布 v1.0.0';
    stateEl.classList.add('is-published');
  }
  toast('已发布到市场');
});

/* ---------- 地址参数：设计稿截图与评审直达 ---------- */
const params = new URLSearchParams(location.search);
const initialView = params.get('view');
setPage(['library', 'detail', 'create', 'upload'].includes(initialView) ? initialView : 'store');

const initialModal = params.get('modal');
if (initialModal === 'share' || initialModal === 'import') {
  if (initialModal === 'share' && body.dataset.page !== 'detail') setPage('detail');
  openModal(initialModal);
}

if (params.get('help') === '1' && body.dataset.page === 'create') setHelpOpen(true);

if (params.get('closed') === '1') closeDialog();

const focusCard = document.querySelector('.p-card[data-plugin="focus"]');
if (focusCard) updateDetailCode(focusCard.dataset.name, focusCard.dataset.desc, focusCard.dataset.version, focusCard.dataset.author);

applyFilters();
sortPlugins('hot');

// 截图或评审时可直接滚到指定分区。
const scrollTo = params.get('scroll');
if (scrollTo) {
  requestAnimationFrame(() => {
    if (scrollTo === 'bottom') {
      mktBody.scrollTop = mktBody.scrollHeight;
      updateScrollFade();
      return;
    }
    const target = document.getElementById(`section-${scrollTo}`);
    if (!target) return;
    const delta = target.getBoundingClientRect().top - mktBody.getBoundingClientRect().top;
    mktBody.scrollTop += delta - 8;
  });
}
