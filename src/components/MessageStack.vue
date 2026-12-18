<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { ArrowUpRight, BellRing, Megaphone, MessageSquare, Sparkles, X } from 'lucide-vue-next'
import type { XtabMessage } from '../message-center'

const props = defineProps<{ messages: XtabMessage[] }>()
const emit = defineEmits<{ dismiss: [id: number] }>()
const detail = ref<XtabMessage | null>(null)
const dialog = ref<HTMLElement>()

/** 消息类型对应的标签、图标与配色，客户端与后台使用同一套类型值。 */
const META = {
  service: { label: '客服消息', icon: MessageSquare, tone: 'service' },
  activity: { label: '活动消息', icon: Megaphone, tone: 'activity' },
  update: { label: '更新消息', icon: Sparkles, tone: 'update' },
} as const

/** 取类型展示信息；未知类型按更新消息兜底，避免旧缓存导致渲染失败。 */
function meta(type: string) {
  return META[type as keyof typeof META] || META.update
}

/** 时间按浏览器本地时区展示，异常值不显示。 */
function timeLabel(value?: string) {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

/** 打开当前这条消息的详情；只展示这一条，不提供历史消息中心。 */
async function open(message: XtabMessage) {
  detail.value = message
  await nextTick()
  dialog.value?.focus()
}

/** 关闭详情弹层。 */
function close() {
  detail.value = null
}

/** 关闭单条右下角窗体；消息在弹出时已标记已读，此处只移除界面。 */
function dismiss(id: number) {
  emit('dismiss', id)
}

const visible = computed(() => props.messages)
</script>

<template>
  <!-- 右下角新消息堆叠：全部未读逐条展示，超出视口在容器内滚动。 -->
  <div v-if="visible.length" class="xtab-message-stack" role="region" aria-label="新消息">
    <article
      v-for="message in visible"
      :key="message.id"
      class="xtab-message-card"
      :class="'is-' + meta(message.type).tone"
      tabindex="0"
      role="button"
      :aria-label="`查看消息：${message.title}`"
      @click="open(message)"
      @keydown.enter.prevent="open(message)"
    >
      <!-- 关闭只移除窗体，不改变已读状态。 -->
      <button type="button" class="xtab-message-close" aria-label="关闭消息" @click.stop="dismiss(message.id)">
        <X :size="14" aria-hidden="true" />
      </button>
      <div class="xtab-message-head">
        <component :is="meta(message.type).icon" :size="15" aria-hidden="true" />
        <span class="xtab-message-type">{{ meta(message.type).label }}</span>
        <time v-if="timeLabel(message.time)">{{ timeLabel(message.time) }}</time>
      </div>
      <h4 class="xtab-message-title">{{ message.title }}</h4>
      <p class="xtab-message-content">{{ message.content }}</p>
      <span class="xtab-message-more"><BellRing :size="12" aria-hidden="true" />点击查看详情</span>
    </article>
  </div>

  <!-- 消息详情：只看当前这一条，内容超长时在弹层内部滚动。 -->
  <div
    v-if="detail"
    class="xtab-message-detail"
    tabindex="-1"
    role="dialog"
    aria-modal="true"
    :aria-label="detail.title"
    @click.self="close"
    @keydown.esc.stop="close"
  >
    <section ref="dialog" class="xtab-message-detail-body" tabindex="-1">
      <header class="xtab-message-detail-head">
        <div class="xtab-message-head">
          <component :is="meta(detail.type).icon" :size="16" aria-hidden="true" />
          <span class="xtab-message-type">{{ meta(detail.type).label }}</span>
          <time v-if="timeLabel(detail.time)">{{ timeLabel(detail.time) }}</time>
        </div>
        <button type="button" class="xtab-message-close is-inline" aria-label="关闭消息详情" @click="close">
          <X :size="16" aria-hidden="true" />
        </button>
      </header>
      <div class="xtab-message-detail-scroll">
        <h3>{{ detail.title }}</h3>
        <p class="xtab-message-detail-content">{{ detail.content }}</p>
      </div>
      <footer class="xtab-message-detail-foot">
        <a v-if="detail.link" class="xtab-message-link" :href="detail.link" target="_blank" rel="noopener noreferrer">
          查看详情
          <ArrowUpRight :size="14" aria-hidden="true" />
        </a>
        <button type="button" class="xtab-message-confirm" @click="close">关闭</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
/* 右下角堆叠容器避开同步提示与 AI 状态条；尺寸受视口约束。 */
.xtab-message-stack {
  position: fixed;
  right: 18px;
  bottom: 140px;
  z-index: 1900;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: min(340px, calc(100vw - 36px));
  max-height: calc(100vh - 160px);
  overflow-y: auto;
  padding: 2px;
  box-sizing: border-box;
}
.xtab-message-card {
  position: relative;
  flex: none;
  padding: 12px 34px 12px 14px;
  border: 1px solid #e6eaf0;
  border-left: 3px solid #3b82f6;
  border-radius: 12px;
  background: #fff;
  color: #222;
  box-shadow: 0 8px 28px rgba(15, 23, 42, 0.18);
  cursor: pointer;
  box-sizing: border-box;
  transition:
    transform 0.15s ease,
    box-shadow 0.15s ease;
}
.xtab-message-card:hover {
  transform: translateY(-1px);
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.22);
}
.xtab-message-card:focus-visible {
  outline: 2px solid var(--primary-color, #1890ff);
  outline-offset: 2px;
}
.xtab-message-card.is-activity {
  border-left-color: #f59e0b;
}
.xtab-message-card.is-update {
  border-left-color: #10b981;
}
.xtab-message-close {
  position: absolute;
  top: 8px;
  right: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #8b93a1;
  cursor: pointer;
}
.xtab-message-close:hover {
  background: rgba(15, 23, 42, 0.08);
  color: #333;
}
.xtab-message-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: #3b82f6;
  font-size: 12px;
  line-height: 1.4;
}
.xtab-message-card.is-activity .xtab-message-head {
  color: #d97706;
}
.xtab-message-card.is-update .xtab-message-head {
  color: #059669;
}
.xtab-message-head time {
  margin-left: auto;
  color: #98a2b3;
  font-size: 11px;
  white-space: nowrap;
}
.xtab-message-title {
  margin: 6px 0 4px;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.xtab-message-content {
  margin: 0;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
  color: #596273;
  font-size: 12px;
  line-height: 1.65;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.xtab-message-more {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-top: 8px;
  color: #8b93a1;
  font-size: 11px;
}
/* 暗色主题沿用桌面变量判断，消息窗体与桌面整体保持一致。 */
:global(.own-desktop.dark) .xtab-message-card {
  border-color: #3a3a3f;
  background: #222;
  color: #efefef;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
}
:global(.own-desktop.dark) .xtab-message-content {
  color: #a9b0bc;
}
:global(.own-desktop.dark) .xtab-message-close:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
}
/* 详情弹层受视口限制，标题固定、正文内部滚动、底部操作始终可见。 */
.xtab-message-detail {
  position: fixed;
  inset: 0;
  z-index: 10050;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(15, 23, 42, 0.48);
  box-sizing: border-box;
  outline: none;
}
.xtab-message-detail-body {
  display: flex;
  flex-direction: column;
  width: min(520px, 100%);
  max-height: calc(100vh - 48px);
  border-radius: 14px;
  background: #fff;
  color: #222;
  box-shadow: 0 24px 64px rgba(15, 23, 42, 0.35);
  overflow: hidden;
  outline: none;
  box-sizing: border-box;
}
.xtab-message-detail-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 18px;
  border-bottom: 1px solid #eef1f5;
}
.xtab-message-detail-head .xtab-message-head {
  flex: 1;
  min-width: 0;
}
.xtab-message-close.is-inline {
  position: static;
  flex: none;
}
.xtab-message-detail-scroll {
  min-height: 0;
  overflow-y: auto;
  padding: 18px;
  overscroll-behavior: contain;
}
.xtab-message-detail-scroll h3 {
  margin: 0 0 12px;
  font-size: 17px;
  font-weight: 600;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.xtab-message-detail-content {
  margin: 0;
  color: #4b5563;
  font-size: 13px;
  line-height: 1.8;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.xtab-message-detail-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 18px;
  border-top: 1px solid #eef1f5;
}
.xtab-message-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-right: auto;
  color: var(--primary-color, #1890ff);
  font-size: 12px;
  text-decoration: none;
}
.xtab-message-confirm {
  height: 32px;
  padding: 0 16px;
  border: 0;
  border-radius: 8px;
  background: var(--primary-color, #1890ff);
  color: #fff;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
:global(.own-desktop.dark) .xtab-message-detail-body {
  background: #222;
  color: #efefef;
}
:global(.own-desktop.dark) .xtab-message-detail-head,
:global(.own-desktop.dark) .xtab-message-detail-foot {
  border-color: #3a3a3f;
}
:global(.own-desktop.dark) .xtab-message-detail-content {
  color: #b8bfca;
}
@media (max-height: 480px) {
  .xtab-message-stack {
    bottom: 60px;
    max-height: calc(100vh - 72px);
  }
  .xtab-message-detail {
    padding: 10px;
  }
  .xtab-message-detail-body {
    max-height: calc(100vh - 20px);
  }
}
@media (max-width: 360px) {
  .xtab-message-stack {
    right: 10px;
    width: calc(100vw - 20px);
  }
  .xtab-message-detail {
    padding: 8px;
  }
  .xtab-message-detail-body {
    max-height: calc(100vh - 16px);
  }
}
</style>
