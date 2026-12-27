<script setup lang="ts">
import type { DesktopEntry } from './layout'
import { computed } from 'vue'
import { isOfficialWidgetTemplate } from './official-widgets'
import { OFFICIAL_WIDGET_UIDS } from './official-widget-limits'
import DesktopIcon from './DesktopIcon.vue'

const props = defineProps<{
  entry: DesktopEntry
  cell: number
  visible?: boolean
  gap: number
  radius: number
  nameSize: number
  nameColor: string
  tag?: 'section' | 'li'
  /** 尺寸预览中：保留宽高过渡，边框与手柄交给框选层。 */
  dragging?: boolean
  /** 对应草稿已提交审核：不算草稿，不显示草稿标记。 */
  submittedDraft?: boolean
}>()
const emit = defineEmits<{
  open: [entry: DesktopEntry, event?: MouseEvent]
  menu: [event: MouseEvent, entry: DesktopEntry]
}>()
/** 旧快照的官方内置卡片不需要标题与悬浮拖动角，交互由组件自身负责。 */
const legacyOfficialCard = computed(() => props.entry.type === 'component' && isOfficialWidgetTemplate(props.entry.template))
/** 时间/搜索从首帧就透明，不等待沙箱 GM_getCard 消息再撤掉外壳阴影。 */
const framelessOfficialCard = computed(
  () =>
    legacyOfficialCard.value ||
    (props.entry.type === 'component' &&
      props.entry.component === 'xtabScript' &&
      Object.values(OFFICIAL_WIDGET_UIDS).some((uid) => uid === props.entry.config?.scriptUid)),
)
/** 仅未送审的本机草稿预览卡片显示左上角草稿标记；已提交审核、已发布云端实例和官方内置卡片不显示。 */
const draftCard = computed(
  () =>
    props.entry.type === 'component' &&
    props.entry.component === 'xtabScript' &&
    props.entry.config?.localDraft === true &&
    props.submittedDraft !== true,
)
/** 图标右键交给桌面菜单，防止再次冒泡为桌面空白菜单。 */
function onContextMenu(event: MouseEvent) {
  event.preventDefault()
  event.stopPropagation()
  emit('menu', event, props.entry)
}
/** 中键沿用原版新标签页行为。 */
function middleOpen(event: MouseEvent) {
  event.preventDefault()
  emit('open', props.entry, event)
}
</script>
<template>
  <component
    :is="tag || 'section'"
    class="app-item app-item-duration"
    :class="{ 'is-resizing': dragging, 'is-legacy-official': legacyOfficialCard, 'is-frameless-official': framelessOfficialCard, 'is-draft': draftCard }"
    :data-dragid="entry.id"
    :data-xtab-folder="tag === 'li' ? '' : undefined"
    :aria-label="entry.name"
    @contextmenu="onContextMenu"
  >
    <!-- 原版点击绑定在图标区域，标题不触发网址打开；右键整项都由宿主组件菜单接管。 -->
    <div class="app-item-icon w-full h-full" @click="emit('open', entry, $event)" @mouseup.middle="middleOpen">
      <DesktopIcon class="w-full" :entry="entry" :cell="cell" :visible="visible" @open="(child, event) => emit('open', child, event)" />
      <span v-if="draftCard" class="app-item-draft-badge" data-xtab-draft-badge>草稿</span>
    </div>
    <p v-if="!legacyOfficialCard" class="app-item-title d-elip" :data-xtab-folder="tag === 'li' ? '' : undefined">{{ entry.name }}</p>
  </component>
</template>
