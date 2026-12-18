<script setup lang="ts">
import { inject, onBeforeUnmount, onMounted, ref } from 'vue'
import { LogIn, Send } from 'lucide-vue-next'
import { api, type Session } from '../auth'
import { readStore, watchStore } from '../storage'
import './settings-feedback.css'

/** 单条反馈：管理员回复后 status=1，并带回 replyContent 与 replyTime。 */
interface FeedbackRow {
  id: string
  content: string
  status: number
  replyContent?: string | null
  replyTime?: string | null
  createTime?: string | null
}

/** 后端 records/total 分页结构。 */
interface FeedbackPage {
  records: FeedbackRow[]
  total: number
}

const PAGE_SIZE = 10
const session = ref<Session | null>(null)
const content = ref('')
const rows = ref<FeedbackRow[]>([])
const total = ref(0)
const page = ref(1)
const loading = ref(false)
const submitting = ref(false)
const error = ref('')
const notice = ref('')
let stopWatch: (() => void) | undefined
// 请求代次：账号切换或重复刷新时丢弃迟到响应，避免把旧账号反馈显示给新账号。
let generation = 0
const settings = inject<{ openTab?: (tab: string) => void } | null>('desktopSettingsContext', null)

/** 未登录引导：切到「账号与同步」页登录，返回本页后自动加载反馈。 */
function goAccount(): void {
  settings?.openTab?.('account')
}

/** 读取当前会话；设置页的账号面板在另一页，重新进入本页时即可拿到最新登录状态。 */
async function readSession(): Promise<void> {
  session.value = (await readStore<Session | null>('session')) || null
}

/** 统一提取后端错误文案，非 Error 时给通用提示。 */
function reason(value: unknown): string {
  return value instanceof Error && value.message ? value.message : '请求失败，请稍后重试'
}

/** 读取当前账号的反馈列表；append=true 时加载下一页并追加。 */
async function load(append = false): Promise<void> {
  if (!session.value) return
  const seq = ++generation
  loading.value = true
  error.value = ''
  try {
    const result = await api<FeedbackPage>('/xtab/feedback', session.value.token, undefined, {
      current: String(page.value),
      size: String(PAGE_SIZE),
    })
    if (seq !== generation) return
    rows.value = append ? rows.value.concat(result.records) : result.records
    total.value = result.total
  } catch (value) {
    if (seq === generation) error.value = reason(value)
  } finally {
    if (seq === generation) loading.value = false
  }
}

/** 提交反馈；校验与服务层保持一致，成功后清空输入并从第一页刷新。 */
async function submit(): Promise<void> {
  if (!session.value || submitting.value) return
  const text = content.value.trim()
  if (text.length < 5) {
    error.value = '反馈内容至少 5 个字'
    return
  }
  if (text.length > 1000) {
    error.value = '反馈内容不能超过 1000 个字'
    return
  }
  submitting.value = true
  error.value = ''
  notice.value = ''
  try {
    await api('/xtab/feedback', session.value.token, { content: text })
    content.value = ''
    notice.value = '反馈已提交，客服回复后会显示在下方。'
    page.value = 1
    await load()
  } catch (value) {
    error.value = reason(value)
  } finally {
    submitting.value = false
  }
}

/** 加载更多历史反馈；失败时回退页码，避免下次点击跳过该页。 */
async function more(): Promise<void> {
  if (rows.value.length >= total.value || loading.value) return
  const target = page.value + 1
  page.value = target
  await load(true)
  if (error.value) page.value = target - 1
}

/** ISO 时间按浏览器时区展示，异常值不显示。 */
function timeLabel(value?: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN', { hour12: false })
}

/** 登录状态变化时重置列表；同一账号的普通刷新不打断已展示内容。 */
async function refreshSession(): Promise<void> {
  const before = session.value?.profile.userId || ''
  await readSession()
  const after = session.value?.profile.userId || ''
  if (before === after && rows.value.length) return
  generation++
  rows.value = []
  total.value = 0
  page.value = 1
  error.value = ''
  notice.value = ''
  if (after) await load()
}

onMounted(async () => {
  await refreshSession()
  stopWatch = watchStore((key) => {
    if (key === 'session') void refreshSession()
  })
})

onBeforeUnmount(() => stopWatch?.())
</script>

<template>
  <!-- 用户反馈页放在「关于」之后，沿用设置页统一的分区与卡片样式。 -->
  <div class="xtab-feedback-settings">
    <!-- 提交区：登录后才能提交，内容限制 5～1000 字。 -->
    <section class="xtab-account-section" aria-label="提交反馈">
      <h3>提交反馈</h3>
      <div class="setting-panel xtab-settings-panel" :class="{ 'xtab-feedback-panel': session }">
        <template v-if="session">
          <p class="xtab-feedback-tip">遇到问题或有功能建议，请在这里告诉我们；客服回复后可在下方查看结果。</p>
          <textarea
            v-model="content"
            class="xtab-feedback-input"
            maxlength="1000"
            placeholder="请描述你遇到的问题或建议（5～1000 字）"
            aria-label="反馈内容"
          ></textarea>
          <div class="xtab-feedback-actions">
            <span class="xtab-feedback-count">{{ content.trim().length }} / 1000</span>
            <button type="button" class="xtab-feedback-submit" :disabled="submitting || content.trim().length < 5" @click="submit">
              <Send :size="14" aria-hidden="true" />{{ submitting ? '提交中…' : '提交反馈' }}
            </button>
          </div>
          <p v-if="error" class="xtab-feedback-error" role="alert">{{ error }}</p>
          <p v-if="notice" class="xtab-feedback-notice" role="status">{{ notice }}</p>
        </template>
        <!-- 未登录只提示入口，不在设置页内嵌账号表单。 -->
        <div v-else class="xtab-settings-block">
          <span class="xtab-settings-block-icon" aria-hidden="true"><LogIn :size="20" /></span>
          <div class="xtab-settings-block-text">
            <p class="xtab-settings-block-title">登录后提交反馈</p>
            <p class="xtab-settings-block-desc">登录后可提交反馈并查看客服回复。</p>
          </div>
          <div class="xtab-settings-block-control">
            <button type="button" class="xtab-account-action" @click="goAccount">去登录</button>
          </div>
        </div>
      </div>
    </section>

    <!-- 结果区：展示历史反馈、处理状态与客服回复。 -->
    <section v-if="session" class="xtab-account-section" aria-label="我的反馈">
      <h3>我的反馈</h3>
      <div class="setting-panel xtab-settings-panel xtab-feedback-list">
        <p v-if="!rows.length && !loading" class="xtab-feedback-empty">还没有提交过反馈。</p>
        <article v-for="row in rows" :key="row.id" class="xtab-feedback-item">
          <header class="xtab-feedback-item-head">
            <span :class="['xtab-feedback-status', row.status === 1 ? 'is-replied' : 'is-pending']">
              {{ row.status === 1 ? '已回复' : '待处理' }}
            </span>
            <time>{{ timeLabel(row.createTime) }}</time>
          </header>
          <p class="xtab-feedback-text">{{ row.content }}</p>
          <!-- 管理员回复与回复时间只在已回复时展示。 -->
          <div v-if="row.replyContent" class="xtab-feedback-reply">
            <span class="xtab-feedback-reply-label">客服回复</span>
            <p>{{ row.replyContent }}</p>
            <time v-if="row.replyTime">{{ timeLabel(row.replyTime) }}</time>
          </div>
        </article>
        <button v-if="rows.length < total" type="button" class="xtab-feedback-more" :disabled="loading" @click="more">
          {{ loading ? '加载中…' : '加载更多' }}
        </button>
      </div>
    </section>
  </div>
</template>
