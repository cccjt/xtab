import { defineComponent, h, nextTick, ref, watch, type PropType, type VNode } from 'vue'
import {
  introductionAssetPath,
  introductionImage,
  parseIntroduction,
  serializeIntroduction,
  type IntroductionBlock,
} from '../plugin-introduction'
import { introductionHtml, readIntroductionEditor } from './introduction-rich-text'
import { friendlyError } from '../friendly-error'

/** 单一富文本编辑区；以结构化文字和截图保存，沿用作者本机草稿及审核链路。 */
export default defineComponent({
  name: 'PluginIntroduction',
  props: {
    value: { type: String, default: '' },
    fallback: { type: String, default: '' },
    editable: Boolean,
    imageSource: { type: Function as PropType<(path: string) => Promise<string>>, default: undefined },
    save: { type: Function as PropType<(value: string) => Promise<void>>, required: true },
  },
  setup(props, { expose }) {
    const editing = ref(false),
      working = ref(false),
      error = ref('')
    const blocks = ref<IntroductionBlock[]>([])
    const images = ref<Record<string, string>>({}),
      imageError = ref('')
    let imageRequest = 0
    let editor: HTMLElement | null = null,
      selection: Range | null = null,
      generation = 0
    watch(
      () => props.value,
      () => {
        if (!editing.value) blocks.value = []
      },
    )
    /** 旧说明回退到简介，新格式仍经过同一白名单校验。 */
    const read = () => {
      try {
        return parseIntroduction(props.value)
      } catch {
        return []
      }
    }
    /** 显示时解析相对路径，编辑 DOM 始终保留原始 assets 引用，下载不执行组件代码。 */
    watch(
      () => props.value,
      async () => {
        const request = ++imageRequest
        imageError.value = ''
        const next: Record<string, string> = {}
        for (const block of read()) {
          if (block.type !== 'image' || !introductionAssetPath(block.src)) continue
          try {
            if (props.imageSource) next[block.src] = await props.imageSource(block.src)
          } catch {
            if (request === imageRequest) imageError.value = '部分截图暂时无法读取，请检查网络或组件资源。'
          }
        }
        if (request !== imageRequest) return
        images.value = next
        // 异步图片完成后只更新 src，避免重置用户正在输入的富文本和光标。
        editor?.querySelectorAll<HTMLImageElement>('img[data-introduction-src]').forEach((img) => {
          const path = img.getAttribute('data-introduction-src') || ''
          if (next[path]) img.src = next[path]!
        })
      },
      { immediate: true },
    )
    const begin = () => {
      blocks.value = read()
      if (!blocks.value.length) blocks.value = [{ type: 'text', text: props.fallback }]
      editing.value = true
      error.value = ''
      selection = null
    }
    const cancel = () => {
      generation++
      editing.value = false
      error.value = ''
      selection = null
    }
    /** 只在编辑区新建时设置安全 HTML，输入时不重绘 DOM，保留光标和撤销记录。 */
    function mountEditor(value: unknown) {
      if (!value) {
        editor = null
        return
      }
      if (!(value as HTMLElement).ownerDocument || editor === value) return
      editor = value as HTMLElement
      editor.innerHTML = introductionHtml(blocks.value, true, images.value) + (blocks.value.at(-1)?.type === 'image' ? '<p><br></p>' : '')
    }
    function rememberSelection() {
      const current = window.getSelection()
      if (editor && current?.rangeCount && editor.contains(current.anchorNode) && editor.contains(current.focusNode))
        selection = current.getRangeAt(0).cloneRange()
    }
    function restoreSelection() {
      if (!editor) return
      editor.focus()
      const current = window.getSelection()
      if (!current) return
      const range = selection && editor.contains(selection.commonAncestorContainer) ? selection : document.createRange()
      if (range !== selection) {
        range.selectNodeContents(editor)
        range.collapse(false)
      }
      current.removeAllRanges()
      current.addRange(range)
    }
    /** 输入和提交前读取真实编辑 DOM，校验失败仍保留原文供用户修正。 */
    function sync(target = editor) {
      if (!target) return true
      try {
        blocks.value = readIntroductionEditor(target)
        error.value = ''
        return true
      } catch (reason) {
        error.value = friendlyError(reason, '说明保存失败')
        return false
      }
    }
    function command(name: string, value?: string) {
      if (working.value) return
      restoreSelection()
      document.execCommand(name, false, value)
      sync()
      rememberSelection()
    }
    /** 上传、粘贴共用压缩流程，插图位于当前光标，图注可在图片下方直接编辑。 */
    async function addImages(files: File[]) {
      if (working.value || !files.length || !sync()) return
      rememberSelection()
      const request = generation
      working.value = true
      error.value = ''
      try {
        if (blocks.value.filter((b) => b.type === 'image').length + files.length > 8) throw Error('说明最多添加 8 张截图')
        const added: IntroductionBlock[] = []
        for (const file of files) added.push(await introductionImage(file))
        serializeIntroduction([...blocks.value, ...added])
        if (request === generation && editor) {
          working.value = false
          await nextTick()
          restoreSelection()
          // 图注是嵌套编辑区，插图必须移至整张图片之后，避免产生嵌套 figure 丢图。
          const current = window.getSelection()
          if (current?.rangeCount) {
            const range = current.getRangeAt(0)
            const node = range.startContainer
            const figure = (node.nodeType === 1 ? (node as Element) : node.parentElement)?.closest('figure')
            if (figure && editor.contains(figure)) {
              range.setStartAfter(figure)
              range.collapse(true)
              current.removeAllRanges()
              current.addRange(range)
            }
          }
          // 图片插入为独立段落并保留末尾输入位置，可用退格/删除键删除图片。
          document.execCommand('insertHTML', false, introductionHtml(added, true) + '<p><br></p>')
          sync()
          rememberSelection()
        }
      } catch (reason) {
        error.value = friendlyError(reason, '说明保存失败')
      } finally {
        working.value = false
      }
    }
    async function save() {
      if (working.value || !sync()) return false
      working.value = true
      error.value = ''
      try {
        await props.save(serializeIntroduction(blocks.value))
        editing.value = false
        return true
      } catch (reason) {
        error.value = friendlyError(reason, '说明保存失败')
        return false
      } finally {
        working.value = false
      }
    }
    expose({ savePending: async () => !editing.value || (await save()) })
    /** 内联图标，避免为单个按钮引入额外图标资源。 */
    const icon = (...paths: string[]) =>
      h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: 13,
          height: 13,
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': 1.8,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          'aria-hidden': 'true',
        },
        paths.map((d) => h('path', { d })),
      )
    const editIcon = () => icon('M4 20h4l10-10-4-4L4 16v4Z', 'm13.5 6.5 4 4')
    const saveIcon = () => icon('m5 12.5 4.5 4.5L19 7')
    const cancelIcon = () => icon('M6 6l12 12M18 6 6 18')
    const button = (label: string, click: () => void, iconNode?: VNode, variant?: string) =>
      h(
        'button',
        {
          type: 'button',
          class: variant ? ['xtab-store-ghost', variant] : 'xtab-store-ghost',
          disabled: working.value,
          onClick: click,
        },
        iconNode ? [iconNode, label] : label,
      )
    const tool = (label: string, text: string, name: string, value?: string) =>
      h(
        'button',
        {
          type: 'button',
          title: label,
          'aria-label': label,
          disabled: working.value,
          onMousedown: (event: MouseEvent) => {
            event.preventDefault()
            rememberSelection()
          },
          onClick: () => command(name, value),
        },
        text,
      )
    /** 阅读态用 Vue 文本节点渲染，列表连续编号，任何文字都不能变成 HTML。 */
    function content() {
      const result: VNode[] = []
      let list: VNode[] | null = null,
        listTag = ''
      const saved = read()
      const visible: IntroductionBlock[] = saved.length ? saved : [{ type: 'text', text: props.fallback }]
      for (const block of visible) {
        const tag =
          block.type === 'text' && block.format === 'bullet' ? 'ul' : block.type === 'text' && block.format === 'ordered' ? 'ol' : ''
        if (tag !== listTag) {
          list = null
          listTag = tag
        }
        if (block.type === 'image') {
          result.push(
            h('figure', null, [
              h('img', {
                src: introductionAssetPath(block.src) ? images.value[block.src] : block.src,
                alt: block.caption || '组件截图',
                loading: 'lazy',
              }),
              block.caption ? h('figcaption', null, block.caption) : null,
            ]),
          )
        } else {
          const children =
            block.runs?.map((run) => {
              let node: VNode | string = run.text
              if (run.bold) node = h('strong', null, [node])
              if (run.italic) node = h('em', null, [node])
              if (run.underline) node = h('u', null, [node])
              return node
            }) || block.text
          const node = h(tag ? 'li' : block.format === 'heading' ? 'h3' : 'p', null, children)
          if (tag) {
            if (!list) {
              list = []
              result.push(h(tag, null, list))
            }
            list.push(node)
          } else result.push(node)
        }
      }
      return result
    }
    return () =>
      h('section', { class: 'xtab-introduction' }, [
        props.editable && !editing.value
          ? h('div', { class: 'xtab-introduction-head' }, [button('编辑说明', begin, editIcon())])
          : null,
        editing.value && props.editable
          ? h('div', { class: 'xtab-introduction-editor' }, [
              h('div', { class: 'xtab-rich-toolbar', role: 'toolbar', 'aria-label': '说明文字格式' }, [
                tool('加粗', 'B', 'bold'),
                tool('斜体', 'I', 'italic'),
                tool('下划线', 'U', 'underline'),
                tool('正文', '正文', 'formatBlock', 'p'),
                tool('小标题', '标题', 'formatBlock', 'h3'),
                tool('无序列表', '• 列表', 'insertUnorderedList'),
                tool('有序列表', '1. 列表', 'insertOrderedList'),
                tool('清除文字样式', '清除格式', 'removeFormat'),
                h('label', { class: 'xtab-introduction-upload', onMousedown: rememberSelection }, [
                  '插入截图',
                  h('input', {
                    type: 'file',
                    accept: 'image/png,image/jpeg,image/webp',
                    multiple: true,
                    disabled: working.value,
                    'aria-label': '添加截图',
                    onChange: (event: Event) => {
                      const input = event.target as HTMLInputElement
                      void addImages(Array.from(input.files || []))
                      input.value = ''
                    },
                  }),
                ]),
              ]),
              h('div', {
                ref: mountEditor,
                class: 'xtab-rich-editor xtab-introduction-content',
                contenteditable: !working.value,
                role: 'textbox',
                'aria-label': '说明文字',
                'aria-multiline': 'true',
                'data-placeholder': '介绍功能、使用方法，或粘贴截图…',
                onInput: (event: Event) => sync((event.currentTarget as HTMLElement) || (event.target as HTMLElement)),
                onMouseup: rememberSelection,
                onKeyup: rememberSelection,
                onBlur: rememberSelection,
                onDrop: (event: DragEvent) => {
                  event.preventDefault()
                  void addImages(Array.from(event.dataTransfer?.files || []))
                },
                onPaste: (event: ClipboardEvent) => {
                  event.preventDefault()
                  // 粘贴使用此刻的选区，不能复用上一次工具栏操作保存的光标。
                  rememberSelection()
                  const files = Array.from(event.clipboardData?.files || [])
                  if (files.length) void addImages(files)
                  else command('insertText', event.clipboardData?.getData('text/plain') || '')
                },
              }),
              h('div', { class: 'xtab-introduction-tools' }, [
                h('span', { class: 'xtab-introduction-hint' }, '支持粘贴截图，最多 8 张；保存到本机，提交审核时一并上传'),
                h('div', { class: 'xtab-introduction-actions' }, [
                  button('取消', cancel, cancelIcon()),
                  button(working.value ? '处理中…' : '保存说明', () => void save(), saveIcon(), 'is-primary'),
                ]),
              ]),
              error.value ? h('p', { role: 'alert', class: 'xtab-review-reason' }, error.value) : null,
            ])
          : h('div', { class: 'xtab-introduction-content' }, content()),
        imageError.value ? h('p', { role: 'status', class: 'xtab-store-soft' }, imageError.value) : null,
      ])
  },
})
