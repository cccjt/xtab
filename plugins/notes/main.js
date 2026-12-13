// ==UserScript==
// @name 备忘录
// @description 记录备忘、搜索内容、固定到桌面与富文本编辑，登录后同步到账号云端。
// @category 效率
// @size 2x2
// @version 1.1.0
// @author 云创未来
// @require vue3
// ==/UserScript==

/* global GM_addStyle, GM_cloudStorage, GM_info, GM_loadLibrary, GM_onDispose, GM_onLayoutChange, GM_onViewChange, GM_openDetail, GM_readFile, GM_setSurfaces, GM_closeDetail, GM_setDetailFullscreen, Vue, root */

(() => {
  'use strict';
  const { createApp, ref, computed, watch, nextTick } = Vue;
  const storage = GM_cloudStorage;
  const storageKey = 'notes:v1';
  let disposed = false;
  let app;
  let removeStorageListener = () => {};
  let removeViewListener = () => {};
  let stopEditorWatch = () => {};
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
  const sourceMode = ref(false);
  const confirmDelete = ref(null);
  const editor = ref(null);
  const editorHost = ref(null);
  const layout = ref({ size: GM_info.size || '2x2', theme: GM_info.theme || 'light', cardBounds: GM_info.cardBounds, viewport: GM_info.viewport });
  const fullscreen = ref(false);
  const floatHost = ref(null);
  let floatObserver;
  let lastSurfaces = '';
  let mountedId = '';
  let removeLayoutListener = () => {};
  const sourceEditor = ref(null);
  const menu = ref(null);
  let revision = 0;
  let saveTask = null;
  let loadGeneration = 0;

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
  async function load() {
    const generation = ++loadGeneration;
    const readingRevision = revision;
    loading.value = true;
    try {
      const value = await storage.getItem(storageKey);
      if (disposed || generation !== loadGeneration) return;
      if (ready.value && readingRevision !== revision) { remoteAvailable.value = true; return; }
      notes.value = normalize(value);
      dirty.value = false;
      ready.value = true;
      remoteAvailable.value = false;
      error.value = '';
      if (!notes.value.some(row => row.id === selectedId.value)) selectedId.value = notes.value[0]?.id || '';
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

  // 自动标题仅在用户没有输入标题时从正文提取。
  function title(row) { return row.title.trim() || row.content.replace(/[#>*_~`[\]]/g, '').trim().slice(0, 12) || '无标题'; }
  function time(value) { return new Date(value).toLocaleString('zh-CN', { hour12: false }); }
  function changed(row) {
    row.ut = Date.now(); revision++; dirty.value = true; void persist();
  }
  function updateTitle(event) { if (active.value) { active.value.title = event.target.value; changed(active.value); } }
  function updateSource(event) { if (active.value) { active.value.content = event.target.value; changed(active.value); } }
  // 富文本编辑器独立挂载，按选中条目更新，保留其选区和撤销历史。
  async function renderEditor() {
    await nextTick();
    if (disposed) return;
    if (view.value === 'card' || sourceMode.value || !active.value || !editorHost.value) {
      editor.value?.destroy(); editor.value = null; mountedId = ''; return;
    }
    if (!editor.value) {
      const id = active.value.id;
      editor.value = globalThis.xtabNotesEditor.mount(editorHost.value, active.value.content, value => {
        const row = notes.value.find(note => note.id === id);
        if (!row || disposed || row.content === value) return;
        row.content = value; changed(row);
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
    notes.value.push(row); search.value = ''; selectedId.value = row.id; changed(row);
    await renderEditor(); (sourceMode.value ? sourceEditor.value : editor.value)?.focus();
  }
  function pin(row) { row.fixed = !row.fixed; changed(row); void updateSurfaces(); }
  function removeNote() {
    const id = confirmDelete.value?.id;
    if (!id) return;
    notes.value = notes.value.filter(row => row.id !== id);
    if (selectedId.value === id) selectedId.value = ordered.value[0]?.id || '';
    confirmDelete.value = null; revision++; dirty.value = true; void persist(); void renderEditor();
  }
  async function toggleSource() { if (!sourceMode.value && editor.value && active.value) { const value = editor.value.getMarkdown(); if (typeof value === 'string' && value !== active.value.content) { active.value.content = value; changed(active.value); } } sourceMode.value = !sourceMode.value; await renderEditor(); }
  async function openDetail() {
    try { await GM_openDetail({width:1000,height:700,header:false,radius:18}); } catch (cause) { error.value = String(cause?.message || cause); }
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
  function context(event) { event.preventDefault(); event.stopPropagation(); menu.value={x:Math.max(8,Math.min(event.clientX,root.clientWidth-242)),y:Math.max(8,Math.min(event.clientY,root.clientHeight-350))}; }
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
    const height = Math.min(available, floatHost.value?.scrollHeight || count * 110);
    const rectangles = [{ x: 90, y: 90, width: 210, height }], key = JSON.stringify(rectangles);
    if (key !== lastSurfaces) { lastSurfaces = key; GM_setSurfaces(rectangles); }
    if (floatHost.value && typeof ResizeObserver !== 'undefined') {
      floatObserver ||= new ResizeObserver(() => { void updateSurfaces(); });
      floatObserver.observe(floatHost.value);
    }
  }
  async function openFixed(row) { selectedId.value = row.id; await openDetail(); }
  async function toggleFullscreen() { await GM_setDetailFullscreen(!fullscreen.value); fullscreen.value = !fullscreen.value; }
  const FixedEditor = { props: ['row'], setup(props) {
    const host = ref(null); let instance;
    Vue.onMounted(() => { instance = globalThis.xtabNotesEditor.mount(host.value, props.row.content, value => {
      if (!disposed && props.row.content !== value) { props.row.content = value; changed(props.row); }
    }); });
    Vue.watch(() => props.row.content, value => instance?.setContent(value));
    Vue.onUnmounted(() => instance?.destroy());
    return () => Vue.h('div', { ref: host, class: 'notes-fixed-editor', onClick: event => event.stopPropagation() });
  }};

  // 经压缩后的图片保存在备忘录内容中，超限时拒绝并提示，不虚构服务器上传。
  globalThis.xtabNotesUpload = file => new Promise((resolve, reject) => {
    if (!file || file.size > 512 * 1024) { reject(Error('图片超过 512 KB，请压缩后重试')); return; }
    const reader = new FileReader();
    reader.onerror = () => reject(Error('读取图片失败'));
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(Error('读取图片失败'));
    reader.readAsDataURL(file);
  });

  // 资源以包内文件读取，卡片和详情共享同一应用及同一份状态。
  async function start() {
    try {
      const [css, editorCss, utilities] = await Promise.all([GM_readFile(['assets', 'style.css'].join('/'), { mode: 'text' }), GM_readFile(['assets', 'editor.css'].join('/'), { mode: 'text' }), GM_readFile(['assets', 'editor-utilities.css'].join('/'), { mode: 'text' }), GM_loadLibrary(['assets', 'editor.js'].join('/'))]);
      if (disposed) return;
      GM_addStyle(css + "\n" + utilities + "\n" + editorCss);
      globalThis.document?.documentElement?.classList.toggle('dark', layout.value.theme === 'dark');
      app = createApp({ components: { FixedEditor }, setup: () => ({ view, notes, ordered, filtered, selectedId, active, search, loading, ready, error, dirty, saving, remoteAvailable, sourceMode, confirmDelete, editor, editorHost, sourceEditor, menu, layout, fullscreen, floatHost, title, time, select, addNote, pin, removeNote, updateTitle, updateSource, toggleSource, openDetail, openFixed, toggleFullscreen, closeDetail: GM_closeDetail, formats, format, context, keydown, persist, load }), template: `
        <section class="notes-plugin" :data-theme="layout.theme" :class="view === 'card' ? 'is-card' : 'is-detail'" @keydown="keydown" @click="menu = null">
          <button v-if="view === 'card'" type="button" class="notes-icon" :class="'icon-' + layout.size" aria-label="打开备忘录" @click="openDetail">
            <span class="notes-icon-top">备忘录</span>
            <ul class="notes-icon-content"><li v-for="index in 3" :key="index"><span>{{ index === 1 && loading ? '正在读取…' : index === 1 && error ? '读取失败，点击重试' : ordered[index - 1] ? title(ordered[index - 1]) : '' }}</span></li></ul>
          </button>
          <teleport v-if="view === 'card'" to="body"><div ref="floatHost" class="notes-fixed-list" :data-theme="layout.theme"><div v-for="row in ordered.filter(item => item.fixed)" :key="row.id" class="notes-fixed-row" @click="openFixed(row)"><strong v-if="row.title">{{ row.title }}</strong><fixed-editor :row="row"/><time>{{ time(row.ut) }}</time><button type="button" title="取消固定" aria-label="取消固定" @click.stop="pin(row)">×</button></div></div></teleport>
          <template v-if="view !== 'card'">
            <div class="notes-window-actions"><button type="button" :aria-label="fullscreen ? '退出全屏' : '全屏'" :title="fullscreen ? '退出全屏' : '全屏'" @click="toggleFullscreen"><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="fullscreen ? 'M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4' : 'M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4'"/></svg></button><button type="button" aria-label="关闭备忘录" title="关闭备忘录" @click="closeDetail"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div>
            <div v-if="error" class="notes-error" role="alert">{{ error }} <button @click="ready ? persist() : load()">重试</button></div>
            <div v-if="remoteAvailable" class="notes-notice">其他页面更新了备忘录。<button :disabled="dirty || saving" @click="load">载入更新</button><span v-if="dirty">当前草稿保存后可载入。</span></div>
            <div class="app-notes notes-body">
              <aside class="notes-tabs"><div class="notes-search"><input v-model="search" aria-label="搜索备忘录" placeholder="search" type="search"><button class="notes-add" :disabled="!ready || loading" title="新增备忘录" aria-label="新增备忘录" @click="addNote">＋</button></div>
                <ul class="notes-tabs-body"><li v-for="row in filtered" :key="row.id" :data-note-id="row.id" class="notes-tabs-item" :class="{ active: selectedId === row.id }"><button class="notes-select" @click="select(row)"><h4>{{ title(row) }}</h4><time>{{ time(row.ut) }}</time></button><button class="notes-pin" :class="{ pinned: row.fixed }" :title="row.fixed ? '取消固定' : '固定到桌面'" :aria-label="row.fixed ? '取消固定' : '固定到桌面'" @click="pin(row)">⌖</button><button class="notes-del" title="删除备忘录" aria-label="删除备忘录" @click="confirmDelete = row">×</button></li><li v-if="!filtered.length" class="notes-empty">{{ loading ? '正在读取…' : search ? '没有匹配的备忘录' : '暂无内容' }}</li></ul>
              </aside>
              <main class="notes-main"><template v-if="active"><input class="note-title" aria-label="备忘录标题" placeholder="无标题" :value="active.title" @input="updateTitle" @keydown.enter.prevent="editor?.focus()">
                <div class="xtab-notes-editor"><button class="xtab-notes-source-toggle" :aria-pressed="sourceMode" :title="sourceMode ? '返回可视编辑' : 'Markdown 源码'" :aria-label="sourceMode ? '返回可视编辑' : 'Markdown 源码'" @click="toggleSource">{{ sourceMode ? '✎' : '‹/›' }}</button>
                  <div class="xtab-notes-editor-body" @contextmenu="context"><textarea v-if="sourceMode" ref="sourceEditor" class="xtab-notes-source" aria-label="Markdown 源码" spellcheck="false" :value="active.content" @input="updateSource"></textarea><div v-else ref="editorHost" class="notes-rich-host" aria-label="备忘录正文"></div></div>
                </div><footer class="notes-footer"><span>最后编辑：{{ time(active.ut) }} · 创建：{{ time(active.ct) }}</span><span role="status">{{ saving ? '保存中…' : dirty ? '未保存' : '已保存' }}</span></footer>
              </template><div v-else class="notes-empty notes-main-empty"><span>{{ loading ? '正在读取…' : '暂无内容' }}</span><button :disabled="!ready" @click="addNote">新增备忘录</button></div></main>
            </div>
            <div v-if="menu" class="notes-menu" role="menu" aria-label="Markdown 格式" :style="{left: menu.x + 'px', top: menu.y + 'px'}" @mousedown.prevent @click.stop><button v-for="item in formats" :key="item[0]" role="menuitem" @click="format(item[0])"><span>{{ item[1] }}</span><kbd>{{ item[2] }}</kbd></button></div>
            <div v-if="confirmDelete" class="notes-confirm-mask" @click.self="confirmDelete = null"><section class="notes-confirm" role="alertdialog" aria-modal="true" aria-label="删除备忘录"><h3>提示</h3><p>删除这条备忘录？</p><p class="notes-confirm-title">{{ title(confirmDelete) }}</p><div><button @click="confirmDelete = null">取消</button><button class="danger" @click="removeNote">删除</button></div></section></div>

          </template>
        </section>` });
      app.mount(root);
      stopEditorWatch = watch([selectedId, view, sourceMode], () => { void renderEditor(); });
      removeViewListener = GM_onViewChange(value => { view.value = value; fullscreen.value = false; void updateSurfaces(); });
      removeLayoutListener = GM_onLayoutChange(value => { layout.value = value; globalThis.document?.documentElement?.classList.toggle('dark', value.theme === 'dark'); void updateSurfaces(); });
      removeStorageListener = storage.onChange(event => {
        if (event.remote && (event.key === storageKey || event.key == null)) {
          if (dirty.value || saving.value) remoteAvailable.value = true;
          else void load().then(renderEditor);
        }
      });
      await load();
      await renderEditor();
      void updateSurfaces();
    } catch (cause) {
      if (!disposed) root.textContent = `备忘录加载失败：${cause?.message || cause}`;
    }
  }
  GM_onDispose(() => { disposed = true; loadGeneration++; stopEditorWatch(); removeStorageListener(); removeViewListener(); editor.value?.destroy(); floatObserver?.disconnect(); removeLayoutListener(); app?.unmount(); });
  void start();
})();
