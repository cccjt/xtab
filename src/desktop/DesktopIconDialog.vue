<script>
import { h, Teleport, ref, toRef, onMounted as mounted, onBeforeUnmount as unmounted, nextTick } from 'vue'
import { websiteUrl } from '../../native/script-model.js'
import { prepareIconImage, fetchWebsiteIcon, readIconBackground } from '../../native/url-icon-image.js'
import { parseSize } from '../../native/icon-size.js'
import TextIcon from './DesktopTextIcon.vue'
import { useMediaImages } from './media-images'
import { resolveMediaAsset } from '../media-assets'
import { isLocalIconSource, resolveLocalIconSource, saveLocalIcon, uploadDesktopIcon } from '../icon-service'
import './icon-dialog.css'
// 保留参考运行时的 Tabler SVG 路径，避免替换图标库后改变描边和节点。
const IconX = (props) =>
  h(
    'svg',
    {
      ...props,
      width: props.size,
      height: props.size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    },
    ['M18 6l-12 12', 'M6 6l12 12'].map((d) => h('path', { d })),
  )
const IconLink = (props) =>
  h(
    'svg',
    {
      ...props,
      width: props.size,
      height: props.size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    },
    [
      'M9 15l6 -6',
      'M11 6l.463 -.536a5 5 0 0 1 7.071 7.072l-.534 .464',
      'M13 18l-.397 .534a5.068 5.068 0 0 1 -7.127 0a4.972 4.972 0 0 1 0 -7.071l.524 -.463',
    ].map((d) => h('path', { d })),
  )
const IconPencil = (props) =>
  h(
    'svg',
    {
      ...props,
      width: props.size,
      height: props.size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    },
    ['M4 20h4l10.5 -10.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4', 'M13.5 6.5l4 4'].map((d) => h('path', { d })),
  )
const IconPlus = (props) =>
  h(
    'svg',
    {
      ...props,
      width: props.size,
      height: props.size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    },
    ['M12 5l0 14', 'M5 12l14 0'].map((d) => h('path', { d })),
  )
const IconCheck = (props) =>
  h(
    'svg',
    {
      ...props,
      width: props.size,
      height: props.size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    },
    ['M5 12l5 5l10 -10'].map((d) => h('path', { d })),
  )
// 普通网址使用独立表单；新增固定一格，编辑保留原图标的位置和尺寸。
export default {
  props: {
    item: Object,
    groups: { type: Array, required: true },
    active: String,
    saveIcon: { type: Function, required: true },
    service: Function,
    loggedIn: Boolean,
    /** 桌面布局锁定后，编辑已有图标时禁止修改卡片尺寸。 */
    sizeLocked: Boolean,
  },
  emits: ['close'],
  setup(props, { emit }) {
    // 协议由固定前缀展示，输入、粘贴和编辑回填只保留网址主体。
    const withoutProtocol = (value) =>
      String(value || '')
        .trimStart()
        .replace(/^(?:(?:https?:)?\/\/|https?:)+/i, '')
    const groups = toRef(props, 'groups'),
      target = ref(props.active),
      url = ref(withoutProtocol(props.item?.url)),
      name = ref(props.item?.name || ''),
      color = ref(props.item?.backgroundColor || '#1890ff')
    // 旧图片图标的 A 是占位值；已有文字图标及显式自定义文字保持原样，自动文字使用完整网站名称。
    const textManual = ref(
      props.item?.iconTextMode === 'manual' ||
        (props.item?.iconTextMode !== 'auto' && !!props.item?.iconText && (props.item.type === 'text' || props.item.iconText !== 'A')),
    )
    const text = ref(textManual.value ? props.item.iconText : name.value)
    // 名称清空时保留已抓取或手填的文字，避免文字图标失去可见文字。
    function syncText() {
      if (!textManual.value && name.value.trim()) text.value = name.value.trim()
    }
    const source = ref(props.item?.src || ''),
      type = ref(props.item?.type === 'icon' ? 'icon' : 'text'),
      error = ref(''),
      notice = ref(''),
      saving = ref(false),
      loading = ref(false),
      uploading = ref(false),
      dialog = ref(),
      file = ref()
    // 卡片尺寸沿用桌面「行x列」协议，界面按宽×高展示，默认一格。
    const initialSize = parseSize(props.item?.size),
      sizeW = ref(String(Math.max(1, Math.min(9, initialSize.w)))),
      sizeH = ref(String(Math.max(1, Math.min(9, initialSize.h))))
    const images = ref([]),
      lowQualityImages = ref([]),
      retained = ref(source.value)
    // 预览使用临时缓存地址；保存仍使用 source 中的稳定资源路径。
    const resolvedImages = useMediaImages(() => [retained.value, ...images.value])
    const previewImage = (image) =>
      resolvedImages.value[image]
        ? h('img', { src: resolvedImages.value[image], alt: '' })
        : h('span', { 'aria-label': '图片暂不可用' }, '图')
    // 旧默认蓝底视为自动色；其他已有颜色保持手动设置，后续选择会明确记录模式。
    const autoColor = ref(
        props.item?.iconBackgroundMode
          ? props.item.iconBackgroundMode === 'auto'
          : !props.item?.backgroundColor || props.item.backgroundColor.toLowerCase() === '#1890ff',
      ),
      backgrounds = ref({})
    const palette = [
      '#1890ff',
      '#ffbe23',
      '#ff484e',
      '#5d443c',
      '#80b16a',
      '#003b7a',
      '#c8a866',
      '#44272d',
      '#d72635',
      '#0755ad',
      '#a8dfc2',
      'transparent',
    ]
    let disposed = false,
      revision = 0,
      request,
      previousFocus
    function cancelImage() {
      revision++
      request?.abort()
      request = null
      loading.value = uploading.value = false
    }
    function close() {
      cancelImage()
      emit('close')
    }
    /** Esc 按关闭按钮同样的规则退出；保存中不打断落盘。 */
    function dismiss() {
      if (saving.value) return
      close()
    }
    function reset() {
      cancelImage()
      url.value = name.value = text.value = ''
      textManual.value = false
      source.value = retained.value = ''
      images.value = []
      lowQualityImages.value = []
      type.value = 'text'
      autoColor.value = true
      color.value = '#1890ff'
      backgrounds.value = {}
      error.value = ''
      if (file.value) file.value.value = ''
    }
    // 配色只随当前选择更新；异步结果不能覆盖手动选色或后来选择的图片。
    async function imageColor(image) {
      if (!image) return '#ffffff'
      if (backgrounds.value[image]) return backgrounds.value[image]
      const resolved = isLocalIconSource(image) ? await resolveLocalIconSource(image) : await resolveMediaAsset(image)
      if (!resolved) return '#ffffff'
      const value = await readIconBackground(resolved)
      backgrounds.value = { ...backgrounds.value, [image]: value }
      return value
    }
    async function matchColor(image) {
      try {
        const value = await imageColor(image)
        if (!disposed && type.value === 'icon' && autoColor.value && source.value === image) color.value = value
      } catch {
        /* 取色失败仍可保存原图。 */
      }
    }
    function manualColor(value) {
      autoColor.value = false
      color.value = value
    }
    // 防止关闭、换网址、上传或选择图片后，迟到的获取结果覆盖用户选择。
    async function getIcon() {
      cancelImage()
      const current = revision
      error.value = ''
      notice.value = '正在查找图标，无高清结果时将打开临时网页继续查找…'
      loading.value = true
      request = new AbortController()
      try {
        const result = await fetchWebsiteIcon(url.value, request.signal, props.service)
        if (disposed || current !== revision) return
        // 候选只留在表单中，桌面保存时仍只写入用户选中的一张图片。
        images.value = [...new Set(result.icons || [result.src])]
        lowQualityImages.value = result.lowQuality ? [...images.value] : []
        source.value = result.src
        type.value = 'icon'
        notice.value = result.lowQuality
          ? `未找到高清图标，已保留 ${images.value.length} 张低清图标，可选择使用或上传高清图标`
          : `已获取 ${images.value.length} 张清晰图标${result.filtered ? `，已过滤 ${result.filtered} 张小于 16KB 或低清的图片` : '，点击选择'}`
        if (!name.value) name.value = result.name || new URL(websiteUrl(url.value)).hostname
        syncText()
        await matchColor(result.src)
      } catch (reason) {
        if (!disposed && current === revision) {
          error.value = reason.message
          if (!name.value && reason.siteName) name.value = reason.siteName
          syncText()
        }
      } finally {
        if (current === revision) loading.value = false
      }
    }
    async function upload(event) {
      const selected = event.target.files?.[0]
      event.target.value = ''
      if (!selected) return
      cancelImage()
      const current = revision
      uploading.value = true
      error.value = ''
      try {
        const local = await prepareIconImage(selected)
        if (disposed || current !== revision) return
        notice.value = props.loggedIn ? '正在上传图标…' : '正在保存图标到本机…'
        let matched = '#ffffff'
        try {
          matched = await readIconBackground(local)
        } catch {
          /* 取色失败仍可保存图标 */
        }
        const stored = props.loggedIn ? await uploadDesktopIcon(local) : await saveLocalIcon(local)
        if (disposed || current !== revision) return
        backgrounds.value = { ...backgrounds.value, [stored]: matched }
        source.value = retained.value = stored
        type.value = 'icon'
        notice.value = props.loggedIn ? '' : '图标已保存在本机，登录后会自动同步'
        if (autoColor.value) color.value = matched
      } catch (reason) {
        if (!disposed && current === revision) {
          notice.value = ''
          error.value = reason.message
        }
      } finally {
        if (current === revision) uploading.value = false
      }
    }
    async function save(keepOpen = false) {
      if (saving.value || uploading.value || loading.value) return
      error.value = ''
      notice.value = ''
      saving.value = true
      try {
        const width = Number(sizeW.value),
          height = Number(sizeH.value)
        if (![width, height].every((value) => Number.isInteger(value) && value >= 1 && value <= 9))
          throw Error('卡片尺寸请填写 1-9 之间的宽和高')
        const href = websiteUrl(url.value),
          title = name.value.trim()
        if (type.value === 'icon' && autoColor.value) await matchColor(source.value)
        if (disposed) return
        let finalSource = type.value === 'icon' ? source.value : ''
        // 站点抓取候选仍是临时 data URL：登录上传图标服务，未登录存本机，配置只写稳定引用。
        if (type.value === 'icon' && /^data:image\//i.test(finalSource)) {
          notice.value = props.loggedIn ? '正在上传图标…' : '正在保存图标到本机…'
          finalSource = props.loggedIn ? await uploadDesktopIcon(finalSource) : await saveLocalIcon(finalSource)
          notice.value = ''
          if (disposed) return
          source.value = retained.value = finalSource
        }
        const fields = {
          url: href,
          name: title,
          type: type.value,
          iconText: text.value.trim() || title,
          iconTextMode: textManual.value ? 'manual' : 'auto',
          backgroundColor: color.value,
          iconBackgroundMode: autoColor.value ? 'auto' : 'manual',
          src: finalSource,
          customIcon: true,
          // 桌面协议按行x列保存，界面输入的是宽×高。
          size: height + 'x' + width,
        }
        if (type.value === 'icon' && !source.value) throw Error('请选择图标图片')
        if (!props.item) {
          const group = groups.value.find((group) => group.id === target.value)
          if (!group) throw Error('请选择添加分组')
          if (group.children.length >= 200) throw Error('此分组最多添加 200 个图标')
        }
        // 仅保存适配到宿主快照，DOM、输入规范化与图片选择沿用原版。
        await props.saveIcon({ id: props.item?.id, groupId: target.value, fields })
        if (disposed) return
        if (keepOpen && !props.item) {
          reset()
          notice.value = '已添加，可继续添加下一个图标'
          await nextTick()
          dialog.value?.querySelector('input')?.focus()
        } else close()
      } catch (reason) {
        if (!disposed) error.value = String(reason.message || reason)
      } finally {
        saving.value = false
      }
    }
    // Esc 可关闭；点击遮罩仅在新增图标时关闭，避免编辑已有图标时误触丢失修改，Tab 焦点仍循环在弹窗内。
    function keyboard(event) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        dismiss()
        return
      }
      if (event.key !== 'Tab' || !dialog.value) return
      const nodes = [...dialog.value.querySelectorAll('button,input,select')].filter((el) => !el.disabled && el.getClientRects().length),
        first = nodes[0],
        last = nodes.at(-1)
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.value)) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first?.focus()
      }
    }
    mounted(() => {
      previousFocus = document.activeElement
      dialog.value?.querySelector('input')?.focus()
      if (source.value && autoColor.value) void matchColor(source.value)
    })
    window.addEventListener('keydown', keyboard)
    unmounted(() => {
      disposed = true
      cancelImage()
      window.removeEventListener('keydown', keyboard)
      if (previousFocus?.isConnected) previousFocus.focus()
    })
    const icon = (component) => h(component, { size: 16, 'aria-hidden': 'true' })
    // 同步清理真实输入框，避免规范化后值未变时 Vue 跳过 DOM 更新。
    function field(label, value, options = {}) {
      return h('label', { class: 'xtab-url-field' }, [
        h('span', null, label),
        h('div', { class: 'xtab-url-input' }, [
          icon(label === '网址' ? IconLink : IconPencil),
          label === '网址' ? h('span', { class: 'xtab-url-prefix', 'aria-hidden': 'true' }, 'https://') : null,
          h('input', {
            'aria-label': label,
            value: value.value,
            onInput: (event) => {
              value.value = label === '网址' ? withoutProtocol(event.target.value) : event.target.value
              if (label === '网址') {
                event.target.value = value.value
                cancelImage()
                images.value = []
                lowQualityImages.value = []
              }
              if (label === '名称') syncText()
              if (label === '图标文字') {
                textManual.value = !!value.value.trim()
                if (!textManual.value) syncText()
              }
              notice.value = ''
            },
            ...options,
          }),
          label === '网址'
            ? h(
                'button',
                { type: 'button', disabled: loading.value || saving.value, onClick: getIcon },
                loading.value ? '获取中…' : '获取图标',
              )
            : null,
        ]),
      ])
    }
    /** 卡片尺寸按宽×高输入，保存时换算为桌面协议的行x列；布局锁定时编辑态禁用。 */
    function sizeField() {
      const locked = props.sizeLocked && !!props.item
      const part = (key, label, placeholder) => {
        const value = () => (key === 'sizeW' ? sizeW : sizeH)
        return h('input', {
          type: 'text',
          inputmode: 'numeric',
          maxlength: 2,
          value: value().value,
          'aria-label': label,
          placeholder,
          disabled: locked,
          onInput: (event) => {
            value().value = String(event.target.value || '')
              .replace(/\D/g, '')
              .slice(0, 2)
          },
          // 失焦后统一回落到 1-9，空值不会保存成非法尺寸。
          onBlur: () => {
            value().value = String(Math.max(1, Math.min(9, Number(value().value) || 1)))
          },
        })
      }
      return h('label', { class: 'xtab-url-field', title: locked ? '布局已锁定，解锁后可修改尺寸' : undefined }, [
        h('span', null, '卡片尺寸'),
        h('div', { class: 'xtab-url-input xtab-url-size' }, [
          part('sizeW', '卡片尺寸宽', '宽'),
          h('span', { class: 'xtab-size-x', 'aria-hidden': 'true' }, '×'),
          part('sizeH', '卡片尺寸高', '高'),
        ]),
      ])
    }
    // 图片按实际地址判断选中状态，避免多个候选同时出现勾选。
    function tileBackground(kind, image = '') {
      return autoColor.value ? (kind === 'text' ? '#1890ff' : backgrounds.value[image] || '#ffffff') : color.value
    }
    function tile(kind, label, child, image = '') {
      const selected = type.value === kind && (kind !== 'icon' || source.value === image)
      if (kind === 'icon' && lowQualityImages.value.includes(image)) label += ' · 低清'
      return h(
        'button',
        {
          key: kind + image,
          type: 'button',
          class: ['xtab-url-tile', selected ? 'is-selected' : ''],
          'aria-label': label,
          'aria-pressed': selected,
          onClick: () => {
            cancelImage()
            type.value = kind
            if (kind === 'icon') {
              source.value = image
              return matchColor(image)
            }
            if (autoColor.value) color.value = '#1890ff'
          },
        },
        [
          h('span', { class: 'xtab-url-tile-image', style: { background: tileBackground(kind, image) } }, [
            child,
            selected ? h('span', { class: 'xtab-url-selected' }, [icon(IconCheck)]) : null,
          ]),
          h('span', null, label),
        ],
      )
    }
    // 当前图片固定保留；同地址候选只展示一次，文字预览复用桌面自适应字体组件。
    function imageTiles() {
      return [
        retained.value ? tile('icon', '当前图标', previewImage(retained.value), retained.value) : null,
        tile(
          'text',
          '文字图标',
          h(TextIcon, { text: text.value.trim() || name.value.trim() || '文字', background: tileBackground('text') }),
        ),
        ...images.value.map((image, index) =>
          image === retained.value ? null : tile('icon', `候选图标 ${index + 1}`, previewImage(image), image),
        ),
      ]
    }
    return () =>
      h(Teleport, { to: 'body', disabled: true }, [
        h('div', {
          class: 'xtab-library-overlay',
          onClick: (event) => {
            // 编辑已有图标时点击遮罩不关闭，避免误触丢失正在修改的内容。
            if (event.target === event.currentTarget && !props.item) dismiss()
          },
        }, [
          h(
            'section',
            {
              ref: dialog,
              class: 'xtab-library xtab-url-dialog',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': props.item ? '编辑图标' : '添加图标',
              tabindex: -1,
            },
            [
              h('header', { class: 'xtab-url-header' }, [
                h('h2', null, props.item ? '编辑图标' : '添加图标'),
                !props.item
                  ? h('label', { class: 'xtab-group-select' }, [
                      h('span', null, '添加到'),
                      h(
                        'select',
                        { 'aria-label': '添加到分组', value: target.value, onChange: (event) => (target.value = event.target.value) },
                        groups.value.map((group) => h('option', { value: group.id }, group.name)),
                      ),
                    ])
                  : null,
                h(
                  'button',
                  { type: 'button', class: 'xtab-url-close', 'aria-label': '关闭添加图标', disabled: saving.value, onClick: close },
                  [icon(IconX)],
                ),
              ]),
              h(
                'form',
                {
                  class: 'xtab-url-body',
                  onSubmit: (event) => {
                    event.preventDefault()
                    void save()
                  },
                },
                [
                  h('div', { class: 'xtab-url-card' }, [
                    field('网址', url, {
                      placeholder: 'example.com',
                      autocomplete: 'url',
                      inputmode: 'url',
                      autocapitalize: 'off',
                      spellcheck: false,
                    }),
                    field('名称', name, { placeholder: '网站名称', maxlength: 40 }),
                  ]),
                  h('div', { class: 'xtab-url-card' }, [
                    h('div', { class: 'xtab-url-tiles' }, [
                      ...imageTiles(),
                      h(
                        'button',
                        {
                          type: 'button',
                          class: 'xtab-url-tile',
                          disabled: uploading.value || saving.value,
                          onClick: () => file.value?.click(),
                        },
                        [
                          h('span', { class: 'xtab-url-tile-image xtab-url-upload' }, [icon(IconPlus)]),
                          h('span', null, uploading.value ? '上传中…' : '上传'),
                        ],
                      ),
                      h('input', {
                        ref: file,
                        type: 'file',
                        accept: 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml,image/x-icon',
                        hidden: true,
                        'aria-label': '上传图标',
                        onChange: upload,
                      }),
                    ]),
                    field('图标文字', text, { maxlength: 40, placeholder: '使用网站名称' }),
                    sizeField(),
                    h('div', { class: 'xtab-url-colors' }, [
                      h('span', null, '图标颜色'),
                      h(
                        'button',
                        {
                          type: 'button',
                          class: 'xtab-url-auto-color',
                          'aria-pressed': autoColor.value,
                          onClick: () => {
                            autoColor.value = true
                            if (type.value === 'text') {
                              color.value = '#1890ff'
                              return
                            }
                            return matchColor(source.value)
                          },
                        },
                        '自动匹配背景',
                      ),
                      h('div', { class: 'xtab-url-swatches' }, [
                        ...palette.map((value) =>
                          h('button', {
                            type: 'button',
                            style: { background: value },
                            class: [
                              'xtab-url-swatch',
                              value === 'transparent' ? 'is-transparent' : '',
                              !autoColor.value && color.value === value ? 'is-selected' : '',
                            ],
                            'aria-label': value === 'transparent' ? '透明背景' : '背景颜色 ' + value,
                            'aria-pressed': !autoColor.value && color.value === value,
                            onClick: () => manualColor(value),
                          }),
                        ),
                        h('label', { class: 'xtab-url-custom-color', title: '自定义颜色' }, [
                          h('input', {
                            type: 'color',
                            'aria-label': '自定义图标颜色',
                            value: color.value === 'transparent' ? '#ffffff' : color.value,
                            onInput: (event) => manualColor(event.target.value),
                          }),
                        ]),
                      ]),
                    ]),
                  ]),
                  error.value
                    ? h('p', { class: 'xtab-url-feedback error', role: 'alert' }, error.value)
                    : notice.value
                      ? h('p', { class: 'xtab-url-feedback', role: 'status' }, notice.value)
                      : null,
                  h('footer', { class: 'xtab-url-footer' }, [
                    h(
                      'button',
                      {
                        type: 'submit',
                        class: 'xtab-primary',
                        disabled: saving.value || loading.value || uploading.value,
                        onClick: (event) => {
                          event?.preventDefault()
                          return save()
                        },
                      },
                      saving.value ? '保存中…' : '保存',
                    ),
                    !props.item
                      ? h(
                          'button',
                          {
                            type: 'button',
                            class: 'xtab-secondary',
                            disabled: saving.value || loading.value || uploading.value,
                            onClick: () => save(true),
                          },
                          '保存并继续',
                        )
                      : null,
                  ]),
                ],
              ),
            ],
          ),
        ]),
      ])
  },
}
</script>
