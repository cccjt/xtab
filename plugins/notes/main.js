// ==UserScript==
// @name 备忘录
// @description 记录备忘、搜索内容、固定到桌面与富文本编辑，内容保存在本地，同步由宿主统一管理。
// @category 效率
// @size 2x2
// @version 1.2.7
// @author 云创未来
// @require vue3
// ==/UserScript==

/* global GM_addStyle, notesStorage, GM_cloudStorage, GM_info, GM_loadLibrary, GM_onDispose, GM_onLayoutChange, GM_onViewChange, GM_openAccount, GM_openDetail, GM_readFile, GM_setSurfaces, GM_closeDetail, GM_setDetailFullscreen, GM_openPage, GM_user, Vue, root */

(() => {
  'use strict';
  const { createApp, ref, computed, watch, nextTick } = Vue;
  const storage = notesStorage;
  const storageKey = 'notes:v1';
  let disposed = false;
  let app;
  const setTimer = (fn, ms) => typeof setTimeout === 'function' ? setTimeout(fn, ms) : 0;
  const clearTimer = id => { if (typeof clearTimeout === 'function') clearTimeout(id); };
  let removeViewListener = () => {};
  let stopEditorWatch = () => {};
  let removeLayoutListener = () => {};
  let removePreferenceListener = () => {};
  let removeNotesListener = () => {};
  const view = ref(GM_info.view || 'card');
  const notes = ref([]);
  const selectedId = ref('');
  const search = ref('');
  const loading = ref(true);
  const ready = ref(false);
  const error = ref('');
  const saving = ref(false);
  const dirty = ref(false);
  const remoteAvailable = ref(false);
  // 当前 xTab 账号资料，仅用于顶部展示头像与账号；未登录或读取失败时为空。
  const account = ref(null);
  const sourceMode = ref(false);
  const confirmDelete = ref(null);
  const editor = ref(null);
  const editorHost = ref(null);
  const layout = ref({
    size: GM_info.size || '2x2', theme: GM_info.theme || 'light',
    cardBounds: GM_info.cardBounds, viewport: GM_info.viewport, cardRadius: GM_info.cardRadius ?? 16,
    cardFont: 21, cardHeight: 0, cardWidth: 0,
  });
  const fullscreen = ref(false);
  const floatHost = ref(null);
  let floatObserver;
  let lastSurfaces = '';
  let mountedId = '';
  const sourceEditor = ref(null);
  const menu = ref(null);
  const titleValue = ref('');
  const userTitles = new Set();
  let autoTitleTimer = 0;
  let revision = 0;
  let saveTask = null;
  let loadGeneration = 0;
  let preferencesReady = false;
  let preferencesDirty = false;
  let preferencesRevision = 0;
  let preferencesGeneration = 0;
  let preferencesSaveTask = null;

  // 编辑偏好只进入统一配置文档；正文及当前选中条目不属于偏好。
  async function loadPreferences() {
    const generation = ++preferencesGeneration;
    const readingRevision = preferencesRevision;
    try {
      const value = await GM_cloudStorage.getItem('preferences');
      if (disposed || generation !== preferencesGeneration) return;
      if (value != null && (typeof value !== 'object' || Array.isArray(value) || (value.sourceMode != null && typeof value.sourceMode !== 'boolean'))) {
        throw new Error('备忘录偏好格式无效，原配置未覆盖');
      }
      preferencesReady = true;
      if (readingRevision !== preferencesRevision || preferencesDirty) { void persistPreferences(); return; }
      sourceMode.value = value?.sourceMode === true;
    } catch (cause) {
      if (!disposed && generation === preferencesGeneration) {
        preferencesReady = false;
        error.value = `偏好读取失败：${cause?.message || cause}`;
      }
    }
  }

  // 串行保存用户实际切换的偏好，读取失败不以默认值覆盖原配置。
  function persistPreferences() {
    if (preferencesSaveTask || !preferencesReady || !preferencesDirty) return preferencesSaveTask;
    preferencesSaveTask = (async () => {
      while (preferencesDirty && !disposed) {
        const savingRevision = preferencesRevision;
        try {
          await GM_cloudStorage.setItem('preferences', { sourceMode: sourceMode.value });
          if (savingRevision === preferencesRevision) preferencesDirty = false;
        } catch (cause) {
          if (!disposed) error.value = `偏好保存失败：${cause?.message || cause}`;
          break;
        }
      }
    })().finally(() => { preferencesSaveTask = null; });
    return preferencesSaveTask;
  }

  // 统一把历史记录转换为普通 JSON；插件数据不依赖旧桌面的存储键。
  function normalize(value) {
    const rows = Array.isArray(value) ? value : value?.notes;
    if (value != null && !Array.isArray(rows)) throw new Error('备忘录数据格式无效，原数据未覆盖');
    const seen = new Set();
    return (rows || []).filter(row => row && row.id != null && !row.deleted).map(row => ({
      id: String(row.id), title: String(row.title || ''), content: String(row.content || ''),
      fixed: Boolean(row.fixed), ct: Number(row.ct) || Date.now(), ut: Number(row.ut) || Date.now(),
    })).filter(row => !seen.has(row.id) && seen.add(row.id));
  }

  // 串行保存每次修改；失败保留内存草稿，下一次编辑或手动重试继续保存。
  function persist() {
    if (saveTask || !ready.value || !dirty.value) return saveTask;
    saving.value = true;
    saveTask = (async () => {
      while (dirty.value && !disposed) {
        // 编辑器先插入临时 blob 地址；它不能跨页面恢复，须等待图片转成数据地址。
        if (notes.value.some(row => /(?:\]\(|src=["'])blob:/i.test(row.content))) break;
        const savingRevision = revision;
        const snapshot = JSON.parse(JSON.stringify({ version: 1, notes: notes.value }));
        try {
          await storage.setItem(storageKey, snapshot);
          if (disposed) return;
          error.value = '';
          if (savingRevision === revision) dirty.value = false;
        } catch (cause) {
          if (!disposed) error.value = `保存失败：${cause?.message || cause}，草稿仍保留在当前页面`;
          break;
        }
      }
    })().finally(() => { saving.value = false; saveTask = null; });
    return saveTask;
  }

  // 读取失败时禁用写入，避免将空列表误保存覆盖已有记录。
  async function load({ background = false } = {}) {
    const generation = ++loadGeneration;
    const readingRevision = revision;
    if (!background) loading.value = true;
    try {
      const value = await storage.getItem(storageKey);
      if (disposed || generation !== loadGeneration) return;
      if (ready.value && (readingRevision !== revision || dirty.value || saving.value)) { remoteAvailable.value = true; return; }
      const nextNotes = normalize(value);
      const changed = JSON.stringify(nextNotes) !== JSON.stringify(notes.value);
      if (changed) notes.value = nextNotes;
      dirty.value = false;
      ready.value = true;
      remoteAvailable.value = false;
      error.value = '';
      if (!notes.value.some(row => row.id === selectedId.value)) selectedId.value = notes.value[0]?.id || '';
      if (background && changed) { syncTitleField(); await renderEditor(); void updateSurfaces(); }
    } catch (cause) {
      if (!disposed && generation === loadGeneration) error.value = `读取失败：${cause?.message || cause}`;
    } finally {
      if (!disposed && generation === loadGeneration) loading.value = false;
    }
  }

  const ordered = computed(() => [...notes.value].sort((a, b) => Number(b.fixed) - Number(a.fixed) || b.ut - a.ut));
  const filtered = computed(() => {
    const query = search.value.trim().toLocaleLowerCase();
    return ordered.value.filter(row => !query || `${row.title}\n${row.content}`.toLocaleLowerCase().includes(query));
  });
  const active = computed(() => notes.value.find(row => row.id === selectedId.value) || null);
  const fixedRows = computed(() => ordered.value.filter(row => row.fixed));
  // 没有头像时使用账号首字符作为占位头像。
  const accountInitial = computed(() => {
    const name = String(account.value?.name || '').trim();
    return Array.from(name)[0] || '云';
  });
  // 旧版卡片内容模板由真实网格尺寸决定，标题在高度不足时隐藏。
  const cardContentSize = computed(() => {
    const match = /^([1-9]\d{0,2})x([1-9]\d{0,2})$/i.exec(layout.value.size || '')
    const h = Number(match?.[1] || 2), w = Number(match?.[2] || 2)
    return h === 1 ? (w === 1 ? '1x1' : '1x2') : w === 1 ? '2x1' : w >= 4 ? '2x4' : '2x2'
  });
  const cardScale = computed(() => {
    const height = layout.value.cardHeight
    return height > 0 ? height / Math.min(layout.value.cardWidth || height, height) : 1
  });

  // 旧版从正文提取 6 个有效字符作为无标题摘要。
  function extractTitle(content) {
    let text = String(content || '')
    text = text.replace(/!\[[^\]]*]\([^)]*\)/g, ' ').replace(/!\[[^\]]*]?/g, ' ')
    text = text.replace(/\[([^\]]*)]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/gi, ' ')
    text = text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, ' ')
    text = text.replace(/^#{1,6}\s+/gm, '').replace(/^>\s?/gm, '').replace(/^\s*[-*+]\s+/gm, '').replace(/^\s*\d+\.\s+/gm, '')
    text = text.replace(/^\s*[-*_]{3,}\s*$/gm, ' ').replace(/[*_~#>|\\]+/g, '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
    let result = ''
    for (const char of text) {
      let ok = false
      try { ok = new RegExp('\\p{L}|\\p{N}', 'u').test(char) } catch { ok = /[0-9A-Za-z\u3400-\u9FFF\uF900-\uFAFF]/.test(char) }
      if (ok) result += char
    }
    return result.slice(0, 6)
  }
  function title(row) {
    const explicit = String(row?.title || '').trim()
    if (explicit) return explicit
    return extractTitle(row?.content) || '无标题'
  }
  // dayjs 兼容的日期格式化与相对时间，用于还原旧版列表和固定便签。
  function pad(value) { return String(value).padStart(2, '0') }
  function formatDate(value, pattern) {
    const date = new Date(Number(value) || 0)
    if (!Number.isFinite(date.getTime())) return ''
    const map = {
      'YYYY/M/D HH:mm': `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`,
      'YYYY-M-D HH:mm:ss': `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`,
      'YYYY-MM-DD HH:mm:ss': `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`,
    }
    return map[pattern] || ''
  }
  function fromNow(value) {
    const seconds = Math.round(Math.abs(Date.now() - Number(value)) / 1000)
    if (seconds <= 44) return 'a few seconds ago'
    if (seconds <= 89) return 'a minute ago'
    if (seconds <= 44 * 60) return Math.round(seconds / 60) + ' minutes ago'
    if (seconds <= 89 * 60) return 'an hour ago'
    if (seconds <= 21 * 3600) return Math.round(seconds / 3600) + ' hours ago'
    if (seconds <= 35 * 3600) return 'a day ago'
    if (seconds <= 25 * 24 * 3600) return Math.round(seconds / (24 * 3600)) + ' days ago'
    if (seconds <= 45 * 24 * 3600) return 'a month ago'
    if (seconds <= 319 * 24 * 3600) return Math.round(seconds / (30 * 24 * 3600)) + ' months ago'
    if (seconds <= 547 * 24 * 3600) return 'a year ago'
    return Math.round(seconds / (365 * 24 * 3600)) + ' years ago'
  }
  function changed(row) {
    row.ut = Date.now(); revision++; dirty.value = true; void persist();
  }
  function updateTitle(input) {
    if (!active.value) return
    const value = input && typeof input === 'object' && input.target ? input.target.value : String(input ?? '')
    const row = active.value
    titleValue.value = value
    row.title = value
    if (String(value || '').trim()) userTitles.add(row.id)
    else userTitles.delete(row.id)
    changed(row)
  }
  function onTitleInput(value) { updateTitle(value) }
  function updateSource(event) {
    if (!active.value) return
    const value = event?.target ? event.target.value : String(event ?? '')
    active.value.content = value
    changed(active.value)
    scheduleAutoTitle()
  }
  function syncTitleField() {
    const row = active.value
    if (!row) { titleValue.value = ''; return }
    if (String(row.title || '').trim()) userTitles.add(row.id)
    if (!String(row.title || '').trim() && !userTitles.has(row.id)) {
      const auto = extractTitle(row.content)
      if (auto) { row.title = auto; titleValue.value = auto; return }
    }
    titleValue.value = row.title || ''
  }
  // 约 180ms 后从正文提取标题，用户手动填过标题的条目不覆盖。
  function scheduleAutoTitle() {
    clearTimer(autoTitleTimer)
    if (!active.value) return
    const id = active.value.id
    autoTitleTimer = setTimer(() => {
      if (disposed) return
      const row = notes.value.find(item => item.id === id)
      if (!row || userTitles.has(id)) return
      const auto = extractTitle(row.content)
      if (!auto) {
        if (String(row.content || '').trim() || row.title || titleValue.value) return
        if (row.title === '' && titleValue.value === '') return
        row.title = ''; titleValue.value = ''; changed(row); return
      }
      if (row.title === auto && titleValue.value === auto) return
      row.title = auto; titleValue.value = auto; changed(row)
    }, 180)
  }
  // 富文本编辑器在详情与固定便签共用同一份原版 Tiptap。
  async function renderEditor() {
    await nextTick();
    if (disposed) return;
    if (view.value === 'card' || !active.value || !editorHost.value) {
      editor.value?.destroy(); editor.value = null; mountedId = ''; return;
    }
    if (!editor.value) {
      const id = active.value.id;
      editor.value = globalThis.xtabNotesEditor.mount(editorHost.value, active.value.content, value => {
        const row = notes.value.find(note => note.id === id);
        if (!row || disposed || row.content === value) return;
        row.content = value; changed(row); scheduleAutoTitle();
      });
      mountedId = id;
    } else if (mountedId !== active.value.id) {
      // 不让旧条目的异步更新写入新条目。
      editor.value.destroy(); editor.value = null; mountedId = '';
      await renderEditor();
    } else editor.value.setContent(active.value.content);
  }
  async function select(row) { selectedId.value = row.id; menu.value = null; await renderEditor(); }
  async function addNote() {
    if (!ready.value) return;
    const now = Date.now();
    const row = { id: crypto.randomUUID(), title: '', content: '', fixed: false, ct: now, ut: now };
    notes.value.push(row); search.value = ''; selectedId.value = row.id; titleValue.value = ''; changed(row);
    await renderEditor(); (sourceMode.value ? sourceEditor.value : editor.value)?.focus();
  }
  function pin(row) { row.fixed = !row.fixed; changed(row); void updateSurfaces(); }
  function askRemove(row) { confirmDelete.value = row }
  function removeNote() {
    const id = confirmDelete.value?.id;
    if (!id) return;
    userTitles.delete(String(id))
    notes.value = notes.value.filter(row => row.id !== id);
    if (selectedId.value === id) selectedId.value = ordered.value[0]?.id || '';
    confirmDelete.value = null; revision++; dirty.value = true; void persist(); syncTitleField(); void renderEditor();
  }
  async function toggleSource() {
    if (!sourceMode.value && editor.value && active.value) {
      const value = editor.value.getMarkdown();
      if (typeof value === 'string' && value !== active.value.content) { active.value.content = value; changed(active.value); }
    }
    sourceMode.value = !sourceMode.value;
    preferencesRevision++; preferencesDirty = true;
    if (preferencesReady) void persistPreferences();
    else void loadPreferences();
    await nextTick();
    if (sourceMode.value) sourceEditor.value?.focus();
    else { if (active.value) editor.value?.setContent(active.value.content); editor.value?.focus(); }
  }
  async function openDetail() {
    // 详情弹窗宽高较原版各增大 10%（1000×602 → 1100×662），内部布局随容器自适应。
    try { await GM_openDetail({ width: 1100, height: 662, header: false, radius: 20, frame: true }); } catch (cause) { error.value = String(cause?.message || cause); }
  }
  function closeDetail() { if (typeof GM_closeDetail === 'function') GM_closeDetail() }
  function openWindow() {
    if (typeof GM_openPage === 'function') { try { GM_openPage('') } catch { /* 忽略独立页打开失败。 */ } }
  }
  // 读取当前 xTab 登录账号；登录或切换账号后组件会重新运行，读取一次即可。
  async function loadAccount() {
    if (typeof GM_user !== 'function') { account.value = null; return; }
    try {
      const value = await GM_user();
      if (disposed) return;
      const source = value && typeof value === 'object' ? value : null;
      account.value = source ? {
        id: String(source.id ?? ''),
        name: String(source.name || '').trim() || '云创未来用户',
        avatar: typeof source.avatar === 'string' ? source.avatar : '',
      } : null;
    } catch {
      // 读取失败按未登录展示，不阻断备忘录本体加载。
      if (!disposed) account.value = null;
    }
  }
  // 点击顶部账号或本地保存状态打开登录/账号面板。
  function openAccount() {
    if (typeof GM_openAccount !== 'function') return;
    try { void Promise.resolve(GM_openAccount()).catch(() => {}); } catch { /* 忽略账号面板打开失败。 */ }
  }
  function focusEditor() { (sourceMode.value ? sourceEditor.value : editor.value)?.focus() }
  function onTitleKeydown(event) {
    if (!event || event.altKey || event.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter') { event.preventDefault?.(); focusEditor() }
  }

  // 所见即所得和 Markdown 源码共用原版格式菜单及快捷键。
  const formats = [
    ['bold','加粗','Ctrl+B','toggleBold'],['italic','斜体','Ctrl+I','toggleItalic'],['strike','删除线','Ctrl+Shift+X','toggleStrike'],['code','行内代码','Ctrl+E','toggleCode'],
    ['h1','一级标题','Ctrl+1','toggleHeading',{level:1}],['h2','二级标题','Ctrl+2','toggleHeading',{level:2}],['h3','三级标题','Ctrl+3','toggleHeading',{level:3}],
    ['bullet','无序列表','Ctrl+Shift+8','toggleBulletList'],['ordered','有序列表','Ctrl+Shift+7','toggleOrderedList'],['quote','引用','Ctrl+Shift+Q','toggleBlockquote']
  ];
  async function format(action) {
    menu.value = null; const item = formats.find(row => row[0] === action);
    if (!item || !active.value) return;
    if (!sourceMode.value) { editor.value?.applyFormat(item[3], item[4]); return; }
    const field = sourceEditor.value; if (!field) return;
    const text = active.value.content, start = field.selectionStart, end = field.selectionEnd;
    const marker = {bold:'**',italic:'*',strike:'~~',code:'`'}[action]; let result, from, to;
    if (marker) { result = text.slice(0,start)+marker+text.slice(start,end)+marker+text.slice(end); from=start+marker.length; to=end+marker.length; }
    else { const left=start===0?0:text.lastIndexOf('\n',start-1)+1, idx=text.indexOf('\n',Math.max(start,end-1)), right=idx<0?text.length:idx;
      const prefix={h1:'# ',h2:'## ',h3:'### ',bullet:'- ',ordered:'1. ',quote:'> '}[action]; if (!prefix) return;
      const lines=text.slice(left,right).split('\n').map(line=>prefix+line).join('\n');result=text.slice(0,left)+lines+text.slice(right);from=left;to=left+lines.length;
    }
    active.value.content=result;changed(active.value);await nextTick();field.focus();field.setSelectionRange(from,to);
  }
  function context(event) {
    event.preventDefault(); event.stopPropagation();
    const width = typeof innerWidth === 'number' ? innerWidth : (root.clientWidth || 800)
    const height = typeof innerHeight === 'number' ? innerHeight : (root.clientHeight || 600)
    menu.value = { x: Math.max(8, Math.min(event.clientX, width - 242)), y: Math.max(8, Math.min(event.clientY, height - 350)) };
  }
  function keydown(event) {
    // 弹层优先处理 Esc，避免事件继续冒泡到宿主关闭整个详情。
    if (event.key === 'Escape' && (menu.value || confirmDelete.value)) { event.preventDefault(); event.stopPropagation(); if (menu.value) menu.value = null; else confirmDelete.value = null; return; }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void persist(); return; }
    if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return;
    const key=event.key.toLowerCase(), action=event.shiftKey?({x:'strike','8':'bullet','*':'bullet','7':'ordered','&':'ordered',q:'quote'}[key]):({b:'bold',i:'italic',e:'code','1':'h1','2':'h2','3':'h3'}[key]);
    if (action) { event.preventDefault(); event.stopPropagation(); void format(action); }
  }

  // 浮动区域只覆盖便签本身，其余桌面保持可点击。
  async function updateSurfaces() {
    await nextTick();
    if (disposed) return;
    const count = notes.value.filter(row => row.fixed).length;
    if (view.value !== 'card' || !count) { if (lastSurfaces !== '[]') { lastSurfaces = '[]'; GM_setSurfaces([]); } return; }
    const available = Math.max(1, (layout.value.viewport?.height || 800) - 129);
    const host = floatHost.value;
    const height = Math.min(available, host?.scrollHeight || host?.offsetHeight || count * 110);
    const rectangles = [{ x: 90, y: 90, width: 210, height }], key = JSON.stringify(rectangles);
    if (key !== lastSurfaces) { lastSurfaces = key; GM_setSurfaces(rectangles); }
    if (host && typeof ResizeObserver !== 'undefined') {
      floatObserver ||= new ResizeObserver(() => { void updateSurfaces(); });
      floatObserver.observe(host);
    }
  }
  async function openFixed(row) {
    const selection = typeof window !== 'undefined' ? window.getSelection?.()?.toString?.() : ''
    if (selection) return
    selectedId.value = row.id;
    await openDetail();
  }
  async function toggleFullscreen() {
    const next = !fullscreen.value
    if (typeof GM_setDetailFullscreen === 'function') await GM_setDetailFullscreen(next)
    fullscreen.value = next
  }
  const FixedEditor = { props: ['row'], setup(props) {
    const host = ref(null); let instance;
    Vue.onMounted(() => {
      instance = globalThis.xtabNotesEditor.mount(host.value, props.row.content, value => {
        if (!disposed && props.row.content !== value) { props.row.content = value; changed(props.row); }
      }, { class: 'notes-fixed-editor w-full is-editing' });
    });
    Vue.watch(() => props.row.content, value => instance?.setContent(value));
    Vue.onUnmounted(() => instance?.destroy());
    return () => Vue.h('div', { ref: host, style: { display: 'contents' }, onClick: event => event.stopPropagation() });
  }};

  // Tabler / Element Plus 图标沿用旧版路径，尽量保持 SVG 结构一致。
  const createIcon = (name, paths, kind = 'outline') => ({
    props: { size: { default: 24 }, strokeWidth: { default: 2 }, color: { default: '' } },
    setup(props) {
      return () => Vue.h('svg', {
        xmlns: 'http://www.w3.org/2000/svg', width: props.size, height: props.size, viewBox: '0 0 24 24',
        fill: kind === 'filled' ? 'currentColor' : 'none', stroke: kind === 'filled' ? 'none' : (props.color || 'currentColor'),
        ...(props.color ? { color: props.color } : {}),
        ...(kind === 'filled' ? {} : { 'stroke-width': props.strokeWidth }), 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        class: ['tabler-icon', 'tabler-icon-' + name],
      }, paths.map(([tag, attrs]) => Vue.h(tag, attrs)))
    },
  })
  const IconPlus = createIcon('plus', [['path', { d: 'M12 5l0 14' }], ['path', { d: 'M5 12l14 0' }]])
  const IconTrashX = createIcon('trash-x', [
    ['path', { d: 'M4 7h16' }], ['path', { d: 'M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12' }],
    ['path', { d: 'M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3' }], ['path', { d: 'M10 12l4 4m0 -4l-4 4' }],
  ])
  const IconPin = createIcon('pin', [
    ['path', { d: 'M15 4.5l-4 4l-4 1.5l-1.5 1.5l7 7l1.5 -1.5l1.5 -4l4 -4' }],
    ['path', { d: 'M9 15l-4.5 4.5' }], ['path', { d: 'M14.5 4l5.5 5.5' }],
  ])
  const IconPinnedOff = createIcon('pinned-off', [
    ['path', { d: 'M3 3l18 18' }],
    ['path', { d: 'M15 4.5l-3.249 3.249m-2.57 1.433l-2.181 .818l-1.5 1.5l7 7l1.5 -1.5l.82 -2.186m1.43 -2.563l3.25 -3.251' }],
    ['path', { d: 'M9 15l-4.5 4.5' }], ['path', { d: 'M14.5 4l5.5 5.5' }],
  ])
  const IconMaximize = createIcon('maximize', [
    ['path', { d: 'M4 8v-2a2 2 0 0 1 2 -2h2' }], ['path', { d: 'M4 16v2a2 2 0 0 0 2 2h2' }],
    ['path', { d: 'M16 4h2a2 2 0 0 1 2 2v2' }], ['path', { d: 'M16 20h2a2 2 0 0 0 2 -2v-2' }],
  ])
  const IconMinimize = createIcon('minimize', [
    ['path', { d: 'M15 19v-2a2 2 0 0 1 2 -2h2' }], ['path', { d: 'M15 5v2a2 2 0 0 0 2 2h2' }],
    ['path', { d: 'M5 15h2a2 2 0 0 1 2 2v2' }], ['path', { d: 'M5 9h2a2 2 0 0 0 2 -2v-2' }],
  ])
  const IconExternalLink = createIcon('external-link', [
    ['path', { d: 'M12 6h-6a2 2 0 0 0 -2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-6' }],
    ['path', { d: 'M11 13l9 -9' }], ['path', { d: 'M15 4h5v5' }],
  ])
  const IconX = createIcon('x', [['path', { d: 'M18 6l-12 12' }], ['path', { d: 'M6 6l12 12' }]])
  const IconCloudOff = createIcon('cloud-off', [
    ['path', { d: 'M3 3l18 18' }],
    ['path', { d: 'M7.5 7.5A5 5 0 0 0 7 17h9.5' }],
    ['path', { d: 'M10 5.2a5 5 0 0 1 7.6 3.3a4 4 0 0 1 3.1 4.9' }],
  ])
  const IconNotes = createIcon('notes', [
    ['path', { d: 'M5 5a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2l0 -14' }],
    ['path', { d: 'M9 7l6 0' }], ['path', { d: 'M9 11l6 0' }], ['path', { d: 'M9 15l4 0' }],
  ])
  const IconWarningFilled = { setup() { return () => Vue.h('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 1024 1024' }, [Vue.h('path', { fill: 'currentColor', d: 'M512 64a448 448 0 1 1 0 896 448 448 0 0 1 0-896m0 192a58.43 58.43 0 0 0-58.24 63.744l23.36 256.384a35.072 35.072 0 0 0 69.76 0l23.296-256.384A58.43 58.43 0 0 0 512 256m0 512a51.2 51.2 0 1 0 0-102.4 51.2 51.2 0 0 0 0 102.4' })]) } }
  const IconClose = { setup() { return () => Vue.h('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 1024 1024' }, [Vue.h('path', { fill: 'currentColor', d: 'M764.288 214.592 512 466.88 259.712 214.592a31.936 31.936 0 0 0-45.12 45.12L466.752 512 214.528 764.224a31.936 31.936 0 1 0 45.12 45.184L512 557.184l252.288 252.288a31.936 31.936 0 0 0 45.12-45.12L557.12 512.064l252.288-252.352a31.936 31.936 0 1 0-45.12-45.184z' })]) } }

  const ElIcon = {
    props: { size: { default: '' }, color: { default: '' } },
    setup(props, { slots }) {
      return () => Vue.h('i', { class: 'el-icon', style: { ...(props.size ? { fontSize: props.size + 'px' } : {}), ...(props.color ? { '--color': props.color } : {}) } }, slots.default?.())
    },
  }
  const ElScrollbar = {
    setup(_, { slots }) {
      return () => Vue.h('div', { class: 'el-scrollbar' }, [
        Vue.h('div', { class: 'el-scrollbar__wrap el-scrollbar__wrap--hidden-default' }, [Vue.h('div', { class: 'el-scrollbar__view' }, slots.default?.())]),
        Vue.h('div', { class: 'el-scrollbar__bar is-horizontal', style: { display: 'none' } }, [Vue.h('div', { class: 'el-scrollbar__thumb' })]),
        Vue.h('div', { class: 'el-scrollbar__bar is-vertical', style: { display: 'none' } }, [Vue.h('div', { class: 'el-scrollbar__thumb' })]),
      ])
    },
  }
  const ClearIcon = { setup() { return () => Vue.h('svg', { xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 1024 1024' }, [
    Vue.h('path', { fill: 'currentColor', d: 'm466.752 512-90.496-90.496a32 32 0 0 1 45.248-45.248L512 466.752l90.496-90.496a32 32 0 1 1 45.248 45.248L557.248 512l90.496 90.496a32 32 0 1 1-45.248 45.248L512 557.248l-90.496 90.496a32 32 0 0 1-45.248-45.248z' }),
    Vue.h('path', { fill: 'currentColor', d: 'M512 896a384 384 0 1 0 0-768 384 384 0 0 0 0 768m0 64a448 448 0 1 1 0-896 448 448 0 0 1 0 896' }),
  ]) } }
  const ElInput = {
    props: { modelValue: { default: '' }, placeholder: { default: '' }, size: { default: '' }, clearable: Boolean },
    emits: ['update:modelValue', 'input', 'blur', 'focus', 'keydown'],
    setup(props, { emit, slots, attrs }) {
      return () => Vue.h('div', { class: ['el-input', props.size === 'small' ? 'el-input--small' : '', slots.prefix ? 'el-input--prefix' : '', props.clearable ? 'el-input--suffix' : ''] }, [
        Vue.h('div', { class: 'el-input__wrapper' }, [
          slots.prefix ? Vue.h('span', { class: 'el-input__prefix' }, [Vue.h('span', { class: 'el-input__prefix-inner' }, slots.prefix())]) : null,
          Vue.h('input', {
            class: 'el-input__inner', type: 'text', autocomplete: 'off', placeholder: props.placeholder, value: props.modelValue ?? '',
            onInput: event => { emit('update:modelValue', event.target.value); emit('input', event) },
            onBlur: event => emit('blur', event), onFocus: event => emit('focus', event), onKeydown: event => emit('keydown', event),
          }),
          props.clearable ? Vue.h('span', { class: 'el-input__suffix' }, [Vue.h('span', { class: 'el-input__suffix-inner' }, [
            Vue.h('i', { class: 'el-icon el-input__icon el-input__clear', style: { visibility: props.modelValue ? 'visible' : 'hidden' }, onClick: event => {
              event.stopPropagation(); emit('update:modelValue', ''); emit('input', { target: { value: '' } })
            } }, [Vue.h(ClearIcon)]),
          ])]) : null,
        ]),
      ])
    },
  }

  // 经压缩后的图片保存在备忘录内容中，超限时拒绝并提示，不虚构服务器上传。
  globalThis.xtabNotesUpload = file => new Promise((resolve, reject) => {
    if (!file || file.size > 512 * 1024) { reject(Error('图片超过 512 KB，请压缩后重试')); return; }
    const reader = new FileReader();
    reader.onerror = () => reject(Error('读取图片失败'));
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(Error('读取图片失败'));
    reader.readAsDataURL(file);
  });

  // 旧版主题变量挂在根元素上，保证 body 上的 Element Plus 变量也能取到主题色。
  function syncDocumentTheme() {
    const html = typeof document !== 'undefined' ? document.documentElement : null
    if (!html?.classList) return
    const dark = layout.value.theme === 'dark'
    html.classList.toggle('dark', dark)
    html.classList.toggle('light', !dark)
  }
  function updateCardMetrics() {
    const bounds = layout.value.cardBounds
    let width = bounds?.width, height = bounds?.height
    if (!(width > 0 && height > 0)) { width = root?.clientWidth; height = root?.clientHeight }
    if (!(width > 0 && height > 0)) return
    layout.value.cardWidth = width
    layout.value.cardHeight = height
    layout.value.cardFont = Math.max(19, Math.floor(Math.min(width, height) / 7))
  }
  updateCardMetrics()
  syncDocumentTheme()

  // 顶部账号区域样式内联在脚本中，保证仅更新云端源码时也能生效。
  const ACCOUNT_STYLE = `
/* 弹层自身限高并内部滚动；菜单坐标随视口缩小自动回夹。 */
.xtab-notes-menu{box-sizing:border-box;max-width:calc(100vw - 16px);--menu-top:clamp(8px,var(--menu-y),max(8px,calc(100dvh - 350px)));left:clamp(8px,var(--menu-x),max(8px,calc(100vw - 242px)));top:var(--menu-top);max-height:calc(100dvh - var(--menu-top) - 8px);overscroll-behavior:contain}
.el-overlay-message-box .el-message-box{max-height:calc(100dvh - 32px);overflow:auto;overscroll-behavior:contain}
.notes-account{display:flex;align-items:center;gap:8px;margin-left:auto;margin-right:88px;min-width:0;max-width:220px;height:32px;padding:0 8px;border-radius:16px;color:var(--d-label);font-size:13px;line-height:18px;cursor:pointer;transition:background-color .2s}
.notes-account:hover{background:rgba(var(--alpha-color),.06)}
.notes-account.is-guest{color:var(--d-label-2)}
.notes-account-avatar{display:flex;align-items:center;justify-content:center;flex:0 0 24px;width:24px;height:24px;border-radius:50%;overflow:hidden;object-fit:cover;background:var(--primary-color);color:#fff;font-size:12px;font-weight:600;line-height:24px}
.notes-account-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.notes-account .notes-account-guest-icon{flex:0 0 auto;color:var(--d-label-2)}
`;

  // 资源以包内文件读取，卡片和详情共享同一应用及同一份状态。
  async function start() {
    void loadAccount();
    try {
      const [css, editorCss, utilities] = await Promise.all([
        GM_readFile(['assets', 'style.css'].join('/'), { mode: 'text' }),
        GM_readFile(['assets', 'editor.css'].join('/'), { mode: 'text' }),
        GM_readFile(['assets', 'editor-utilities.css'].join('/'), { mode: 'text' }),
        GM_loadLibrary(['assets', 'editor.js'].join('/')),
      ]);
      if (disposed) return;
      GM_addStyle(css + '\n' + utilities + '\n' + editorCss + '\n' + ACCOUNT_STYLE);
      const components = {
        FixedEditor, ElIcon, ElScrollbar, ElInput, ClearIcon, IconPlus, IconTrashX, IconPin, IconPinnedOff, IconMaximize,
        IconMinimize, IconExternalLink, IconX, IconCloudOff, IconNotes, IconWarningFilled, IconClose,
      }
      const appOptions = {
        components,
        setup: () => ({
          view, notes, ordered, filtered, active, fixedRows, selectedId, search, loading, ready, error, dirty, saving, remoteAvailable,
          account, accountInitial, sourceMode, confirmDelete, editor, editorHost, sourceEditor, menu, layout, fullscreen, floatHost, titleValue, formats,
          cardContentSize, title, formatDate, fromNow, select, addNote, pin, askRemove, removeNote, updateTitle, onTitleInput,
          updateSource, toggleSource, openDetail, closeDetail, openWindow, openFixed, openAccount, toggleFullscreen, format, context, keydown,
          focusEditor, onTitleKeydown, persist, load, menuClose: () => { menu.value = null },
        }),
        template: `
          <section v-if="view === 'card'" :class="layout.theme === 'dark' ? 'dark' : 'light'" style="width:100%;height:100%">
            <section class="xtab-xtab-notes" role="button" tabindex="0" aria-label="打开备忘录" :style="{'--icon-radius': (layout.cardRadius || 16) + 'px', width:'100%', height:'100%', overflow:'hidden', borderRadius:'inherit', cursor:'pointer'}" @click.stop="openDetail" @keydown.enter.prevent="openDetail" @keydown.space.prevent="openDetail">
              <div class="d-watch-resize size-full w-full" :style="{ fontSize: (layout.cardFont || 19) + 'px' }">
                <div :class="['notes-icon', 'icon-' + cardContentSize]">
                  <div class="notes-icon-top d-flex-center">备忘录</div>
                  <ul class="notes-icon-content">
                    <template v-if="ordered.length"><li v-for="row in ordered.slice(0, 3)" :key="row.id" class="bb d-flex-y"><span class="d-elip" v-show="(layout.cardHeight || 999) >= 80">{{ row.title || '无标题' }}</span></li></template>
                    <template v-else><li v-for="index in 3" :key="index" class="bb"></li></template>
                  </ul>
                </div>
              </div>
            </section>
            <teleport to="body">
              <ul ref="floatHost" class="d-scrollbar-hide pointer-events-none absolute top-[90px] left-[90px] z-[2] w-[210px] max-h-[calc(100vh-129px)] overflow-x-hidden overflow-y-auto perspective-[500px]">
                <li v-for="row in fixedRows" :key="row.id" :data-note-id="row.id" class="pointer-events-auto relative mb-2.5 w-full">
                  <div class="group relative cursor-pointer rounded-xl px-3 py-2 text-left text-[13px] break-all bg-[rgba(var(--alpha-bg),0.46)] text-(--d-label) backdrop-blur-[10px] transition duration-[250ms] hover:transform-[rotateX(3deg)_rotateY(-3deg)]" @click="openFixed(row)">
                    <span v-if="row.title" class="mb-1 block truncate font-bold">{{ row.title }}</span>
                    <fixed-editor :row="row" />
                    <time class="inline text-xs text-(--d-label-2)">{{ fromNow(row.ut) }}</time>
                    <button type="button" class="absolute top-1.5 right-2.5 cursor-pointer appearance-none border-0 bg-transparent p-0 text-inherit opacity-0 transition-opacity duration-200 group-hover:opacity-100 hover:text-(--primary-color)" title="取消固定" @click.stop="pin(row)"><IconPinnedOff class="size-[18px]" /></button>
                  </div>
                </li>
              </ul>
            </teleport>
          </section>
          <div v-else class="xtab-notes-detail" :class="layout.theme === 'dark' ? 'dark' : 'light'" style="position:relative;width:100%;height:100%;overflow:hidden" @click="menuClose" @keydown="keydown">
            <div class="d-dialog-header">
              <div class="d-dialog-tool is-win">
                <span class="open-in-newwindow" title="新窗口打开" @click="openWindow"><i class="d-icon f13"><IconExternalLink :size="24" :stroke-width="3" /></i></span>
                <span class="toggle-fullscreen" title="放大/缩小" @click="toggleFullscreen"><i class="d-icon f14"><IconMaximize v-if="!fullscreen" :size="24" :stroke-width="3" /><IconMinimize v-else :size="24" :stroke-width="3" /></i></span>
                <span class="close-window" title="关闭" @click="closeDetail"><i class="d-icon f14"><IconX :size="24" :stroke-width="3" /></i></span>
              </div>
              <div class="d-dialog-title"></div>
            </div>
            <div class="notes-wrap app-notes relative flex h-full flex-col overflow-hidden d-bg-page text-(--d-label)">
              <header class="app-header d-bg-panel relative flex shrink-0 items-center px-2 border-b border-(--d-card-border-color)" style="height: 52px">
                <div class="flex min-w-0 items-center">
                  <div class="app-header-logo mr-3 flex size-9 shrink-0 items-center justify-center overflow-hidden">
                    <div class="flex size-full items-center justify-center bg-[#ffa403]"><IconNotes :size="22" :stroke-width="2" color="#fff" /></div>
                  </div>
                  <div class="min-w-0"><h1 class="d-label m-0 text-[20px] font-semibold leading-6">备忘录</h1></div>
                </div>
                <div class="notes-account" :class="{ 'is-guest': !account }" role="button" tabindex="0" :title="account ? '打开账号面板' : '打开登录与账号设置'" @click.stop="openAccount" @keydown.enter.prevent.stop="openAccount" @keydown.space.prevent.stop="openAccount">
                  <template v-if="account">
                    <img v-if="account.avatar" class="notes-account-avatar" :src="account.avatar" alt="账号头像" />
                    <span v-else class="notes-account-avatar" aria-hidden="true">{{ accountInitial }}</span>
                    <span class="notes-account-name">{{ account.name }}</span>
                  </template>
                  <template v-else>
                    <IconCloudOff class="notes-account-guest-icon" :size="16" :stroke-width="2" />
                    <span class="notes-account-name">本地保存</span>
                  </template>
                </div>
              </header>
              <div class="notes-body relative flex min-h-0 flex-1 d-bg-panel">
                <aside class="notes-aside notes-tabs flex w-[200px] min-h-0 shrink-0 flex-col overflow-hidden d-bg-panel" style="border-right: 1px solid var(--d-card-border-color)">
                  <div class="notes-search flex shrink-0 items-center gap-2 px-2 pt-2 pb-2">
                    <ElInput class="min-w-0 flex-1" size="small" clearable :model-value="search" placeholder="search" @update:model-value="v => search = v" />
                    <button type="button" class="notes-add notes-add-inline d-flex-center size-7 shrink-0" title="新增备忘录" :disabled="!ready || loading" @click="addNote"><ElIcon :size="16"><IconPlus :stroke-width="2.6" /></ElIcon></button>
                  </div>
                  <ElScrollbar v-if="filtered.length" class="notes-tabs-body min-h-0 flex-1 overflow-hidden px-2 pb-2">
                    <ul class="notes-tabs-list">
                      <li v-for="row in filtered" :key="row.id" :data-note-id="row.id" :class="['notes-tabs-item', 'd-elip', 'px-2', 'py-3', { active: active && active.id === row.id }]" @click="select(row)">
                        <h4 class="f14 b d-elip">{{ title(row) }}</h4>
                        <time class="f12 d-inline d-label-2">{{ formatDate(row.ut, 'YYYY/M/D HH:mm') }}</time>
                        <span class="notes-del" title="删除备忘录" @click.stop="askRemove(row)"><ElIcon :size="18"><IconTrashX /></ElIcon></span>
                        <span class="notes-del fixed" :title="row.fixed ? '取消固定' : '固定到桌面'" @click.stop="pin(row)"><ElIcon :size="18"><IconPinnedOff v-if="row.fixed" /><IconPin v-else /></ElIcon></span>
                      </li>
                    </ul>
                  </ElScrollbar>
                  <div v-else class="ac mt50 f14 min-h-0 flex-1">暂无内容</div>
                </aside>
                <main class="notes-main relative flex min-h-0 min-w-0 flex-1 flex-col py-2 overflow-hidden">
                  <template v-if="active">
                    <div class="flex h-full min-h-0 flex-col overflow-hidden" @keydown.esc.prevent.stop>
                      <ElInput class="note-title shrink-0 grow-0 border-b border-b-[var(--d-card-border-color)]" :model-value="titleValue" placeholder="无标题" style="--el-input-bg-color: transparent" @update:model-value="onTitleInput" @keydown="onTitleKeydown" />
                      <div class="min-h-0 flex-auto overflow-hidden" @click="focusEditor">
                        <ElScrollbar style="height: 100%">
                          <div class="xtab-notes-editor note-content" @click.stop="focusEditor">
                            <button type="button" class="xtab-notes-source-toggle" :aria-label="sourceMode ? '返回所见即所得编辑' : '查看 Markdown 源码'" :title="sourceMode ? '返回所见即所得编辑' : 'Markdown 源码'" :aria-pressed="sourceMode" @click="toggleSource">
                              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="sourceMode ? 'M4 20h4L20 8l-4-4L4 16v4M14 6l4 4' : 'm8 6-6 6 6 6m8-12 6 6-6 6m-3-15-2 18'" /></svg>
                            </button>
                            <div class="xtab-notes-editor-body" @contextmenu="context">
                              <div ref="editorHost" class="xtab-notes-mount" :style="{ display: sourceMode ? 'none' : 'contents' }"></div>
                              <textarea v-if="sourceMode" ref="sourceEditor" class="xtab-notes-source" aria-label="Markdown 源码" spellcheck="false" :value="active.content" @input="updateSource"></textarea>
                            </div>
                          </div>
                        </ElScrollbar>
                      </div>
                      <div class="d-flex-between mt-1 shrink-0 grow-0 text-xs d-label-2 ml-5">
                        <span> 最后编辑：{{ formatDate(active.ut, 'YYYY-M-D HH:mm:ss') }}, 创建：{{ formatDate(active.ct, 'YYYY-MM-DD HH:mm:ss') }}</span>
                      </div>
                    </div>
                  </template>
                  <div v-else class="ac mt50 f14">暂无内容</div>
                </main>
              </div>
            </div>
            <teleport to="body">
              <div v-if="menu" class="xtab-notes-menu" role="menu" aria-label="Markdown 格式" :style="{ '--menu-x': menu.x + 'px', '--menu-y': menu.y + 'px' }" @contextmenu.prevent @mousedown.prevent>
                <button v-for="item in formats" :key="item[0]" type="button" role="menuitem" @click="format(item[0])"><span>{{ item[1] }}</span><kbd>{{ item[2] }}</kbd></button>
              </div>
            </teleport>
            <div v-if="confirmDelete" class="el-overlay is-message-box" style="z-index: 2005">
              <div role="dialog" aria-modal="true" class="el-overlay-message-box" aria-label="提示">
                <div class="el-message-box el-message-box--center" tabindex="-1">
                  <div class="el-message-box__header show-close">
                    <div class="el-message-box__title">
                      <i class="el-icon el-message-box__status el-message-box-icon--warning"><IconWarningFilled /></i>
                      <span>提示</span>
                    </div>
                    <button type="button" class="el-message-box__headerbtn" aria-label="关闭此对话框" @click="confirmDelete = null"><i class="el-icon el-message-box__close"><IconClose /></i></button>
                  </div>
                  <div class="el-message-box__content">
                    <div class="el-message-box__container">
                      <div class="el-message-box__message"><p>删除这条备忘录?</p></div>
                    </div>
                    <div class="el-message-box__input" style="display: none">
                      <div class="el-input"><div class="el-input__wrapper" tabindex="-1"><input class="el-input__inner" type="text" autocomplete="off" tabindex="0" placeholder=""></div></div>
                      <div class="el-message-box__errormsg" style="visibility: hidden"></div>
                    </div>
                  </div>
                  <div class="el-message-box__btns">
                    <button type="button" class="el-button" @click="confirmDelete = null"><span class="">取消</span></button>
                    <button type="button" class="el-button el-button--primary" @click="removeNote"><span class="">确定</span></button>
                  </div>
                </div>
              </div>
            </div>
          </div>`,
      }
      app = createApp(appOptions)
      app.mount(root)
      stopEditorWatch = watch([selectedId, view, sourceMode], () => { syncTitleField(); void renderEditor(); });
      watch([() => active.value?.id, () => active.value?.content], () => { syncTitleField(); scheduleAutoTitle(); });
      watch(() => active.value?.id, () => { syncTitleField(); scheduleAutoTitle(); }, { immediate: true });
      removeViewListener = GM_onViewChange(value => {
        view.value = value; fullscreen.value = false;
        if (value === 'card') { clearTimer(autoTitleTimer); editor.value?.destroy(); editor.value = null; mountedId = ''; }
        void updateSurfaces();
      });
      removeLayoutListener = GM_onLayoutChange(value => {
        layout.value = { ...layout.value, ...value };
        if (Number.isFinite(value?.cardRadius)) layout.value.cardRadius = value.cardRadius;
        if (value?.cardBounds) updateCardMetrics();
        syncDocumentTheme();
        void updateSurfaces();
      });
      // 配置变更只刷新偏好，独立正文的读取与草稿保护保持分离。
      removePreferenceListener = GM_cloudStorage.onChange(event => {
        if (event.key == null || event.key === 'preferences') void loadPreferences();
      });
      // 本实例保存回执不重读；其他正文变化仅在无未保存编辑时刷新。
      removeNotesListener = storage.onChange(event => {
        if (disposed || event.remote === false || (event.key != null && event.key !== storageKey)) return;
        if (dirty.value || saving.value) { remoteAvailable.value = true; return; }
        void load({ background: true });
      });
      await load();
      await loadPreferences();
      syncTitleField();
      await renderEditor();
      void updateSurfaces();
    } catch (cause) {
      if (!disposed) root.textContent = `备忘录加载失败：${cause?.message || cause}`;
    }
  }
  GM_onDispose(() => {
    disposed = true; loadGeneration++; preferencesGeneration++; clearTimer(autoTitleTimer); stopEditorWatch();
    removeViewListener(); removeLayoutListener(); removePreferenceListener(); removeNotesListener(); editor.value?.destroy(); floatObserver?.disconnect(); app?.unmount();
  });
  void start();
})();
