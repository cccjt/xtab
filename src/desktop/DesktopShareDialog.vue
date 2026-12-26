<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps<{ name: string; url: string; version?: string }>()
const emit = defineEmits<{ close: []; copied: [] }>()

const dialog = ref<HTMLElement>()
const linkInput = ref<HTMLInputElement>()
const copyState = ref<'' | 'done' | 'failed'>('')
let previous: Element | null = null
let copyTimer: ReturnType<typeof setTimeout> | undefined

/** 选中链接文本，便于用户手动复制或替换。 */
function selectLink() {
  linkInput.value?.focus()
  linkInput.value?.select()
}

/** 复制专用链接；剪贴板被拒绝时退回隐藏文本框复制，仍失败则提示手动复制。 */
async function copyLink() {
  if (!props.url) return
  let ok = false
  try {
    await navigator.clipboard.writeText(props.url)
    ok = true
  } catch {
    /* 剪贴板权限被拒绝时尝试传统复制路径。 */
  }
  if (!ok) {
    const area = document.createElement('textarea')
    area.value = props.url
    area.setAttribute('readonly', '')
    area.style.cssText = 'position:fixed;left:-9999px;top:0'
    document.body.append(area)
    area.select()
    try {
      ok = document.execCommand('copy')
    } catch {
      ok = false
    }
    area.remove()
  }
  copyState.value = ok ? 'done' : 'failed'
  clearTimeout(copyTimer)
  copyTimer = setTimeout(() => {
    copyState.value = ''
  }, 2200)
  if (ok) emit('copied')
  else selectLink()
}

/** 弹窗独占 Esc 和 Tab；阻止桌面快捷键透传到被遮住的桌面。 */
function keyboard(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    emit('close')
    return
  }
  if (event.key === 'Tab') {
    const nodes = [...(dialog.value?.querySelectorAll<HTMLElement>('input,button,a,[tabindex="0"]') ?? [])].filter(
      (element) => !element.hasAttribute('disabled'),
    )
    if (!nodes.length) return
    const index = nodes.indexOf(document.activeElement as HTMLElement)
    event.preventDefault()
    if (event.shiftKey) nodes[(index <= 0 ? nodes.length : index) - 1]?.focus()
    else nodes[(index + 1) % nodes.length]?.focus()
    return
  }
  if ((event.ctrlKey || event.metaKey) && ['s', 'g', 'f'].includes(event.key.toLowerCase())) {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
}

onMounted(async () => {
  previous = document.activeElement
  document.addEventListener('keydown', keyboard, true)
  await nextTick()
  selectLink()
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', keyboard, true)
  clearTimeout(copyTimer)
  if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
})
</script>

<template>
  <div class="own-share-mask" @click.self="emit('close')">
    <section ref="dialog" class="own-share-dialog" role="dialog" aria-modal="true" aria-label="分享组件">
      <header class="own-share-head">
        <div>
          <h2>分享组件</h2>
          <p>对方打开链接即可查看组件详情，已安装 xTab 扩展时自动使用扩展打开。</p>
        </div>
        <button type="button" class="own-share-close" aria-label="关闭分享" @click="emit('close')">×</button>
      </header>
      <div class="own-share-target">
        <strong>{{ name || '组件' }}</strong>
        <span v-if="version">v{{ version }}</span>
      </div>
      <label class="own-share-link">
        <span>分享链接</span>
        <div class="own-share-copy-line">
          <input ref="linkInput" readonly :value="url" aria-label="分享链接" spellcheck="false" @focus="selectLink" @click="selectLink" />
          <button type="button" class="own-share-copy" @click="copyLink">{{ copyState === 'done' ? '已复制' : '复制' }}</button>
        </div>
      </label>
      <p v-if="copyState === 'failed'" class="own-share-error" role="alert">复制失败，请手动选中链接复制。</p>
      <p class="own-share-note">链接指向网页端组件详情；分享仅包含已审核通过的组件（含待上架的仅分享组件），不包含你的账号、本地数据与设置。</p>
      <footer class="own-share-foot">
        <button type="button" class="own-share-done" @click="emit('close')">关闭</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
/* 分享弹窗沿用桌面主题变量，宽高受视口约束，内容超出时仅弹窗内部滚动。 */
.own-share-mask {
  position: fixed;
  /* 分享入口位于组件详情顶栏（商城遮罩 z-index 4000），需压在商城之上。 */
  z-index: 4500;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 16px;
  box-sizing: border-box;
  background: rgba(0, 0, 0, 0.32);
}
.own-share-dialog {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: min(520px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px);
  overflow: auto;
  padding: 18px;
  box-sizing: border-box;
  border-radius: 16px;
  border: 1px solid var(--d-border-color, rgba(60, 60, 67, 0.2));
  background: var(--d-bg-panel, #fff);
  color: var(--d-main, #1f2733);
  box-shadow: var(--d-shadow-dialog, 0 20px 60px rgba(0, 0, 0, 0.3));
  font-size: 13px;
}
.own-share-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}
.own-share-head > div {
  flex: 1;
  min-width: 0;
}
.own-share-head h2 {
  margin: 0;
  font-size: 16px;
  line-height: 22px;
}
.own-share-head p {
  margin: 6px 0 0;
  color: var(--d-label-2, rgba(60, 60, 67, 0.6));
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.own-share-close {
  flex: none;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 8px;
  background: var(--d-bg-inset, #f2f2f7);
  color: inherit;
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}
.own-share-target {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--d-bg-inset, #f2f2f7);
}
.own-share-target strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}
.own-share-target span {
  flex: none;
  color: var(--d-label-2, rgba(60, 60, 67, 0.6));
  font-size: 12px;
}
.own-share-link {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
  color: var(--d-label-2, rgba(60, 60, 67, 0.6));
  font-size: 12px;
}
.own-share-copy-line {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.own-share-copy-line input {
  flex: 1;
  min-width: 0;
  height: 36px;
  padding: 0 10px;
  box-sizing: border-box;
  border: 1px solid var(--d-border-color, rgba(60, 60, 67, 0.29));
  border-radius: 8px;
  outline: none;
  background: var(--d-bg-panel, #fff);
  color: inherit;
  font: inherit;
  font-size: 12px;
}
.own-share-copy-line input:focus {
  outline: none !important;
  border-color: #1890ff;
}
.own-share-copy {
  flex: none;
  height: 36px;
  padding: 0 16px;
  border: 0;
  border-radius: 8px;
  background: #1890ff;
  color: #fff;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.own-share-copy:hover {
  background: #3aa0ff;
}
.own-share-error {
  margin: -6px 0 0;
  color: #e5484d;
  font-size: 12px;
  line-height: 18px;
}
.own-share-note {
  margin: 0;
  color: var(--d-label-2, rgba(60, 60, 67, 0.6));
  font-size: 12px;
  line-height: 18px;
  overflow-wrap: anywhere;
}
.own-share-foot {
  display: flex;
  justify-content: flex-end;
}
.own-share-done {
  height: 32px;
  padding: 0 16px;
  border: 0;
  border-radius: 8px;
  background: var(--d-bg-inset, #f2f2f7);
  color: inherit;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
</style>
