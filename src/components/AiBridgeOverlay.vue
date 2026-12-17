<script setup lang="ts">
import { computed, ref } from 'vue'
import { useAiBridgeStore } from '../ai-ui'
import { bridgeStatusText, formatConnectedDuration } from '../ai-protocol'

const emit = defineEmits<{ (event: 'open-settings-page'): void }>()
const store = useAiBridgeStore()
const { settings, state, error } = store
const busy = ref(false)

const showIndicator = computed(() => !!settings.value?.enabled && settings.value.showIndicator !== false)
// 首次打开不主动弹出 AI 引导，仅在用户开启连接后显示实际配对请求。
const pairingOpen = computed(() => !!settings.value?.enabled && state.value?.status === 'pairing' && !!state.value?.bridge)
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
// 身份由宿主按当前 browserId 获取；确认按钮与配对请求使用同一份身份快照。
const pairingClients = computed(() => state.value?.bridge?.pairingClients || [])
const pairingReady = computed(() => !!state.value?.bridge?.pairingRevision && pairingClients.value.length > 0)

async function acceptPairing() {
  if (busy.value || !pairingReady.value) return
  busy.value = true
  try {
    await store.pair({
      bridgeId: state.value!.bridge!.bridgeId,
      pairId: state.value!.bridge!.pairId,
      browserId: state.value!.browser.id,
      pairingRevision: state.value!.bridge!.pairingRevision!,
    })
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
        <div v-for="client in pairingClients" :key="client.id"
          ><dt>客户端 / 模型</dt><dd>{{ client.name }} / {{ client.model }}</dd></div
        >
        <div v-if="!pairingReady"><dt>客户端 / 模型</dt><dd>等待 AI 上报客户端和模型</dd></div>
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
        <button type="button" class="ai-bridge-primary" :disabled="busy || !pairingReady" @click="acceptPairing">允许连接</button>
      </footer>
    </section>
  </div>
</template>
