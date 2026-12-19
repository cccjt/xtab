<script setup lang="ts">
import { computed, ref } from 'vue'
import { useAiBridgeStore } from '../ai-ui'
import { aiIntentText, bridgeStatusText, formatConnectedDuration } from '../ai-protocol'

const emit = defineEmits<{ (event: 'open-ai-dialog'): void }>()
const store = useAiBridgeStore()
const { settings, state, error } = store
const busy = ref(false)

const showIndicator = computed(() => !!settings.value?.enabled && settings.value.showIndicator !== false)
// 仅 AI 显式申请连接时弹出；已配对后其他客户端申请仍逐个弹出确认。
const pairingRequest = computed(() => state.value?.bridge?.pairingRequest || null)
const pendingCount = computed(() => state.value?.bridge?.pairingRequests?.length || (pairingRequest.value ? 1 : 0))
const pairingOpen = computed(() => !!settings.value?.enabled && !!pairingRequest.value)
const tipClients = computed(() => {
  const browser = state.value?.browsers?.find((item) => item.id === state.value?.browser?.id)
  const intents = browser?.intents || []
  const clients = state.value?.clients || []
  if (clients.length) {
    // 每个客户端单独一行，声明缩进显示在对应客户端下面。
    return clients.map((client) => ({
      ...client,
      intents: intents.filter((intent) => intent.clientId === client.id),
    }))
  }
  // 身份快照短暂缺失时仍按声明里的客户端分组展示，不能把已声明的目标隐藏掉。
  const grouped = new Map<string, { id: string; name: string; model: string; intents: typeof intents }>()
  for (const intent of intents) {
    const entry = grouped.get(intent.clientId) || {
      id: intent.clientId,
      name: intent.clientName || 'AI 客户端',
      model: '',
      intents: [],
    }
    entry.intents.push(intent)
    grouped.set(intent.clientId, entry)
  }
  return [...grouped.values()]
})
const pairingBadge = computed(() => {
  if (pendingCount.value > 1) return `第 1 / ${pendingCount.value} 个申请`
  return settings.value?.paired ? '新客户端' : '首次配对'
})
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
const browserLabel = computed(() => String(state.value?.browser?.label || ''))
const pairCode = computed(() => String(state.value?.bridge?.pairId || ''))
// 申请由桥接校验身份，弹窗只展示并确认这份快照。
const pairingReady = computed(() => !!pairingRequest.value?.requestId && !!pairingRequest.value.client.id)

async function acceptPairing() {
  if (busy.value || !pairingReady.value) return
  busy.value = true
  try {
    await store.pair({
      bridgeId: state.value!.bridge!.bridgeId,
      pairId: state.value!.bridge!.pairId,
      browserId: state.value!.browser.id,
      requestId: pairingRequest.value!.requestId,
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

/** 状态条点击直接打开独立 AI 连接弹窗，不再跳到设置页。 */
function openAiDialog() {
  emit('open-ai-dialog')
}
</script>

<template>
  <div v-if="showIndicator" class="ai-bridge-indicator" :class="indicatorTone">
    <button type="button" class="ai-bridge-pill" :aria-label="indicatorText + '，点击打开 AI 连接'" @click="openAiDialog">
      <span class="ai-bridge-dot" aria-hidden="true" />
      <span>{{ indicatorText }}</span>
    </button>
    <div class="ai-bridge-tip" role="tooltip">
      <strong>{{ browserLabel || '当前浏览器' }}</strong>
      <div v-for="client in tipClients" :key="client.id" class="ai-bridge-client">
        <span>{{ client.name }} / {{ client.model || '模型未上报' }}</span>
        <span
          v-for="intent in client.intents"
          :key="intent.id || intent.target + ':' + intent.updatedAt"
          class="ai-bridge-intent"
          >{{ aiIntentText(intent, false) }}</span
        >
      </div>
      <span>端口 {{ port }}{{ connectedFor ? ' · 已连接 ' + connectedFor : '' }}</span>
      <span v-if="state?.lastActivity">最近活动 {{ new Date(state.lastActivity).toLocaleTimeString() }}</span>
      <span v-if="error" class="is-error">{{ error }}</span>
      <span>点击打开 AI 连接</span>
    </div>
  </div>

  <div v-if="pairingOpen" class="ai-bridge-overlay" role="presentation">
    <section class="ai-bridge-dialog" role="dialog" aria-modal="true" aria-label="允许 AI 连接 xTab">
      <header>
        <h2>允许 AI 连接 xTab？</h2>
        <span class="ai-bridge-badge">{{ pairingBadge }}</span>
      </header>
      <dl class="ai-bridge-facts">
        <div><dt>客户端 / 模型</dt><dd>{{ pairingRequest?.client.name }} / {{ pairingRequest?.client.model }}</dd></div>
        <div
          ><dt>桥接</dt><dd>{{ state?.bridge?.name || 'xTab AI Bridge' }}</dd></div
        >
        <div
          ><dt>端口</dt><dd>127.0.0.1:{{ port }}</dd></div
        >
        <div
          ><dt>配对码</dt><dd>{{ pairCode }}（4 位数字，与 AI 终端输出一致）</dd></div
        >
        <div
          ><dt>浏览器</dt><dd>{{ browserLabel }}</dd></div
        >
      </dl>
      <p v-if="error" class="ai-bridge-error" role="alert">{{ error }}</p>
      <p class="ai-bridge-note">
        {{ pendingCount > 1 ? '确认后继续处理下一个客户端申请。' : '' }}如果这不是你刚刚启动的 AI 服务，请拒绝。
      </p>
      <footer>
        <button type="button" class="ai-bridge-ghost" :disabled="busy" @click="rejectPairing">拒绝</button>
        <button type="button" class="ai-bridge-primary" :disabled="busy || !pairingReady" @click="acceptPairing">允许连接</button>
      </footer>
    </section>
  </div>
</template>
