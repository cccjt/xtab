// 同一套 Web Components 同时服务原生脚本和 Vue；不读取配置、令牌或网络。
const live = new Set();
const libraries = new Set();
const enhanced = new WeakSet();
let originalTheme;
let feedbackHub, modalSerial = 0;
const modalOrder = new WeakMap();
function focusedModal() {
  let focused = document.activeElement;
  while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
  for (let node = focused; node; node = node.parentElement || node.getRootNode()?.host) if (node.matches?.('dialog:modal')) return node;
}
function recordModalFocus() { const modal = focusedModal(); if (modal) modalOrder.set(modal, ++modalSerial); }
function topModal() {
  return focusedModal() || [...document.querySelectorAll('dialog:modal'), ...[...live].filter(n => n.dialog?.matches(':modal')).map(n => n.dialog)].sort((a, b) => (modalOrder.get(a) || 0) - (modalOrder.get(b) || 0)).at(-1);
}
const names = ['button', 'input', 'select', 'switch', 'dialog'];
let serial = 0;
const base = `
:host{box-sizing:border-box;font:13px/1.5 var(--xt-ui-font,"Microsoft YaHei",system-ui,sans-serif);color:var(--xt-ui-text,#25334a);--bg:var(--xt-ui-bg,#fff);--soft:var(--xt-ui-soft,#f4f6fa);--text:var(--xt-ui-text,#25334a);--muted:var(--xt-ui-muted,#77849a);--line:var(--xt-ui-line,#dfe5ef);--accent:var(--xt-ui-accent,#356bea);--hover:var(--xt-ui-hover,#edf3ff);--shadow:0 12px 36px #132b5026;min-width:0;max-width:100%}
:host([theme=dark]){--bg:#1d2635;--soft:#263245;--text:#e7edf6;--muted:#9baac0;--line:#3c4960;--accent:#8aabff;--hover:#2e4161;color-scheme:dark}
*{box-sizing:border-box;min-width:0}button,input{font:inherit}button{cursor:pointer}button:disabled,input:disabled{cursor:not-allowed;opacity:.5}button:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}button{color:var(--text)}[hidden]{display:none!important}
`;
const field = `:host{display:inline-block;width:100%}.control{width:100%;height:36px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--text);padding:0 11px;transition:border-color .15s,box-shadow .15s}.control:hover:not(:disabled){border-color:var(--accent)}.control::placeholder{color:var(--muted)}:host([invalid]) .control{border-color:#d74d61}`;
const fire = (element, type, value) => element.dispatchEvent(new CustomEvent(type, { bubbles: true, composed: true, detail: { value } }));
const boolean = (element, name, value) => element.toggleAttribute(name, !!value);

// 注册是幂等操作；不同组件的状态仅存放在各自元素实例中。
function registerElements() {
  if (customElements.get('xt-select')) return;
  class Control extends HTMLElement {
    constructor(css, html) {
      super();
      const shadow = this.attachShadow({ mode: 'open', delegatesFocus: true });
      shadow.innerHTML = '<style>' + base + css + '</style>' + html;
    }
    connectedCallback() { live.add(this); this.sync(); }
    disconnectedCallback() { live.delete(this); this.release?.(); }
    attributeChangedCallback() { this.sync(); }
    focus(options) { this.control.focus(options); }
    get disabled() { return this.hasAttribute('disabled'); }
    set disabled(value) { boolean(this, 'disabled', value); }
    sync() {
      if (!this.control) return;
      this.control.disabled = this.disabled;
      this.control.setAttribute('aria-label', this.getAttribute('label') || this.getAttribute('aria-label') || '');
    }
  }
  class Button extends Control {
    static observedAttributes = ['disabled', 'label', 'aria-label', 'variant', 'type'];
    constructor() {
      super(`:host{display:inline-block}button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:36px;max-width:100%;padding:7px 15px;border:1px solid var(--line);border-radius:8px;background:var(--bg);font-weight:550;line-height:1.4;overflow-wrap:anywhere}button:hover:not(:disabled){background:var(--soft);border-color:var(--accent)}:host([variant=primary]) button{background:var(--accent);border-color:var(--accent);color:var(--xt-ui-on-accent,#fff)}:host([variant=danger]) button{color:#d74d61}:host([variant=ghost]) button{border-color:transparent;background:transparent}:host([block]),:host([block]) button{width:100%}`, '<button part="control" type="button"><slot></slot></button>');
      this.control = this.shadowRoot.querySelector('button');
      this.control.addEventListener('click', () => { const form = this.closest('form'); if (this.getAttribute('type') === 'submit') form?.requestSubmit(); if (this.getAttribute('type') === 'reset') form?.reset(); });
    }
    sync() { super.sync(); if (this.control && !this.getAttribute('label') && !this.getAttribute('aria-label')) this.control.removeAttribute('aria-label'); }
  }
  class Input extends Control {
    static observedAttributes = ['value', 'disabled', 'readonly', 'required', 'placeholder', 'type', 'label', 'aria-label', 'min', 'max', 'step', 'name'];
    constructor() {
      super(field, '<input class="control" part="control" />');
      this.control = this.shadowRoot.querySelector('input');
      for (const type of ['input', 'change']) this.control.addEventListener(type, event => { event.stopPropagation(); fire(this, type, this.value); });
    }
    get value() { return this.control.value; }
    set value(value) { const text = String(value ?? ''); if (this.control.value !== text) this.control.value = text; }
    attributeChangedCallback(name) { this.sync(); if (name === 'value') this.value = this.getAttribute('value'); }
    sync() {
      super.sync(); if (!this.control) return;
      for (const name of ['readonly', 'required', 'placeholder', 'type', 'min', 'max', 'step', 'name']) { const value = this.getAttribute(name); if (value === null) this.control.removeAttribute(name); else this.control.setAttribute(name, value); }
    }
  }
  class Switch extends Control {
    static observedAttributes = ['checked', 'disabled', 'label', 'aria-label'];
    constructor() {
      super(`:host{display:inline-flex;align-items:center;vertical-align:middle}input{appearance:none;display:block;position:relative;width:38px;height:22px;margin:0;border:1px solid var(--line);border-radius:20px;background:var(--muted);cursor:pointer;transition:background .15s}input:before{content:"";display:block;width:16px;height:16px;position:absolute;top:2px;left:2px;background:white;border-radius:50%;box-shadow:0 1px 3px #0002;transition:transform .15s}input:checked{background:var(--accent);border-color:var(--accent)}input:checked:before{transform:translateX(16px)}@media(prefers-reduced-motion:reduce){input,input:before{transition:none}}`, '<input type="checkbox" role="switch" part="control" />');
      this.control = this.shadowRoot.querySelector('input');
      this.control.addEventListener('input', event => event.stopPropagation());
      this.control.addEventListener('change', event => { event.stopPropagation(); this.checked = this.control.checked; fire(this, 'input', this.checked); fire(this, 'change', this.checked); });
    }
    get checked() { return this.control.checked; }
    set checked(value) { boolean(this, 'checked', value); }
    get value() { return this.checked; }
    set value(value) { this.checked = value; }
    sync() { super.sync(); if (this.control) this.control.checked = this.hasAttribute('checked'); }
  }
  class Select extends Control {
    static observedAttributes = ['value', 'disabled', 'placeholder', 'label', 'aria-label'];
    constructor() {
      super(field + `:host{position:relative}.control{display:flex;align-items:center;text-align:left;gap:10px}.label{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.arrow{width:7px;height:7px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:rotate(45deg);margin:-4px 2px 0 0;opacity:.65}.control[aria-expanded=true]{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 14%,transparent)}.popup{position:fixed;inset:auto;margin:0;padding:5px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--text);box-shadow:var(--shadow);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--muted) transparent;max-width:calc(100vw - 16px);max-height:calc(100dvh - 16px)}.option{display:flex;align-items:center;gap:8px;border-radius:6px;padding:7px 9px;min-height:32px;font:inherit;overflow-wrap:anywhere;cursor:pointer}.option span{flex:1}.option[aria-disabled=true]{opacity:.45;cursor:not-allowed}.option.active{background:var(--soft)}.option[aria-selected=true]{background:var(--hover);color:var(--accent);font-weight:600}.check{width:14px;font-weight:700}.empty,.group{padding:7px 9px;color:var(--muted);font-size:12px}`, '<button class="control" part="control" type="button" role="combobox" aria-haspopup="listbox" aria-expanded="false"><span class="label"></span><i class="arrow" aria-hidden="true"></i></button><div class="popup" part="popup" popover="manual" role="listbox"></div>');
      this.control = this.shadowRoot.querySelector('button'); this.popup = this.shadowRoot.querySelector('.popup');
      this.popup.id = 'xt-options-' + (++serial); this.control.setAttribute('aria-controls', this.popup.id);
      this.active = -1; this.opened = false; this.explicitValue = undefined;
      this.control.addEventListener('click', () => this.opened ? this.close() : this.show());
      this.control.addEventListener('keydown', event => this.key(event));
      this.popup.addEventListener('pointerdown', event => event.preventDefault());
      this.popup.addEventListener('click', event => { const item = event.target.closest('[data-index]'); if (item) this.choose(Number(item.dataset.index)); });
      this.popup.addEventListener('pointermove', event => { const item = event.target.closest('[data-index]'); if (item && !this.items[Number(item.dataset.index)]?.disabled) { this.active = Number(item.dataset.index); this.highlight(false); } });
      this.observer = new MutationObserver(() => this.sync());
    }
    connectedCallback() { super.connectedCallback(); this.observer.observe(this, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['value', 'label', 'disabled', 'selected'] }); }
    release() { this.close(false); this.observer.disconnect(); }
    get options() { return this.optionData || Array.from(this.querySelectorAll('option')).map(o => ({ value: o.value, label: o.label || o.textContent, disabled: o.disabled || o.parentElement?.tagName === 'OPTGROUP' && o.parentElement.disabled, selected: o.hasAttribute('selected'), group: o.parentElement?.tagName === 'OPTGROUP' ? o.parentElement.label : '' })); }
    set options(value) { this.optionData = Array.isArray(value) ? value : []; this.sync(); }
    get value() { return String(this.explicitValue ?? this.getAttribute('value') ?? this.options.find(o => o.selected)?.value ?? this.options[0]?.value ?? ''); }
    set value(value) { this.explicitValue = String(value ?? ''); this.sync(); }
    get selectedIndex() { return this.options.findIndex(o => String(o.value) === this.value); }
    set selectedIndex(index) { this.value = this.options[index]?.value ?? ''; }
    attributeChangedCallback(name) { if (name === 'value') this.explicitValue = undefined; this.sync(); }
    sync() {
      super.sync(); if (!this.popup) return;
      this.items = this.options;
      const selected = this.items.find(o => String(o.value) === this.value);
      this.shadowRoot.querySelector('.label').textContent = String(selected?.label ?? this.getAttribute('placeholder') ?? '请选择');
      this.control.style.fontFamily = selected?.font || '';
      if (this.disabled) this.close(false);
      if (this.opened) { this.active = this.selectedIndex; this.renderOptions(); this.position(); }
    }
    renderOptions() {
      this.popup.replaceChildren(); let group;
      this.items.forEach((option, index) => {
        if (option.group && option.group !== group) { const heading = document.createElement('div'); heading.className = 'group'; heading.textContent = String(option.group); this.popup.append(heading); } group = option.group;
        const row = document.createElement('div'); row.className = 'option'; row.id = this.popup.id + '-' + index; row.dataset.index = index; row.setAttribute('role', 'option'); row.setAttribute('aria-selected', String(String(option.value) === this.value)); row.setAttribute('aria-disabled', String(!!option.disabled));
        const label = document.createElement('span'); label.textContent = String(option.label ?? option.value); if (option.font) label.style.fontFamily = String(option.font);
        const check = document.createElement('i'); check.className = 'check'; check.setAttribute('aria-hidden', 'true'); check.textContent = String(option.value) === this.value ? '✓' : '';
        row.append(label, check); this.popup.append(row);
      });
      if (!this.items.length) { const empty = document.createElement('div'); empty.className = 'empty'; empty.textContent = '暂无选项'; this.popup.append(empty); }
      this.highlight();
    }
    highlight(scroll = true) {
      for (const node of this.popup.querySelectorAll('[data-index]')) node.classList.toggle('active', Number(node.dataset.index) === this.active);
      if (this.active >= 0) this.control.setAttribute('aria-activedescendant', this.popup.id + '-' + this.active); else this.control.removeAttribute('aria-activedescendant');
      if (scroll) this.popup.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
    }
    // 所有几何限制以当前 iframe 的可用视口为准；留白、边框和滚动条均计入。
    position() {
      if (!this.opened) return;
      const r = this.control.getBoundingClientRect(), w = document.documentElement.clientWidth || innerWidth, h = document.documentElement.clientHeight || innerHeight;
      const edge = Math.min(8, w / 4, h / 4), width = Math.max(1, Math.min(Math.max(r.width, 160), w - edge * 2));
      const below = Math.max(0, h - r.bottom - edge - 5), above = Math.max(0, r.top - edge - 5), up = below < Math.min(200, this.items.length * 33 + 12) && above > below;
      const height = Math.max(1, Math.min(280, Math.max(above, below), h - edge * 2));
      Object.assign(this.popup.style, { width: width + 'px', maxHeight: height + 'px', left: Math.max(edge, Math.min(r.left, w - width - edge)) + 'px', top: '0px' });
      const actual = this.popup.getBoundingClientRect().height;
      this.popup.style.top = Math.max(edge, Math.min(up ? r.top - actual - 5 : r.bottom + 5, h - actual - edge)) + 'px';
    }
    show() {
      if (this.disabled || this.opened || !this.isConnected) return;
      this.opened = true; this.active = this.selectedIndex; if (this.active < 0 || this.items[this.active]?.disabled) this.active = this.items.findIndex(o => !o.disabled);
      this.renderOptions(); this.popup.showPopover(); this.control.setAttribute('aria-expanded', 'true'); this.position(); this.highlight();
      const abort = this.openAbort = new AbortController(), options = { signal: abort.signal };
      document.addEventListener('pointerdown', event => { if (!event.composedPath().includes(this)) this.close(false); }, { ...options, capture: true });
      document.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.close(); } }, { ...options, capture: true });
      document.addEventListener('scroll', event => { if (!event.composedPath().includes(this.popup)) this.position(); }, { ...options, capture: true });
      window.addEventListener('resize', () => this.position(), options);
      this.resizeObserver = new ResizeObserver(() => this.position()); this.resizeObserver.observe(this.control);
    }
    close(focus = true) {
      if (!this.opened) return;
      this.opened = false; this.popup.hidePopover(); this.control.setAttribute('aria-expanded', 'false'); this.control.removeAttribute('aria-activedescendant'); this.openAbort?.abort(); this.resizeObserver?.disconnect();
      if (focus && this.isConnected && !this.disabled) this.focus();
    }
    choose(index) {
      const option = this.items[index]; if (!option || option.disabled) return;
      const changed = String(option.value) !== this.value; this.value = option.value; this.close();
      if (changed) { fire(this, 'input', this.value); fire(this, 'change', this.value); }
    }
    key(event) {
      if (event.key === 'Tab') { this.close(false); return; }
      const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '];
      if (keys.includes(event.key)) {
        event.preventDefault(); const wasOpen = this.opened; this.show();
        if ((event.key === 'Enter' || event.key === ' ') && wasOpen) { this.choose(this.active); return; }
        const enabled = this.items.map((o, i) => o.disabled ? -1 : i).filter(i => i >= 0); if (!enabled.length) return;
        if (event.key === 'Home') this.active = enabled[0]; else if (event.key === 'End') this.active = enabled.at(-1);
        else if (wasOpen && ['ArrowDown', 'ArrowUp'].includes(event.key)) this.active = enabled[(enabled.indexOf(this.active) + (event.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length];
        this.highlight();
      } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault(); this.show(); const now = Date.now(); this.search = now - (this.searchAt || 0) < 700 ? (this.search || '') + event.key : event.key; this.searchAt = now;
        const found = this.items.findIndex(o => !o.disabled && String(o.label ?? o.value).toLocaleLowerCase().startsWith(this.search.toLocaleLowerCase())); if (found >= 0) { this.active = found; this.highlight(); }
      }
    }
  }
  class Dialog extends Control {
    static observedAttributes = ['open', 'title', 'label', 'width'];
    constructor() {
      super(`:host{display:contents}dialog{width:min(var(--width,560px),calc(100vw - 24px));max-width:calc(100vw - 24px);max-height:calc(100dvh - 24px);min-width:0;min-height:0;margin:auto;padding:0;border:1px solid var(--line);border-radius:14px;background:var(--bg);color:var(--text);box-shadow:var(--shadow);overflow:hidden}dialog[open]{display:flex;flex-direction:column}dialog::backdrop{background:#10213b66;backdrop-filter:blur(3px)}header{display:flex;align-items:center;gap:12px;padding:14px 18px;border-bottom:1px solid var(--line);flex:none}h2{font-size:16px;font-weight:650;margin:0;flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.close{border:0;border-radius:7px;background:var(--soft);width:28px;height:28px;flex:none;font-size:20px;line-height:1}.body{padding:18px;overflow:auto;overscroll-behavior:contain;min-height:0;overflow-wrap:anywhere}footer{flex:none;max-height:35dvh;overflow:auto;padding:12px 18px;border-top:1px solid var(--line)}::slotted([slot=footer]){display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;max-width:100%}@media(max-height:300px){header{padding:8px 12px}.body{padding:12px}footer{padding:8px 12px}}`, '<dialog part="dialog"><header><h2></h2><button class="close" type="button" aria-label="关闭">×</button></header><div class="body" part="body"><slot></slot></div><footer><slot name="footer"></slot></footer></dialog>');
      this.dialog = this.shadowRoot.querySelector('dialog'); this.control = this.shadowRoot.querySelector('.close');
      this.dialog.setAttribute('aria-labelledby', 'title'); this.shadowRoot.querySelector('h2').id = 'title';
      this.control.addEventListener('click', () => this.close());
      this.dialog.addEventListener('cancel', event => { event.preventDefault(); this.close(); });
      this.dialog.addEventListener('close', () => { if (!this.dialog.open) { this.removeAttribute('open'); fire(this, 'change', false); this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true })); } });
      this.shadowRoot.querySelector('slot[name=footer]').addEventListener('slotchange', event => { this.shadowRoot.querySelector('footer').hidden = !event.target.assignedNodes().length; });
    }
    get open() { return this.hasAttribute('open'); }
    set open(value) { boolean(this, 'open', value); }
    showModal() { this.open = true; }
    close() { this.open = false; }
    release() { if (this.dialog.open) this.dialog.close(); }
    sync() {
      if (!this.dialog) return;
      this.shadowRoot.querySelector('h2').textContent = this.getAttribute('title') || this.getAttribute('label') || '提示';
      const width = Number(this.getAttribute('width')); this.dialog.style.setProperty('--width', (width > 0 ? width : 560) + 'px');
      this.shadowRoot.querySelector('footer').hidden = !this.querySelector('[slot=footer]');
      if (this.open && !this.dialog.open && this.isConnected) { modalOrder.set(this.dialog, ++modalSerial); this.dialog.showModal(); } else if (!this.open && this.dialog.open) this.dialog.close();
    }
  }
  for (const [name, Class] of Object.entries({ button: Button, input: Input, select: Select, switch: Switch, dialog: Dialog })) customElements.define('xt-' + name, Class);
}

// Vue 只负责属性与事件适配，视觉、焦点、键盘、浮层始终由同一底层控件实现。
function vueComponents(Vue) {
  const { h } = Vue;
  return Object.fromEntries(names.map(kind => ['X' + kind[0].toUpperCase() + kind.slice(1), {
    inheritAttrs: false,
    props: { modelValue: [String, Number, Boolean], options: Array, disabled: Boolean, label: String, placeholder: String, variant: String, title: String, type: String },
    emits: ['update:modelValue', 'input', 'change', 'click', 'close'],
    setup(props, { attrs, slots, emit }) {
      registerElements();
      const update = event => {
        if (event.target !== event.currentTarget) return;
        let value = event.detail?.value;
        if (kind === 'select') value = props.options?.find(o => String(o.value) === String(value))?.value ?? value;
        if (kind !== 'input' || event.type === 'input') emit('update:modelValue', value);
        emit(event.type, value);
      };
      return () => h('xt-' + kind, {
        ...attrs, disabled: props.disabled || undefined, label: props.label, placeholder: props.placeholder, variant: props.variant, title: props.title, type: props.type,
        ...(kind === 'dialog' ? { open: !!props.modelValue } : kind === 'switch' ? { checked: !!props.modelValue } : props.modelValue !== undefined ? { value: props.modelValue } : {}),
        ...(kind === 'select' && props.options ? { options: props.options } : {}),
        onInput: kind === 'input' ? update : undefined, onChange: kind === 'button' ? undefined : update,
        onClick: kind === 'button' ? event => emit('click', event) : undefined,
        onClose: kind === 'dialog' ? () => emit('close') : undefined,
      }, [slots.default?.(), slots.footer ? h('div', { slot: 'footer' }, slots.footer()) : null]);
    },
  }]));
}

export function createWidgetUI(options = {}) {
  let disposed = false, style;
  const cleanups = new Set();
  const enhancedRoots = new WeakMap();
  const owner = { theme: options.theme };
  const feedback = new Set();
  const check = () => { if (disposed) throw Error('组件库已销毁'); };
  function register() {
    check(); registerElements();
    if (!style) {
      if (!libraries.size) { originalTheme = document.documentElement.getAttribute('data-xt-ui-theme'); document.addEventListener('focusin', recordModalFocus, true); }
      libraries.add(owner);
      style = document.createElement('style'); style.textContent = 'html[data-xt-ui-theme=dark]{--xt-ui-bg:#1d2635;--xt-ui-soft:#263245;--xt-ui-text:#e7edf6;--xt-ui-muted:#9baac0;--xt-ui-line:#3c4960;--xt-ui-accent:#8aabff;--xt-ui-hover:#2e4161;--xt-ui-on-accent:#10203a;color-scheme:dark}'; document.head.append(style);
      setTheme(owner.theme || document.documentElement.getAttribute('data-xt-ui-theme') || 'light');
    }
  }
  function setTheme(theme) { check(); owner.theme = theme === 'dark' ? 'dark' : 'light'; document.documentElement.setAttribute('data-xt-ui-theme', owner.theme); }
  // 提示在当前文档的顶层显示；不触碰系统通知权限，也不跳出组件 iframe。
  function notice(kind, input, extra = {}) {
    register();
    let config = { ...(typeof input === 'string' ? { message: input } : input), ...extra };
    if (!feedbackHub) {
      const host = document.createElement('div'); host.dataset.xtUiFeedbackHub = '';
      const shadow = host.attachShadow({ mode: 'open' });
      shadow.innerHTML = '<style>' + base + `:host{display:contents}.stack{position:fixed;inset:10px auto auto 10px;margin:0;width:calc(100vw - 20px);max-width:calc(100vw - 20px);max-height:calc(100dvh - 20px);min-height:0;overflow:auto;overscroll-behavior:contain;padding:2px;border:0;background:transparent;pointer-events:none;scrollbar-width:thin}.panel{pointer-events:auto;display:flex;gap:10px;align-items:flex-start;width:max-content;max-width:100%;margin:0 auto 8px;padding:12px 14px;border:1px solid var(--line);border-radius:10px;box-shadow:0 4px 16px #132b5020;background:var(--bg);color:var(--text);font:13px/1.5 var(--xt-ui-font,system-ui,sans-serif);overflow-wrap:anywhere}.panel:last-child{margin-bottom:0}.panel.notification{width:340px;margin-right:0}.content{flex:1;min-width:0;white-space:pre-wrap}strong{display:block;margin-bottom:3px}button{border:0;background:transparent;color:var(--muted);font-size:18px;line-height:20px;padding:0 2px;flex:none}.icon{color:var(--accent);font-weight:bold;flex:none}.success .icon{color:#19835b}.error .icon{color:#d74d61}.warning .icon{color:#b97816}.loading .icon{width:15px;height:15px;margin-top:3px;border:2px solid var(--line);border-top-color:var(--accent);border-radius:50%;animation:spin .8s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.loading .icon{animation:none}}` + '</style><div class="stack" popover="manual"></div>';
      feedbackHub = { host, stack: shadow.querySelector('.stack') };
    }
    const hub = feedbackHub, parent = topModal() || document.body;
    // 消息、加载、通知以及不同库实例共用可滚动队列，超长内容也不会挤出关闭按钮。
    if (hub.host.parentNode !== parent) parent.append(hub.host);
    if (!hub.stack.matches(':popover-open')) hub.stack.showPopover();
    const panel = document.createElement('div'); panel.dataset.xtUiFeedback = kind;
    panel.innerHTML = '<span class="icon" aria-hidden="true"></span><div class="content"><strong></strong><span class="message-text"></span></div><button aria-label="关闭提示" type="button">×</button>';
    hub.stack.append(panel);
    let timer, closed = false;
    const entry = { close };
    function close() {
      if (closed) return; closed = true; clearTimeout(timer); feedback.delete(entry); panel.remove();
      if (!hub.stack.children.length) { hub.host.remove(); if (feedbackHub === hub) feedbackHub = undefined; }
    }
    function schedule() { clearTimeout(timer); const duration = Number(config.duration ?? (kind === 'loading' ? 0 : kind === 'notification' ? 4500 : 3000)); if (duration > 0) timer = setTimeout(close, duration); }
    function render() {
      const type = kind === 'loading' ? 'loading' : ['success', 'warning', 'error', 'info'].includes(config.type) ? config.type : 'info';
      panel.className = 'panel ' + kind + ' ' + type; panel.setAttribute('role', type === 'error' ? 'alert' : 'status'); panel.setAttribute('aria-atomic', 'true');
      panel.querySelector('strong').textContent = String(config.title || ''); panel.querySelector('strong').hidden = !config.title;
      panel.querySelector('.message-text').textContent = String(config.message ?? ''); panel.querySelector('.icon').textContent = ({ success: '✓', error: '!', warning: '!', info: 'i', loading: '' })[type];
      schedule();
    }
    feedback.add(entry); render(); panel.scrollIntoView({ block: 'nearest' });
    panel.querySelector('button').onclick = close; panel.onmouseenter = () => clearTimeout(timer); panel.onmouseleave = schedule;
    return Object.freeze({ close, update(next) { if (closed || disposed) return; config = { ...config, ...(typeof next === 'string' ? { message: next } : next) }; render(); } });
  }
  const message = (input, extra) => notice('message', input, extra);
  for (const type of ['success', 'error', 'warning', 'info']) message[type] = (input, extra) => message(input, { ...extra, type });
  const notification = input => notice('notification', input);
  const loading = input => notice('loading', input);
  // 原生 select 继续承担值、表单和业务事件，仅将可见交互交给共享控件。
  function enhance(root) {
    register(); if (!root?.querySelectorAll) throw Error('enhance 需要 DOM 容器');
    if (enhancedRoots.has(root)) return enhancedRoots.get(root);
    const handles = new Map();
    function upgrade(select) {
      if (select.multiple || select.size > 1 || enhanced.has(select)) return;
      enhanced.add(select);
      const custom = document.createElement('xt-select'), originalStyle = select.getAttribute('style'), originalTab = select.getAttribute('tabindex'), originalAria = select.getAttribute('aria-hidden');
      const abort = new AbortController(), descriptors = new Map();
      const sync = () => {
        custom.options = Array.from(select.options).map(o => ({ value: o.value, label: o.label, disabled: o.disabled || o.parentElement?.tagName === 'OPTGROUP' && o.parentElement.disabled, group: o.parentElement?.tagName === 'OPTGROUP' ? o.parentElement.label : '' }));
        custom.value = select.value; custom.disabled = select.matches(':disabled'); custom.setAttribute('label', select.getAttribute('aria-label') || Array.from(select.labels || []).map(l => l.textContent).join(' ') || select.name || '请选择');
      };
      for (const name of ['value', 'selectedIndex']) {
        const own = Object.getOwnPropertyDescriptor(select, name), inherited = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, name);
        if (own && !own.configurable || !inherited?.set) continue;
        descriptors.set(name, own); Object.defineProperty(select, name, { configurable: true, get() { return (own?.get || inherited.get).call(this); }, set(value) { (own?.set || inherited.set).call(this, value); sync(); } });
      }
      select.before(custom); Object.assign(select.style, { position: 'absolute', width: '1px', height: '1px', opacity: '0', clipPath: 'inset(50%)', pointerEvents: 'none' }); select.tabIndex = -1; select.setAttribute('aria-hidden', 'true');
      custom.addEventListener('change', event => { event.stopPropagation(); select.value = custom.value; select.dispatchEvent(new Event('input', { bubbles: true })); select.dispatchEvent(new Event('change', { bubbles: true })); });
      custom.addEventListener('input', event => event.stopPropagation());
      select.addEventListener('change', sync, { signal: abort.signal }); select.addEventListener('input', sync, { signal: abort.signal });
      select.form?.addEventListener('reset', () => queueMicrotask(() => { if (!abort.signal.aborted) sync(); }), { signal: abort.signal });
      select.addEventListener('invalid', event => { event.preventDefault(); custom.focus(); }, { signal: abort.signal });
      for (const label of select.labels || []) label.addEventListener('click', event => { if (event.target !== select) { event.preventDefault(); custom.focus(); } }, { signal: abort.signal });
      const observer = new MutationObserver(sync); observer.observe(select, { subtree: true, childList: true, characterData: true, attributes: true });
      for (let ancestor = select.parentElement; ancestor; ancestor = ancestor.parentElement) if (ancestor.tagName === 'FIELDSET') observer.observe(ancestor, { attributes: true, attributeFilter: ['disabled'] });
      const destroy = () => { enhanced.delete(select); observer.disconnect(); abort.abort(); custom.remove(); for (const [name, descriptor] of descriptors) { if (descriptor) Object.defineProperty(select, name, descriptor); else delete select[name]; } for (const [name, value] of [['style', originalStyle], ['tabindex', originalTab], ['aria-hidden', originalAria]]) { if (value === null) select.removeAttribute(name); else select.setAttribute(name, value); } };
      destroy.sync = sync; handles.set(select, destroy); sync();
    }
    function scan() { for (const [select, destroy] of handles) { if (!root.contains(select) || select.multiple || select.size > 1) { handles.delete(select); destroy(); } else destroy.sync(); } if (root.matches?.('select')) upgrade(root); for (const select of root.querySelectorAll('select')) upgrade(select); }
    scan(); const observer = new MutationObserver(scan); observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'multiple', 'size'] });
    const destroy = () => { observer.disconnect(); for (const fn of handles.values()) fn(); handles.clear(); cleanups.delete(destroy); enhancedRoots.delete(root); };
    cleanups.add(destroy); enhancedRoots.set(root, destroy); return destroy;
  }
  const components = options.vue ? vueComponents(options.vue) : null;
  return {
    register, enhance, setTheme, components, message, notification, loading,
    install(app, Vue = options.vue) { register(); if (!Vue?.h) throw Error('Vue 用法需要声明 @vue true'); for (const [name, component] of Object.entries(components || vueComponents(Vue))) app.component(name, component); },
    dispose() { if (disposed) return; for (const entry of [...feedback]) entry.close(); for (const cleanup of [...cleanups]) cleanup(); libraries.delete(owner); style?.remove(); if (!libraries.size && style) { document.removeEventListener('focusin', recordModalFocus, true); for (const node of [...live]) node.release?.(); if (originalTheme === null) document.documentElement.removeAttribute('data-xt-ui-theme'); else document.documentElement.setAttribute('data-xt-ui-theme', originalTheme); } else if (style) document.documentElement.setAttribute('data-xt-ui-theme', [...libraries].at(-1).theme); disposed = true; },
  };
}
