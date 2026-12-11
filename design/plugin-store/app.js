/* xTab 插件商城交互原型：只做界面演示，不连接真实插件、账号或后端。 */

const body = document.body;
const pages = [...document.querySelectorAll('.view')];
const viewport = document.getElementById('viewport');
const toastEl = document.getElementById('toast');
let toastTimer;

/** 顶部短暂提示，用于演示安装、复制、提交等动作。 */
function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.add('is-show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('is-show'), 1800);
}

/** 切换主内容页；商城、详情、创建、上传共用同一外壳。 */
function setPage(name) {
  const target = document.querySelector(`[data-page="${name}"]`);
  if (!target) return;
  pages.forEach((page) => page.classList.toggle('is-active', page === target));
  viewport.scrollTop = 0;
  const navName = name === 'library' ? 'library' : name === 'quick' ? '' : 'store';
  document.querySelectorAll('.side-item[data-nav]').forEach((item) => {
    item.classList.toggle('is-active', item.dataset.nav === navName);
  });
  body.dataset.view = name === 'quick' ? 'quick' : 'store';
  body.dataset.page = name;
}

/** 打开分享 / 导入弹窗，遮罩层不改变当前页面。 */
function openModal(name) {
  closeModals();
  const modal = document.getElementById(`modal-${name}`);
  if (!modal) return;
  modal.classList.add('is-open');
  const input = modal.querySelector('input:not([type=radio]):not([type=checkbox])');
  if (input && name === 'import') input.focus();
}

function closeModals() {
  document.querySelectorAll('.modal').forEach((modal) => modal.classList.remove('is-open'));
}

/* ---------- 导航 ---------- */
document.addEventListener('click', (event) => {
  const nav = event.target.closest('[data-nav]');
  if (nav) {
    const name = nav.dataset.nav;
    if (body.dataset.view === 'quick' && name !== 'quick') {
      body.dataset.view = 'store';
    }
    setPage(name);
    return;
  }

  const scroll = event.target.closest('[data-scroll]');
  if (scroll) {
    const id = `section-${scroll.dataset.scroll}`;
    if (!document.querySelector('[data-page="store"]').classList.contains('is-active')) setPage('store');
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }

  if (event.target.closest('[data-quick-close]')) {
    setPage('store');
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

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (document.querySelector('.modal.is-open')) closeModals();
    else if (body.dataset.view === 'quick') setPage('store');
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    document.getElementById('search-input')?.focus();
  }
});

/* ---------- 安装状态 ---------- */
const installed = new Set(['focus']);

/** 初始化按钮：记录原始文案，之后只在「安装 / 已添加」之间切换。 */
document.querySelectorAll('.add-btn').forEach((btn) => {
  if (btn.dataset.added === 'true') {
    btn.dataset.label = btn.dataset.label || (btn.closest('.parse-result') ? '安装' : '添加');
    btn.dataset.addedLabel = btn.closest('.parse-result') ? '已安装' : '已添加';
  } else {
    btn.dataset.label = btn.textContent.trim();
    btn.dataset.addedLabel = '已添加';
  }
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
  const label = btn.dataset.label;
  toast(added ? `已从桌面移除${label === '安装' ? '插件' : '组件'}` : `已添加到「主页」分组`);
});

/* ---------- 插件卡片与详情 ---------- */
const detailName = document.getElementById('detail-name');
const detailDesc = document.getElementById('detail-desc');
const detailIcon = document.getElementById('detail-icon');
const detailArt = document.getElementById('detail-art');
const detailStage = detailArt.querySelector('.da-stage');

/** 打开插件详情；所有卡片共用详情页，预览与元信息按卡片数据替换。 */
let currentPlugin = 'focus';

document.querySelectorAll('.p-card').forEach((card) => {
  card.addEventListener('click', (event) => {
    if (event.target.closest('.add-btn')) return;
    const { name, desc, author, version, cat, icon, tint } = card.dataset;
    currentPlugin = card.dataset.plugin;
    detailName.textContent = name;
    detailDesc.textContent = desc;
    detailIcon.className = `dh-icon tint-${tint}`;
    detailIcon.querySelector('use').setAttribute('href', `#${icon}`);

    const authorEl = document.querySelector('.dh-meta .author b');
    const authorAvatar = document.querySelector('.dh-meta .author .avatar');
    if (authorEl) authorEl.textContent = author;
    if (authorAvatar) authorAvatar.textContent = author.slice(0, 1);

    const devName = document.querySelector('.dev-head b');
    const devAvatar = document.querySelector('.dev-head .avatar');
    if (devName) devName.textContent = author;
    if (devAvatar) devAvatar.textContent = author.slice(0, 1);

    document.getElementById('info-version').textContent = version;
    document.getElementById('info-cat').textContent = cat;

    // 番茄专注使用完整计时预览，其余插件用统一的大图标占位，避免伪造界面。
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
      generic.innerHTML = `
        <span class="p-icon tint-${tint} lg"><svg><use href="#${icon}"/></svg></span>
        <b>${name}</b>
        <small>安装后在桌面查看完整界面 · 支持卡片与详情两种尺寸</small>`;
    }

    const install = document.querySelector('.dh-actions .add-btn');
    setAdded(install, installed.has(card.dataset.plugin));

    // 打开详情后默认回到「介绍」标签页。
    document.querySelectorAll('#detail-tabs button').forEach((tab) => tab.classList.toggle('is-active', tab.dataset.tab === 'intro'));
    document.querySelectorAll('.tab-panel').forEach((panel) => panel.classList.toggle('is-active', panel.dataset.panel === 'intro'));

    setPage('detail');
    viewport.scrollTop = 0;
  });
});

/* 详情页安装状态同步回卡片。 */
document.querySelector('.dh-actions .add-btn')?.addEventListener('click', (event) => {
  const btn = event.currentTarget;
  setTimeout(() => {
    const added = btn.dataset.added === 'true';
    if (added) installed.add(currentPlugin);
    else installed.delete(currentPlugin);
    document.querySelectorAll(`.p-card[data-plugin="${currentPlugin}"] .add-btn`).forEach((cardBtn) => setAdded(cardBtn, added));
  }, 0);
});

/* ---------- 详情标签页 ---------- */
document.querySelectorAll('#detail-tabs button').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('#detail-tabs button').forEach((item) => item.classList.toggle('is-active', item === tab));
    document.querySelectorAll('.tab-panel').forEach((panel) => panel.classList.toggle('is-active', panel.dataset.panel === tab.dataset.tab));
  });
});

document.querySelectorAll('[data-tab-jump]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = document.querySelector(`#detail-tabs button[data-tab="${btn.dataset.tabJump}"]`);
    tab?.click();
  });
});

/* ---------- 搜索、分类与排序 ---------- */
const searchInput = document.getElementById('search-input');
const empty = document.getElementById('search-empty');
let state = { cat: '全部', sort: 'hot', query: '' };

/** 同时过滤内置与社区卡片；分类和关键词叠加生效。 */
function applyFilters() {
  let visible = 0;
  document.querySelectorAll('.p-card:not([data-no-filter])').forEach((card) => {
    const text = `${card.dataset.name}${card.dataset.desc}${card.dataset.author}`;
    const match = (state.cat === '全部' || card.dataset.cat === state.cat) && (!state.query || text.includes(state.query));
    card.hidden = !match;
    if (match) visible += 1;
  });
  document.querySelectorAll('.b-card').forEach((card) => {
    const match = (state.cat === '全部' || card.dataset.cat === state.cat) && (!state.query || card.dataset.name.includes(state.query));
    card.hidden = !match;
    if (match) visible += 1;
  });
  empty.hidden = visible !== 0;
}

searchInput?.addEventListener('input', () => {
  state.query = searchInput.value.trim();
  applyFilters();
});

document.querySelectorAll('.cat').forEach((cat) => {
  cat.addEventListener('click', () => {
    document.querySelectorAll('.cat').forEach((item) => item.classList.toggle('is-active', item === cat));
    state.cat = cat.dataset.cat;
    applyFilters();
    if (state.cat !== '全部') document.getElementById('section-community')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
});

const grid = document.getElementById('plugin-grid');
const originalOrder = [...grid.children];

/** 按安装量、评分或默认顺序重排社区卡片。 */
function sortPlugins(kind) {
  const cards = [...grid.children];
  cards.sort((a, b) => {
    if (kind === 'hot') return Number(b.dataset.installs) - Number(a.dataset.installs);
    if (kind === 'rating') return Number(b.dataset.rating) - Number(a.dataset.rating);
    return originalOrder.indexOf(a) - originalOrder.indexOf(b);
  });
  cards.forEach((card) => grid.appendChild(card));
}

document.querySelectorAll('#sort-group button').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#sort-group button').forEach((item) => item.classList.toggle('is-active', item === btn));
    state.sort = btn.dataset.sort;
    sortPlugins(state.sort);
  });
});

/* ---------- 主题 ---------- */
const themeBtn = document.getElementById('theme-btn');
themeBtn?.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  themeBtn.querySelector('use').setAttribute('href', next === 'dark' ? '#i-sun' : '#i-moon');
});

/* ---------- 分享与导入 ---------- */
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

/* ---------- 产品动作演示 ---------- */
document.getElementById('submit-upload')?.addEventListener('click', () => toast('已提交审核，预计 1–2 个工作日'));
document.getElementById('submit-create')?.addEventListener('click', () => toast('已提交审核'));
document.querySelector('.btn-block[data-nav="store"]')?.addEventListener('click', () => setPage('store'));

/* ---------- 地址参数：用于设计稿截图与评审直达 ---------- */
const params = new URLSearchParams(location.search);
const initialView = params.get('view');
if (initialView === 'quick') {
  body.dataset.view = 'quick';
} else if (['library', 'detail', 'create', 'upload', 'store'].includes(initialView)) {
  setPage(initialView);
} else {
  setPage('store');
}

const initialModal = params.get('modal');
if (initialModal === 'share' || initialModal === 'import') {
  if (initialModal === 'share' && !document.querySelector('[data-page="detail"]').classList.contains('is-active')) setPage('detail');
  openModal(initialModal);
}

if (params.get('theme') === 'dark') {
  document.documentElement.dataset.theme = 'dark';
  themeBtn?.querySelector('use').setAttribute('href', '#i-sun');
}

applyFilters();

// 截图或评审时可直接滚到指定分区。
const scrollTo = params.get('scroll');
if (scrollTo) {
  requestAnimationFrame(() => {
    const target = document.getElementById(`section-${scrollTo}`);
    if (!target) return;
    // 以滚动容器为准计算偏移，避免页面内边距导致标题贴不到顶部。
    const delta = target.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
    viewport.scrollTop += delta - 8;
  });
}
