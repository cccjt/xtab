<script setup lang="ts">
import { inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import DesktopSearchHistory from './DesktopSearchHistory.vue'
import { Sortable } from './sortable.js'
import { SEARCH_WIDGET_KEY } from './native-widgets'

/** 搜索卡片直接复用 Shell 的搜索状态与动作，外观保持原顶部搜索框一致。 */
const controller = inject(SEARCH_WIDGET_KEY)

/** 搜索引擎图标：使用参考资源里的同名图标（离线资源映射里的 search/*.svg）。 */
const ENGINE_ICONS: Record<string, string> = {
  '360': '/media/offline/cd26d57de65ec6a7.svg',
  baidu: '/media/offline/71aec2c8a89d44f0.svg',
  bing: '/media/offline/84f188bef706a074.svg',
}
function engineIcon(key: string) {
  return ENGINE_ICONS[key] || `/media/search/${['360', 'baidu', 'bing'].includes(key) ? key : 'custom'}.svg`
}

/** 搜索栏图标路径：下拉箭头、放大镜、清空，取自参考运行时同一套 Tabler 图标。 */
const CARET_PATH =
  'M18 9c.852 0 1.297 .986 .783 1.623l-.076 .084l-6 6a1 1 0 0 1 -1.32 .083l-.094 -.083l-6 -6l-.083 -.094l-.054 -.077l-.054 -.096l-.017 -.036l-.027 -.067l-.032 -.108l-.01 -.053l-.01 -.06l-.004 -.057v-.118l.005 -.058l.009 -.06l.01 -.052l.032 -.108l.027 -.067l.07 -.132l.065 -.09l.073 -.081l.094 -.083l.077 -.054l.096 -.054l.036 -.017l.067 -.027l.108 -.032l.053 -.01l.06 -.01l.057 -.004l12.059 -.002z'
const SEARCH_PATHS = ['M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0', 'M21 21l-6 -6']
const CLEAR_PATHS = ['M18 6l-12 12', 'M6 6l12 12']

const input = ref<HTMLInputElement>()
const engineList = ref<HTMLElement>()
let sortable: Sortable | undefined

/** 注册输入框，Shell 的右键菜单、快捷键与标签页切换仍能直接操作它。 */
function registerInput() {
  controller?.setInput(input.value || null)
}

onMounted(registerInput)
onBeforeUnmount(() => {
  sortable?.destroy()
  sortable = undefined
  controller?.setInput(null)
})

/** 引擎列表展开后再绑定拖拽排序，避免脚本操作尚未渲染的节点。 */
function bindSorting() {
  sortable?.destroy()
  sortable = undefined
  const root = engineList.value
  if (!root || !controller) return
  sortable = new Sortable(root, {
    animation: 200,
    draggable: '.se-engine',
    onEnd(event: { item: HTMLElement; oldIndex: number; newIndex: number }) {
      // 先还原引擎移动的节点，再由 Vue 按快照重排，避免两套排序同时改 DOM。
      if (event.oldIndex === event.newIndex) return
      event.item.remove()
      root.insertBefore(event.item, root.children[event.oldIndex] || null)
      controller?.sortEngines(event.oldIndex, event.newIndex)
    },
  })
}
watch(
  () => controller?.engineReady,
  (ready) => {
    if (ready) void nextTick(bindSorting)
  },
  { immediate: true },
)

/** 右键交给搜索文本菜单；搜索框外沿仍由桌面条目的右键菜单处理。 */
function onContextMenu(event: MouseEvent) {
  controller?.openMenu(event)
}
</script>
<template>
  <div v-if="controller" class="app-search-box xtab-search-widget relative" data-xtab-search @click.stop @contextmenu="onContextMenu">
    <form
      class="se-form relative overflow-hidden flex items-center"
      :class="{ active: !!controller.query }"
      data-xtab-search
      @submit.prevent
    >
      <div id="searchEngineBtn" class="se-engine-btn" data-xtab-search @click="controller.openEngineMenu()">
        <img
          class="se-icon"
          data-xtab-search
          :src="controller.browserSearch ? '/media/offline/cd26d57de65ec6a7.svg' : engineIcon(controller.activeEngine)"
          alt=""
          :style="{ width: '20px', height: '20px' }"
        />
        <i
          class="d-icon select-icon-arrow f12 absolute top-1/2 mt-[-5px] right-0.5"
          data-xtab-search
          :style="{ color: 'rgba(var(--alpha-color), 0.2)' }"
        >
          <svg
            class="tabler-icon tabler-icon-caret-down-filled"
            data-xtab-search
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            width="24"
            height="24"
            fill="currentColor"
            stroke="none"
          >
            <path :d="CARET_PATH" />
          </svg>
        </i>
      </div>
      <input
        ref="input"
        autofocus
        v-model.trim="controller.query"
        type="text"
        class="se-input w-full h-full f14 bg-transparent leading-5"
        data-xtab-search
        autocomplete="off"
        maxlength="220"
        placeholder="输入搜索内容"
        @pointerdown.stop
        @input="controller.inputSearch()"
        @click="controller.openSearchHistory()"
        @compositionstart="controller.composing = true"
        @compositionend="controller.compositionEnd()"
        @keydown="controller.searchKeydown($event)"
      />
      <div class="se-clear flex cursor-pointer" :class="{ active: !!controller.query }" data-xtab-search @click="controller.clearSearch()">
        <i class="d-icon select-icon f20" data-xtab-search>
          <svg
            class="tabler-icon tabler-icon-x"
            data-xtab-search
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            width="24"
            height="24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path v-for="(path, index) in CLEAR_PATHS" :key="index" :d="path" />
          </svg>
        </i>
      </div>
      <button type="button" class="se-submit" data-xtab-search @click="controller.submitSearch()">
        <i class="d-icon select-icon f20" data-xtab-search>
          <svg
            class="tabler-icon tabler-icon-search"
            data-xtab-search
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            width="24"
            height="24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path v-for="path in SEARCH_PATHS" :key="path" :d="path" />
          </svg>
        </i>
      </button>
    </form>
    <div class="se-dropdown absolute left-0 w-full z-10" data-xtab-search @pointerdown.stop>
      <ul
        v-if="controller.engineReady"
        class="se-engines h-0 overflow-hidden w-full z-0 origin-top flex"
        :class="{ 'is-active': controller.engineOpen }"
        data-xtab-engines
        data-xtab-search
      >
        <div ref="engineList" class="contents" animation="200" data-xtab-engines>
          <li
            v-for="engine in controller.engines"
            :key="engine.key"
            class="se-engine"
            :title="engine.title"
            data-xtab-engines
            @click="controller.selectEngine(engine.key)"
          >
            <i class="f12 d-icon se-engine-del" title="删除" data-xtab-engines @click.stop="controller.removeEngine(engine.key)">
              <svg
                viewBox="0 0 24 24"
                width="24"
                height="24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path v-for="path in CLEAR_PATHS" :key="path" :d="path" />
              </svg>
            </i>
            <span class="se-engine-icon" :class="{ 'is-active': engine.key === controller.activeEngine }" data-xtab-engines
              ><img v-if="controller.engineOpen" class="se-icon" :src="engineIcon(engine.key)" loading="lazy" data-xtab-engines
            /></span>
            <p class="d-elip se-engine-title" data-xtab-engines>{{ engine.key === '360' ? '综合搜索' : engine.title }}</p>
          </li>
        </div>
        <li class="se-engine h-[70px]" title="添加" data-xtab-engines @click="controller.addEngine()">
          <span class="se-engine-icon" style="color: var(--primary-color)" data-xtab-engines
            ><i class="f18 d-icon" data-xtab-engines
              ><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <path d="M12 5l0 14" />
                <path d="M5 12l14 0" /></svg></i
          ></span>
          <p class="d-elip se-engine-title" data-xtab-engines>添加</p>
        </li>
      </ul>
      <DesktopSearchHistory
        v-if="controller.historyReady"
        :items="controller.historyItems"
        :visible="controller.historyVisible"
        :selected="controller.historyIndex"
        :mobile="controller.viewportWidth < 570"
        @select="controller.submitSearch"
        @remove="controller.removeHistory"
      />
    </div>
  </div>
</template>
