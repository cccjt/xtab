// ==UserScript==
// @name 备忘录
// @description 记录备忘、搜索内容、置顶与 Markdown 编辑，登录后同步到账号云端。
// @category 效率
// @size 2x2
// @version 1.0.0
// @author 云创未来
// @require vue3
// ==/UserScript==

/* global GM_addStyle, GM_cloudStorage, GM_info, GM_onDispose, GM_onViewChange, GM_openDetail, GM_readFile, Vue, root */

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

  // 文字节点统一转义，Markdown 原始 HTML 不参与执行。
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  }
  function inlineMarkdown(value) {
    return escapeHtml(value).replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/~~([^~]+)~~/g, '<s>$1</s>');
  }

  // 常用 Markdown 格式在可视编辑和源码之间往返；不加载外部编辑器。
  function markdownHtml(value) {
    let inCode = false;
    let list = '';
    const output = [];
    for (const line of String(value).split('\n')) {
      if (/^```/.test(line)) {
        if (list) { output.push(`</${list}>`); list = ''; }
        output.push(inCode ? '</code></pre>' : '<pre><code>'); inCode = !inCode; continue;
      }
      if (inCode) { output.push(escapeHtml(line) + '\n'); continue; }
      const bullet = line.match(/^\s*(?:([-*+])|\d+\.)\s+(.*)$/);
      if (bullet) {
        const tag = bullet[1] ? 'ul' : 'ol';
        if (list !== tag) { if (list) output.push(`</${list}>`); output.push(`<${tag}>`); list = tag; }
        output.push(`<li>${inlineMarkdown(bullet[2])}</li>`); continue;
      }
      if (list) { output.push(`</${list}>`); list = ''; }
      const heading = line.match(/^(#{1,6})\s+(.*)$/);
      if (heading) output.push(`<h${heading[1].length}>${inlineMarkdown(heading[2])}</h${heading[1].length}>`);
      else if (/^>\s?/.test(line)) output.push(`<blockquote>${inlineMarkdown(line.replace(/^>\s?/, ''))}</blockquote>`);
      else if (/^\s*([-*_])\1{2,}\s*$/.test(line)) output.push('<hr>');
      else output.push(`<p>${inlineMarkdown(line) || '<br>'}</p>`);
    }
    if (inCode) output.push('</code></pre>');
    if (list) output.push(`</${list}>`);
    return output.join('');
  }
  function htmlMarkdown(element) {
    const walk = node => {
      if (node.nodeType === 3) return node.textContent;
      if (node.nodeType !== 1) return '';
      const tag = node.tagName.toLowerCase();
      if (['script', 'style', 'iframe', 'object'].includes(tag)) return '';
      const text = [...node.childNodes].map(walk).join('');
      if (tag === 'br') return '\n';
      if (tag === 'b' || tag === 'strong') return `**${text}**`;
      if (tag === 'i' || tag === 'em') return `*${text}*`;
      if (tag === 's' || tag === 'strike') return `~~${text}~~`;
      if (tag === 'pre') return `\n\`\`\`\n${node.textContent.replace(/\n$/, '')}\n\`\`\`\n`;
      if (tag === 'code') return `\`${text}\``;
      if (/^h[1-6]$/.test(tag)) return `${'#'.repeat(Number(tag[1]))} ${text}\n`;
      if (tag === 'blockquote') return `> ${text.trim()}\n`;
      if (tag === 'li') return `${node.parentElement?.tagName === 'OL' ? `${[...node.parentElement.children].indexOf(node) + 1}.` : '-'} ${text.trim()}\n`;
      if (tag === 'hr') return '---\n';
      return ['p', 'div'].includes(tag) ? `${text.replace(/\n$/, '')}\n` : text;
    };
    return [...element.childNodes].map(walk).join('').replace(/\n$/, '');
  }

  // 自动标题仅在用户没有输入标题时从正文提取。
  function title(row) { return row.title.trim() || row.content.replace(/[#>*_~`[\]]/g, '').trim().slice(0, 12) || '无标题'; }
  function time(value) { return new Date(value).toLocaleString('zh-CN', { hour12: false }); }
  function changed(row) {
    row.ut = Date.now(); revision++; dirty.value = true; void persist();
  }
  function updateTitle(event) { if (active.value) { active.value.title = event.target.value; changed(active.value); } }
  function updateSource(event) { if (active.value) { active.value.content = event.target.value; changed(active.value); } }
  function updateRich() { if (active.value && editor.value) { active.value.content = htmlMarkdown(editor.value); changed(active.value); } }
  async function renderEditor() {
    await nextTick();
    if (editor.value && active.value) editor.value.innerHTML = markdownHtml(active.value.content);
  }
  async function select(row) { selectedId.value = row.id; menu.value = null; await renderEditor(); }
  async function addNote() {
    if (!ready.value) return;
    const now = Date.now();
    const row = { id: crypto.randomUUID(), title: '', content: '', fixed: false, ct: now, ut: now };
    notes.value.push(row); search.value = ''; selectedId.value = row.id; changed(row);
    await renderEditor(); (sourceMode.value ? sourceEditor.value : editor.value)?.focus();
  }
  function pin(row) { row.fixed = !row.fixed; changed(row); }
  function removeNote() {
    const id = confirmDelete.value?.id;
    if (!id) return;
    notes.value = notes.value.filter(row => row.id !== id);
    if (selectedId.value === id) selectedId.value = ordered.value[0]?.id || '';
    confirmDelete.value = null; revision++; dirty.value = true; void persist(); void renderEditor();
  }
  async function toggleSource() { sourceMode.value = !sourceMode.value; await renderEditor(); }
  async function openDetail() {
    try { await GM_openDetail(); } catch (cause) { error.value = String(cause?.message || cause); }
  }

  // 格式命令限定当前编辑器；粘贴纯文本，避免外来 HTML 注入。
  function format(command, value) {
    menu.value = null;
    if (!active.value || sourceMode.value) return;
    editor.value?.focus(); document.execCommand(command, false, value); updateRich();
  }
  function paste(event) { event.preventDefault(); document.execCommand('insertText', false, event.clipboardData?.getData('text/plain') || ''); updateRich(); }
  function context(event) {
    if (sourceMode.value) return;
    event.preventDefault(); menu.value = { x: Math.max(4, Math.min(event.clientX, root.clientWidth - 160)), y: Math.max(4, Math.min(event.clientY, root.clientHeight - 220)) };
  }
  function keydown(event) {
    if (event.key === 'Escape') { menu.value = null; confirmDelete.value = null; }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void persist(); }
  }

  // 资源以包内文件读取，卡片和详情共享同一应用及同一份状态。
  async function start() {
    try {
      const css = await GM_readFile(['assets', 'style.css'].join('/'), { mode: 'text' });
      if (disposed) return;
      GM_addStyle(css);
      app = createApp({ setup: () => ({ view, notes, ordered, filtered, selectedId, active, search, loading, ready, error, dirty, saving, remoteAvailable, sourceMode, confirmDelete, editor, sourceEditor, menu, title, time, select, addNote, pin, removeNote, updateTitle, updateSource, updateRich, toggleSource, openDetail, format, paste, context, keydown, persist, load }), template: `
        <section class="notes-plugin" :class="view === 'card' ? 'is-card' : 'is-detail'" @keydown="keydown" @click="menu = null">
          <button v-if="view === 'card'" type="button" class="notes-icon" aria-label="打开备忘录" @click="openDetail">
            <span class="notes-icon-top">备忘录</span>
            <ul class="notes-icon-content"><li v-for="index in 3" :key="index"><span>{{ index === 1 && loading ? '正在读取…' : index === 1 && error ? '读取失败，点击重试' : ordered[index - 1] ? title(ordered[index - 1]) : '' }}</span></li></ul>
          </button>
          <template v-else>
            <div v-if="error" class="notes-error" role="alert">{{ error }} <button @click="ready ? persist() : load()">重试</button></div>
            <div v-if="remoteAvailable" class="notes-notice">其他页面更新了备忘录。<button :disabled="dirty || saving" @click="load">载入更新</button><span v-if="dirty">当前草稿保存后可载入。</span></div>
            <div class="app-notes notes-body">
              <aside class="notes-tabs"><div class="notes-search"><input v-model="search" aria-label="搜索备忘录" placeholder="search" type="search"><button class="notes-add" :disabled="!ready || loading" title="新增备忘录" aria-label="新增备忘录" @click="addNote">＋</button></div>
                <ul class="notes-tabs-body"><li v-for="row in filtered" :key="row.id" :data-note-id="row.id" class="notes-tabs-item" :class="{ active: selectedId === row.id }"><button class="notes-select" @click="select(row)"><h4>{{ title(row) }}</h4><time>{{ time(row.ut) }}</time></button><button class="notes-pin" :class="{ pinned: row.fixed }" :title="row.fixed ? '取消置顶' : '置顶'" :aria-label="row.fixed ? '取消置顶' : '置顶'" @click="pin(row)">⌖</button><button class="notes-del" title="删除备忘录" aria-label="删除备忘录" @click="confirmDelete = row">×</button></li><li v-if="!filtered.length" class="notes-empty">{{ loading ? '正在读取…' : search ? '没有匹配的备忘录' : '暂无内容' }}</li></ul>
              </aside>
              <main class="notes-main"><template v-if="active"><input class="note-title" aria-label="备忘录标题" placeholder="无标题" :value="active.title" @input="updateTitle" @keydown.enter.prevent="editor?.focus()">
                <div class="xtab-notes-editor"><button class="xtab-notes-source-toggle" :aria-pressed="sourceMode" :title="sourceMode ? '返回可视编辑' : 'Markdown 源码'" :aria-label="sourceMode ? '返回可视编辑' : 'Markdown 源码'" @click="toggleSource">{{ sourceMode ? '✎' : '‹/›' }}</button>
                  <div v-if="!sourceMode" class="notes-format" role="toolbar" aria-label="文字格式"><button title="粗体" aria-label="粗体" @mousedown.prevent @click="format('bold')"><b>B</b></button><button title="斜体" aria-label="斜体" @mousedown.prevent @click="format('italic')"><i>I</i></button><button title="标题" aria-label="标题" @mousedown.prevent @click="format('formatBlock', 'h2')">H</button><button title="无序列表" aria-label="无序列表" @mousedown.prevent @click="format('insertUnorderedList')">☷</button><button title="引用" aria-label="引用" @mousedown.prevent @click="format('formatBlock', 'blockquote')">❝</button><button title="撤销" aria-label="撤销" @mousedown.prevent @click="format('undo')">↶</button><button title="重做" aria-label="重做" @mousedown.prevent @click="format('redo')">↷</button></div>
                  <div class="xtab-notes-editor-body"><textarea v-if="sourceMode" ref="sourceEditor" class="xtab-notes-source" aria-label="Markdown 源码" spellcheck="false" :value="active.content" @input="updateSource"></textarea><div v-else ref="editor" class="markdown-body" contenteditable="true" role="textbox" aria-label="备忘录正文" aria-multiline="true" data-placeholder="请输入备忘录内容" @input="updateRich" @paste="paste" @contextmenu.stop="context"></div></div>
                </div><footer class="notes-footer"><span>最后编辑：{{ time(active.ut) }} · 创建：{{ time(active.ct) }}</span><span role="status">{{ saving ? '保存中…' : dirty ? '未保存' : '已保存' }}</span></footer>
              </template><div v-else class="notes-empty notes-main-empty"><span>{{ loading ? '正在读取…' : '暂无内容' }}</span><button :disabled="!ready" @click="addNote">新增备忘录</button></div></main>
            </div>
            <div v-if="confirmDelete" class="notes-confirm-mask" @click.self="confirmDelete = null"><section class="notes-confirm" role="alertdialog" aria-modal="true" aria-label="删除备忘录"><h3>提示</h3><p>删除这条备忘录？</p><p class="notes-confirm-title">{{ title(confirmDelete) }}</p><div><button @click="confirmDelete = null">取消</button><button class="danger" @click="removeNote">删除</button></div></section></div>
            <div v-if="menu" class="notes-menu" role="menu" :style="{ left: menu.x + 'px', top: menu.y + 'px' }" @mousedown.prevent><button role="menuitem" @click="format('bold')">粗体 <kbd>Ctrl B</kbd></button><button role="menuitem" @click="format('italic')">斜体 <kbd>Ctrl I</kbd></button><button role="menuitem" @click="format('formatBlock', 'h2')">二级标题</button><button role="menuitem" @click="format('insertUnorderedList')">无序列表</button><button role="menuitem" @click="format('formatBlock', 'blockquote')">引用</button><button role="menuitem" @click="format('removeFormat')">清除格式</button></div>
          </template>
        </section>` });
      app.mount(root);
      stopEditorWatch = watch([selectedId, view, sourceMode], () => { void renderEditor(); });
      removeViewListener = GM_onViewChange(value => { view.value = value; });
      removeStorageListener = storage.onChange(event => {
        if (event.remote && (event.key === storageKey || event.key == null)) {
          if (dirty.value || saving.value) remoteAvailable.value = true;
          else void load().then(renderEditor);
        }
      });
      await load();
      await renderEditor();
    } catch (cause) {
      if (!disposed) root.textContent = `备忘录加载失败：${cause?.message || cause}`;
    }
  }
  GM_onDispose(() => { disposed = true; loadGeneration++; stopEditorWatch(); removeStorageListener(); removeViewListener(); app?.unmount(); });
  void start();
})();
