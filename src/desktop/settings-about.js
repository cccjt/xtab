import { h, ref, onMounted } from 'vue'
import { version } from '../../package.json'
import { checkExtensionUpdate } from './settings-update.js'

// 产品介绍与设置页保持相同排版，不在界面暴露实现和构建细节。
export default {
  name: 'XtabAbout',
  setup() {
    const update = ref(null)
    const checking = ref(true)
    // 只在打开关于页时检查一次；getVersion 内部有 6 小时缓存并合并并发请求。
    onMounted(async () => {
      try {
        update.value = await checkExtensionUpdate()
      } catch {
        update.value = { failed: true }
      } finally {
        checking.value = false
      }
    })
    return { update, checking }
  },
  render() {
    const update = this.update
    // 更新状态按“检查中 / 失败 / 有新版本 / 已是最新”四态展示，失败不误报可更新。
    const updateText = this.checking
      ? '正在检查更新…'
      : update?.failed
        ? '暂时无法检查更新'
        : update?.updateAvailable
          ? `发现新版本 ${update.version}`
          : '已是最新版本'
    return h('section', { class: 'setting-panel xtab-about' }, [
      h('img', { src: '/icons/icon128.png', alt: 'xTab', width: 64, height: 64, style: 'border-radius:16px;margin-bottom:16px' }),
      h('h2', { style: 'font-size:22px;font-weight:600;margin-bottom:8px' }, 'xTab 新标签页'),
      h('p', { class: 'd-sub', style: 'margin-bottom:24px' }, `版本 ${version}`),
      h('p', { style: 'line-height:1.8' }, '让常用网址、桌面组件和备忘录，陪你开始每一天。'),
      h('p', { class: 'd-sub', style: 'line-height:1.8;margin-top:12px' }, '使用云创未来账号，备份与同步你的桌面。'),
      h('div', { style: 'margin-top:20px;padding:12px 16px;border-radius:10px;background:rgba(24,144,255,.08)' }, [
        h('p', { style: 'margin:0;font-size:13px;line-height:1.7' }, updateText),
        update?.updateAvailable
          ? h(
              'a',
              {
                href: update.page || 'https://www.ycwlsoft.com/products/xtab',
                target: '_blank',
                rel: 'noopener noreferrer',
                class: 'link',
                style: 'display:inline-block;margin-top:6px',
              },
              '前往官网更新',
            )
          : null,
      ]),
      h(
        'a',
        {
          href: 'https://www.ycwlsoft.com/products/xtab',
          target: '_blank',
          rel: 'noopener noreferrer',
          class: 'link',
          style: 'display:inline-block;margin-top:24px',
        },
        '官网',
      ),
    ])
  },
}
