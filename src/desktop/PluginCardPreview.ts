import { defineComponent, h, onBeforeUnmount, ref, watch, type PropType, type VNode } from 'vue'
import { loadPluginPreview, readPluginPreviewImage } from '../plugin-preview'

const PLUGIN_KEY = /^[A-Za-z0-9_-]{1,40}$/

/** 组件商城列表卡片：优先显示包内卡片截图，缺失时保持原实时预览作为兼容回退。 */
export default defineComponent({
  name: 'PluginCardPreview',
  props: {
    item: { type: Object as PropType<Record<string, any>>, required: true },
    size: { type: [String, Object] as PropType<string | Record<string, any>>, required: true },
    fallback: { type: Function as PropType<() => VNode | null>, default: undefined },
  },
  setup(props) {
    const state = ref<'loading' | 'image' | 'fallback'>('loading'),
      image = ref('')
    let disposed = false,
      request = 0

    /** 只有带资源包的云端或已保存草稿才尝试读取截图；内置组件直接回退原预览。 */
    const possible = (item: Record<string, any>) =>
      !!item && item.hasPackage === true && !item.builtin && PLUGIN_KEY.test(String(item.id || ''))

    /** 本地草稿/脚本只读本机缓存；云端包缺失截图时按现有运行包流程下载后再读。 */
    async function load(item: Record<string, any>, current: number) {
      const id = String(item.id || '')
      if (!possible(item)) {
        if (!disposed && current === request) state.value = 'fallback'
        return
      }
      const cached = await readPluginPreviewImage(id)
      if (disposed || current !== request) return
      if (cached) {
        image.value = cached
        state.value = 'image'
        return
      }
      const local = item.local === true || item.draft === true || id.startsWith('local-')
      const service = (globalThis as any).__XTAB_SERVICE || (globalThis as any).window?.__XTAB_SERVICE
      if (local || typeof service !== 'function') {
        state.value = 'fallback'
        return
      }
      const url = await loadPluginPreview(id, () =>
        service('pluginPackage', {
          action: 'runtime',
          id,
          version: item.version || '',
          openSource: item.openSource !== false,
        }),
      )
      if (disposed || current !== request) return
      if (url) {
        image.value = url
        state.value = 'image'
      } else state.value = 'fallback'
    }

    /** 仅在组件标识、版本、包摘要或开源状态变化时刷新卡片截图。 */
    const start = () => {
      const current = ++request
      image.value = ''
      state.value = 'loading'
      void load(props.item, current)
    }
    watch(
      () => [
        props.item?.id,
        props.item?.version,
        props.item?.packageSha256,
        props.item?.hasPackage,
        props.item?.openSource,
        props.item?.builtin,
      ],
      start,
      { immediate: true },
    )
    onBeforeUnmount(() => {
      disposed = true
      request++
    })

    return () => {
      if (state.value === 'image')
        return h('img', {
          class: 'xtab-tile-image',
          src: image.value,
          alt: (props.item?.name || '组件') + '预览',
          draggable: false,
        })
      if (state.value === 'loading')
        return h('div', { class: 'xtab-tile-placeholder is-loading', 'aria-hidden': 'true' }, [
          h('b', null, props.item?.name || ''),
          h('small', null, '正在加载预览…'),
        ])
      return (
        props.fallback?.() ||
        h('div', { class: 'xtab-tile-placeholder' }, [
          h('b', null, props.item?.name || ''),
          h('small', null, props.item?.openSource === false ? '闭源组件' : '组件'),
        ])
      )
    }
  },
})
