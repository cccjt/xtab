<script setup lang="ts">
import { computed, ref } from 'vue'
import { useAiBridgeStore } from '../ai-ui'
import { bridgeStatusText, formatConnectedDuration } from '../ai-protocol'

const emit = defineEmits<{ (event: 'open-settings-page'): void }>()
const store = useAiBridgeStore()
const { settings, state, error } = store
const busy = ref(false)

const showIndicator = computed(() => !!settings.value?.enabled && settings.value.showIndicator !== false)
const pairingOpen = computed(() => !!settings.value?.enabled && state.value?.status === 'pairing' && !!state.value?.bridge)
const showGuide = computed(() => !!settings.value && !settings.value.guideSeen && !settings.value.paired && !pairingOpen.value)
const indicatorText = computed(() => (state.value ? bridgeStatusText(state.value) : '正在读取 AI 连接状态'))
const indicatorTone = computed(() => {
  const status = state.value?.status
  if (status === 'active') return 'is-active'
  if (status === 'connected') return 'is-online'
  if (status === 'pairing') return 'is-pairing'
  if (status === 'error') return 'is-error'
  return 'is-waiting'
})
const port = computed(() => settings.value?.port || 17333)
const connectedFor = computed(() => formatConnectedDuration(state.value?.sessionStartedAt))
const browserText = computed(() => {
  const browser = state.value?.browser
  if (!browser) return ''
  return browser.label + (browser.version ? ' ' + browser.version : '')
})
const pairCode = computed(() => String(state.value?.bridge?.pairId || '').slice(0, 8))

async function update(patch: { enabled?: boolean; showIndicator?: boolean; guideSeen?: boolean; port?: number }) {
  if (busy.value) return false
  busy.value = true
  try {
    await store.update(patch)
    return true
  } catch {
    return false
  } finally {
    busy.value = false
  }
}

async function acceptPairing() {
  if (busy.value) return
  busy.value = true
  try {
    await store.pair()
  } catch {
    /* 错误由 store.error 展示。 */
  } finally {
    busy.value = false
  }
}

async function rejectPairing() {
  if (busy.value) return
  busy.value = true
  try {
    await store.rejectPairing()
  } catch {
    /* 错误由 store.error 展示。 */
  } finally {
    busy.value = false
  }
}

async function dismissGuide() {
  await update({ guideSeen: true })
}

async function enableFromGuide() {
  if (await update({ enabled: true, guideSeen: true })) emit('open-settings-page')
}

function openSettingsPage() {
  emit('open-settings-page')
}
</script>

<template>
  <div v-if="showIndicator" class="ai-bridge-indicator" :class="indicatorTone">
    <button type="button" class="ai-bridge-pill" :aria-label="indicatorText + '，点击打开设置页中的 AI 连接'" @click="openSettingsPage">
      <span class="ai-bridge-dot" aria-hidden="true" />
      <span>{{ indicatorText }}</span>
    </button>
    <div class="ai-bridge-tip" role="tooltip">
      <strong>{{ browserText || '当前浏览器' }}</strong>
      <span v-for="client in state?.clients || []" :key="client.id">{{ client.name }} / {{ client.model || '模型未上报' }}</span>
      <span>端口 {{ port }}{{ connectedFor ? ' · 已连接 ' + connectedFor : '' }}</span>
      <span v-if="state?.lastActivity">最近活动 {{ new Date(state.lastActivity).toLocaleTimeString() }}</span>
      <span v-if="error" class="is-error">{{ error }}</span>
      <span>点击打开设置页中的 AI 连接</span>
    </div>
  </div>

  <div v-if="pairingOpen" class="ai-bridge-overlay" role="presentation">
    <section class="ai-bridge-dialog" role="dialog" aria-modal="true" aria-label="允许 AI 连接 xTab">
      <header>
        <h2>允许 AI 连接 xTab？</h2>
        <span class="ai-bridge-badge">首次配对</span>
      </header>
      <p
        >本机 AI 桥接服务请求连接。允许后，AI 可以管理组件和标签页、读写网页 DOM 与存储、访问 Cookie、截图、运行脚本，并通过浏览器 API
        调试日志和网络请求。提交审核和删除组件前仍会先在对话里问你。</p
      >
      <dl class="ai-bridge-facts">
        <div
          ><dt>桥接</dt><dd>{{ state?.bridge?.name || 'xTab AI Bridge' }}</dd></div
        >
        <div
          ><dt>端口</dt><dd>127.0.0.1:{{ port }}</dd></div
        >
        <div
          ><dt>配对码</dt><dd>{{ pairCode }}…（与 AI 终端输出一致）</dd></div
        >
        <div
          ><dt>浏览器</dt><dd>{{ browserText }}</dd></div
        >
      </dl>
      <p v-if="error" class="ai-bridge-error" role="alert">{{ error }}</p>
      <p class="ai-bridge-note">如果这不是你刚刚启动的 AI 服务，请拒绝。</p>
      <footer>
        <button type="button" class="ai-bridge-ghost" :disabled="busy" @click="rejectPairing">拒绝</button>
        <button type="button" class="ai-bridge-primary" :disabled="busy" @click="acceptPairing">允许连接</button>
      </footer>
    </section>
  </div>

  <div v-else-if="showGuide" class="ai-bridge-overlay" role="presentation">
    <section class="ai-bridge-dialog" role="dialog" aria-modal="true" aria-label="让 AI 直接创建组件">
      <header>
        <h2>让 AI 直接创建组件</h2>
        <span class="ai-bridge-badge">新功能</span>
      </header>
      <p
        >开启后，把安装页链接发给 AI，它就能自己接入
        xTab：创建组件、修改已有组件、添加到桌面，并在你确认后提交审核。不需要打开组件编辑页。</p
      >
      <ul class="ai-bridge-list">
        <li>连接只走本机 127.0.0.1，不经过 xTab 云端。</li>
        <li>首次连接会在桌面弹出配对确认。</li>
        <li>扩展版支持网页、爬虫脚本和浏览器 API 调试；关闭连接后自动解除调试。</li>
        <li>AI 提交审核、删除或移除组件前，必须先问你。</li>
      </ul>
      <footer>
        <button type="button" class="ai-bridge-ghost" :disabled="busy" @click="dismissGuide">稍后</button>
        <button type="button" class="ai-bridge-primary" :disabled="busy" @click="enableFromGuide">开启 AI 连接</button>
      </footer>
    </section>
  </div>
</template>
