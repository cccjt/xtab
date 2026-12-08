<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight, MoreHorizontal, Plus, Check, Trash2, ArrowUpRight } from 'lucide-vue-next'
import type { Widget } from '../model'
const props = defineProps<{ widget: Widget }>()
const emit = defineEmits<{ change: [widget: Widget]; edit: [widget: Widget] }>()
const month = ref(new Date())
const todoText = ref('')
const noteDraft = ref(props.widget.text ?? '')
const noteEditing = ref(false)
// 输入草稿与云端 props 分离，任何后台刷新都不能覆盖正在输入的文字。
watch(
  () => props.widget.text,
  (value) => {
    if (!noteEditing.value) noteDraft.value = value ?? ''
  },
)
const days = computed(() => {
  const y = month.value.getFullYear(),
    m = month.value.getMonth()
  const start = (new Date(y, m, 1).getDay() + 6) % 7
  return [...Array(start).fill(0), ...Array.from({ length: new Date(y, m + 1, 0).getDate() }, (_, i) => i + 1)]
})
const countdown = computed(() =>
  Math.ceil(
    (new Date((props.widget.date || new Date().toISOString().slice(0, 10)) + 'T00:00:00').getTime() -
      new Date(new Date().toDateString()).getTime()) /
      86400000,
  ),
)
const complete = computed(() => props.widget.todos?.filter((t) => t.done).length ?? 0)
/** 翻页只影响该日历展示，不更改共享桌面。 */
function shiftMonth(delta: number) {
  month.value = new Date(month.value.getFullYear(), month.value.getMonth() + delta, 1)
}
/** 判断今天以标示月历当前日期。 */
function isToday(day: number) {
  const n = new Date()
  return day === n.getDate() && month.value.getMonth() === n.getMonth() && month.value.getFullYear() === n.getFullYear()
}
/** 待办输入提交后立即保存在桌面状态中。 */
function addTodo() {
  const text = todoText.value.trim()
  if (!text) return
  emit('change', { ...props.widget, todos: [...(props.widget.todos ?? []), { id: crypto.randomUUID(), text, done: false }] })
  todoText.value = ''
}
/** 单项完成状态切换。 */
function toggleTodo(id: string) {
  emit('change', { ...props.widget, todos: props.widget.todos?.map((t) => (t.id === id ? { ...t, done: !t.done } : t)) })
}
/** 删除单个待办，不修改其余条目。 */
function removeTodo(id: string) {
  emit('change', { ...props.widget, todos: props.widget.todos?.filter((t) => t.id !== id) })
}
/** 便签离开输入框后保存，避免每次按键触发云端请求。 */
function changeNote() {
  noteEditing.value = false
  if (noteDraft.value !== (props.widget.text ?? '')) emit('change', { ...props.widget, text: noteDraft.value })
}
</script>
<template>
  <article class="widget" :class="['widget-' + widget.kind, { wide: widget.size === 'wide' }]">
    <header
      ><span>{{ widget.title }}</span
      ><button class="plain" :aria-label="'设置' + widget.title" @click="emit('edit', widget)"><MoreHorizontal :size="17" /></button
    ></header>
    <!-- 日历真实按月份生成，支持前后月切换。 -->
    <template v-if="widget.kind === 'calendar'">
      <div class="calendar-month"
        ><span>{{ month.getFullYear() }}<small>年</small> {{ month.getMonth() + 1 }}<small>月</small></span
        ><div
          ><button class="plain" aria-label="上个月" @click="shiftMonth(-1)"><ChevronLeft :size="13" /></button
          ><button class="plain" aria-label="下个月" @click="shiftMonth(1)"><ChevronRight :size="13" /></button></div
      ></div>
      <div class="calendar-grid"
        ><span v-for="w in ['一', '二', '三', '四', '五', '六', '日']" :key="w" class="weekday">{{ w }}</span
        ><span v-for="(day, i) in days" :key="i" :class="{ today: isToday(day), weekend: i % 7 > 4 }">{{ day || '' }}</span></div
      >
    </template>
    <!-- 便签与待办均保存真实用户数据。 -->
    <template v-if="widget.kind === 'note'">
      <textarea
        v-model="noteDraft"
        :aria-label="widget.title"
        placeholder="记录一个新想法…"
        maxlength="20000"
        @focus="noteEditing = true"
        @blur="changeNote" /><div class="note-bottom"><span>灵感，随时记下</span><span class="note-line" /></div
    ></template>
    <template v-if="widget.kind === 'todo'">
      <div class="todo-caption"
        ><span>把今天，安排得刚刚好</span><span>{{ complete }} / {{ widget.todos?.length || 0 }}</span></div
      >
      <div class="todo-list"
        ><div v-for="todo in widget.todos" :key="todo.id" class="todo-row"
          ><button
            class="check"
            :class="{ checked: todo.done }"
            :aria-label="(todo.done ? '取消完成' : '完成') + todo.text"
            @click="toggleTodo(todo.id)"
            ><Check v-if="todo.done" :size="12" /></button
          ><span :class="{ done: todo.done }">{{ todo.text }}</span
          ><button class="plain todo-delete" :aria-label="'删除' + todo.text" @click="removeTodo(todo.id)"
            ><Trash2 :size="12" /></button></div
        ><div v-if="!widget.todos?.length" class="todo-empty"
          ><span class="empty-ring"><Check :size="20" /></span><p>从一件小事开始</p></div
        ></div
      >
      <form class="todo-add" @submit.prevent="addTodo"
        ><Plus :size="15" /><input v-model="todoText" placeholder="添加一件待办" aria-label="添加待办" maxlength="200" /><button
          v-if="todoText"
          class="plain"
          aria-label="保存待办"
          ><ArrowUpRight :size="16" /></button
      ></form>
    </template>
    <template v-if="widget.kind === 'countdown'"
      ><p class="countdown-label">{{ countdown < 0 ? '已经过去' : '还有' }}</p
      ><div class="countdown-number">{{ Math.abs(countdown) }}<small>天</small></div
      ><div class="countdown-date">{{ widget.date?.replaceAll('-', ' / ') }} <ArrowUpRight :size="14" /></div
    ></template>
  </article>
</template>
