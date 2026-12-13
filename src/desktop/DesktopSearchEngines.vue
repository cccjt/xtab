<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
export interface SearchEngine {
  key: string
  title: string
  href: string
}
const props = defineProps<{ engines: SearchEngine[] }>()
const emit = defineEmits<{ change: [engines: SearchEngine[]]; close: [] }>()
const defaults: SearchEngine[] = [
  { key: 'baidu', title: '百度', href: 'https://www.baidu.com/s?wd=' },
  { key: 'bing', title: '必应', href: 'https://www.bing.com/search?q=' },
  { key: '360', title: '360搜索', href: 'https://www.so.com/s?q=' },
]
// 保留打开时的列表顺序，勾选后立即写入桌面，与原版的 1–8 个限制一致。
const catalog = [
  ...props.engines.filter((e) => e.key !== 'custom'),
  ...defaults.filter((e) => !props.engines.some((item) => item.key === e.key)),
]
const customUrl = ref(props.engines.find((e) => e.key === 'custom')?.href || '')
const checked = (key: string) => props.engines.some((e) => e.key === key)
const disabled = (key: string) => (checked(key) ? props.engines.length <= 1 : props.engines.length >= 8)
const error = ref('')
function toggle(engine: SearchEngine) {
  if (disabled(engine.key)) return
  if (engine.key === 'custom' && !engine.href && !checked(engine.key)) {
    error.value = '请输入自定义搜索链接'
    return
  }
  error.value = ''
  emit('change', checked(engine.key) ? props.engines.filter((e) => e.key !== engine.key) : [...props.engines, engine])
}
/** 已启用自定义引擎时，编辑链接即时保存；关键词占位由提交搜索统一处理。 */
function saveCustom() {
  if (checked('custom'))
    emit(
      'change',
      props.engines.map((e) => (e.key === 'custom' ? { ...e, href: customUrl.value } : e)),
    )
}
/** 清空输入但保留当前是否启用，行为与原版输入框一致。 */
function clearCustom() {
  customUrl.value = ''
  saveCustom()
}
function keydown(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close')
}
onMounted(() => document.addEventListener('keydown', keydown))
onBeforeUnmount(() => document.removeEventListener('keydown', keydown))
</script>

<!-- 按原版实际 DOM 迁入搜索引擎列表与自定义输入框。 -->
<template>
  <div class="el-overlay el-modal-dialog" style="z-index: 2003"
    ><div role="dialog" aria-modal="true" aria-label="添加搜索引擎" class="el-overlay-dialog" @click.self="emit('close')"
      ><div
        class="el-dialog s-e-dialog"
        tabindex="-1"
        style="--el-dialog-margin-top: 10vh; --el-dialog-width: 740px; --el-bg-color: var(--d-bg-page)"
        ><header class="el-dialog__header show-close"
          ><div data-xtab-search-picker="" class="d-label">
            添加搜索引擎
            <p data-xtab-search-picker="" class="mt-2 text-xs d-label-2">
              最多添加8种， <span data-xtab-search-picker="">已添加{{ engines.length }}种</span></p
            ></div
          ><button aria-label="Close this dialog" @click="emit('close')" class="el-dialog__headerbtn" type="button"
            ><i class="el-icon el-dialog__close"
              ><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
                <path
                  fill="currentColor"
                  d="M764.288 214.592 512 466.88 259.712 214.592a31.936 31.936 0 0 0-45.12 45.12L466.752 512 214.528 764.224a31.936 31.936 0 1 0 45.12 45.184L512 557.184l252.288 252.288a31.936 31.936 0 0 0 45.12-45.12L557.12 512.064l252.288-252.352a31.936 31.936 0 1 0-45.12-45.184z"
                ></path></svg></i></button></header
        ><div class="el-dialog__body"
          ><ul data-xtab-search-picker="" class="s-e-main overflow-x-hidden overflow-y-auto px-2"
            ><div data-xtab-search-picker="" class="el-checkbox-group" role="group" aria-label="checkbox-group"
              ><div data-xtab-search-picker="" class="grid grid-cols-2 gap-4 mt-1"
                ><label
                  data-xtab-search-picker=""
                  v-for="engine in catalog"
                  :key="engine.key"
                  :class="{ 'is-checked': checked(engine.key), 'is-disabled': disabled(engine.key) }"
                  class="el-checkbox search-list-item rounded-2xl px-3 py-5 box-content group"
                  style="margin-right: 0px"
                  ><span class="el-checkbox__input" :class="{ 'is-checked': checked(engine.key) }"
                    ><input
                      class="el-checkbox__original"
                      type="checkbox"
                      :value="engine.key"
                      :checked="checked(engine.key)"
                      :disabled="disabled(engine.key)"
                      @change="toggle(engine)" /><span class="el-checkbox__inner"></span></span
                  ><span class="el-checkbox__label"
                    ><div data-xtab-search-picker="" class="flex items-center"
                      ><img
                        data-xtab-search-picker=""
                        loading="lazy"
                        referrerpolicy="no-referrer"
                        class="search-icon-list size-8 mr-4 group-hover:scale-110 transition-all duration-300 ease-in-out"
                        :src="engine.key === '360' ? '/media/offline/cd26d57de65ec6a7.svg' : '/media/search/' + engine.key + '.svg'"
                        @error="($event.target as HTMLImageElement).src = '/media/search/custom.svg'" /><div
                        data-xtab-search-picker=""
                        class="flex-1 overflow-auto"
                        style="line-height: 18px"
                        ><h2 data-xtab-search-picker="" class="text-sm font-bold">{{ engine.key === '360' ? '综合搜索' : engine.title }}</h2
                        ><span data-xtab-search-picker="" class="text-xs block d-label-2 d-elip opacity-70">{{ engine.href }}</span></div
                      ><div data-xtab-search-picker="" class="checked-btn size-5 rounded-full flex items-center justify-center shrink-0"
                        ><div data-xtab-search-picker="" class="checked-svg"
                          ><svg
                            data-xtab-search-picker=""
                            xmlns="http://www.w3.org/2000/svg"
                            width="12"
                            height="12"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="4"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            size="12"
                            class="tabler-icon tabler-icon-check text-white"
                          >
                            <path d="M5 12l5 5l10 -10"></path></svg></div></div></div></span></label></div
              ><h3 data-xtab-search-picker="" class="d-label f14 mt-2" style="line-height: 20px"> 自定义搜索引擎 </h3
              ><li data-xtab-search-picker="" class="flex items-center my-2"
                ><label
                  data-xtab-search-picker=""
                  :class="{ 'is-checked': checked('custom'), 'is-disabled': disabled('custom') }"
                  class="el-checkbox search-list-item rounded-2xl p-4 box-content w-full"
                  style="margin-right: 0px"
                  ><span class="el-checkbox__input"
                    ><input
                      class="el-checkbox__original"
                      type="checkbox"
                      value="custom"
                      :checked="checked('custom')"
                      :disabled="disabled('custom')"
                      @change="toggle({ key: 'custom', title: '自定义', href: customUrl })" /><span class="el-checkbox__inner"></span></span
                  ><span class="el-checkbox__label"
                    ><div data-xtab-search-picker="" class="d-elip d-flex-y"
                      ><img
                        data-xtab-search-picker=""
                        class="search-icon-list size-7 mr-2"
                        referrerpolicy="no-referrer"
                        src="/media/search/custom.svg" /><div data-xtab-search-picker="" class="w-full" style="line-height: 16px"
                        ><div
                          data-xtab-search-picker=""
                          class="el-input el-input--small el-input--suffix w-full"
                          style="--el-input-bg-color: transparent"
                          ><div class="el-input__wrapper" tabindex="-1"
                            ><input
                              v-model="customUrl"
                              @input="saveCustom"
                              @click.stop
                              class="el-input__inner"
                              type="text"
                              autocomplete="off"
                              tabindex="0"
                              placeholder="请输入搜索地址，用%s代替关键词，例：https://www.baidu.com/s?wd=%s" /><span
                              class="el-input__suffix"
                              ><span class="el-input__suffix-inner"
                                ><i
                                  class="el-icon el-input__icon el-input__clear"
                                  :style="{ visibility: customUrl ? 'visible' : 'hidden' }"
                                  @click.stop.prevent="clearCustom"
                                  ><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
                                    <path
                                      fill="currentColor"
                                      d="m466.752 512-90.496-90.496a32 32 0 0 1 45.248-45.248L512 466.752l90.496-90.496a32 32 0 1 1 45.248 45.248L557.248 512l90.496 90.496a32 32 0 1 1-45.248 45.248L512 557.248l-90.496 90.496a32 32 0 0 1-45.248-45.248z"
                                    ></path>
                                    <path
                                      fill="currentColor"
                                      d="M512 896a384 384 0 1 0 0-768 384 384 0 0 0 0 768m0 64a448 448 0 1 1 0-896 448 448 0 0 1 0 896"
                                    ></path></svg></i></span></span></div></div></div></div></span></label></li></div></ul></div></div></div></div
  ><div v-if="error" class="el-message el-message--error" role="alert">{{ error }}</div>
</template>
