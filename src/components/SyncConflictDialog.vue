<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Download } from 'lucide-vue-next'
import { request } from '../bridge'
import type { ViewState } from '../coordinator'
import { friendlyError } from '../friendly-error'

const props = defineProps<{ state: ViewState; prepare?: () => Promise<void> }>()
const emit = defineEmits<{
  state: [state: ViewState]
  export: []
}>()

const busy = ref(false)
const failure = ref('')
const localButton = ref<HTMLButtonElement>(),
  cloudButton = ref<HTMLButtonElement>(),
  exportButton = ref<HTMLButtonElement>()
let active = true

// 备忘录冲突只替换备忘录，导出桌面备份不包含备忘录，因此只在桌面冲突时提供。
const notesOnly = computed(() => props.state.conflictSource === 'notes')
// 云端没有可解析快照时只能保留本机，禁止用空数据覆盖。
const cloudReady = computed(() => !!props.state.document.conflict?.snapshot)

/** 未选择前屏蔽宿主快捷键；Esc 不关闭，Tab 焦点始终留在弹窗内。 */
function keydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    return
  }
  if (event.key === 'Tab') {
    const list = [localButton.value, cloudButton.value, exportButton.value].filter((el): el is HTMLButtonElement => !!el && !el.disabled)
    if (list.length) {
      const current = list.indexOf(document.activeElement as HTMLButtonElement)
      const next = event.shiftKey ? list[(current <= 0 ? list.length : current) - 1] : list[(current + 1) % list.length]
      event.preventDefault()
      next?.focus()
    }
  }
  event.stopImmediatePropagation()
}

onMounted(() => {
  window.addEventListener('keydown', keydown, true)
  // 弹窗没有关闭按钮，打开后直接把焦点放到默认操作上。
  localButton.value?.focus()
})
onBeforeUnmount(() => {
  active = false
  window.removeEventListener('keydown', keydown, true)
})

/** 用户选定一端后立即交给协调器替换；替换前先等待桌面已提交的保存。 */
async function resolve(choice: 'local' | 'cloud') {
  if (busy.value) return
  busy.value = true
  failure.value = ''
  try {
    await props.prepare?.()
    if (!active) return
    const next = await request({
      type: 'resolve',
      key: props.state.key,
      version: props.state.document.version,
      choice,
    })
    if (!active) return
    emit('state', next)
  } catch (e) {
    failure.value = friendlyError(e, '冲突处理失败，请重试')
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <div class="sync-conflict-overlay">
    <section
      class="sync-conflict-dialog"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="sync-conflict-title"
      aria-describedby="sync-conflict-desc"
    >
      <h2 id="sync-conflict-title">两端都有更新</h2>
      <p id="sync-conflict-desc">{{
        notesOnly
          ? '备忘录在本机和云端都有更新。选择保留哪一份备忘录，未选择前不会继续同步。'
          : '选择保留哪一份桌面。替换前自动保留一份本地恢复副本，也可以先导出备份。'
      }}</p>
      <div class="sync-conflict-actions"
        ><button ref="localButton" type="button" :disabled="busy" @click="resolve('local')">使用本机</button
        ><button ref="cloudButton" type="button" :disabled="busy || !cloudReady" @click="resolve('cloud')">使用云端</button></div
      >
      <!-- 必须选择一端后才能继续，弹窗不提供关闭按钮。 -->
      <button v-if="!notesOnly" ref="exportButton" type="button" class="sync-conflict-export" :disabled="busy" @click="emit('export')"
        ><Download :size="14" />先导出本机备份</button
      >
      <p v-if="busy" class="sync-conflict-status" role="status">正在处理，请稍候…</p>
      <p v-if="failure" class="sync-conflict-error" role="alert">{{ failure }}</p>
    </section>
  </div>
</template>
