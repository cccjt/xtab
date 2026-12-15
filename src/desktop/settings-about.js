import { h, ref, onMounted } from 'vue'
import { Globe, Info, RefreshCw, Sparkles } from 'lucide-vue-next'
import { version } from '../../package.json'
import { checkExtensionUpdate } from './settings-update.js'
import { settingBlock, settingSection } from './settings-blocks.js'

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
    return () => {
      const info = update.value
      // 更新状态按“检查中 / 失败 / 有新版本 / 已是最新”四态展示，失败不误报可更新。
      const updateText = checking.value
        ? '正在检查更新…'
        : info?.failed
          ? '暂时无法检查更新'
          : info?.updateAvailable
            ? `发现新版本 ${info.version}`
            : '已是最新版本'
      const updateDesc = checking.value
        ? '正在向官网查询最新版本信息。'
        : info?.failed
          ? '当前网络不可用，稍后会再次检查。'
          : info?.updateAvailable
            ? '发现新版本，可前往官网更新。'
            : '当前已是最新版本。'
      return h('div', { class: 'xtab-appearance-settings xtab-about-settings' }, [
        settingSection(
          '关于 xTab',
          settingBlock(Info, 'xTab 新标签页', `版本 ${version}`),
          settingBlock(Sparkles, '产品介绍', '让常用网址、桌面组件和备忘录，陪你开始每一天。使用云创未来账号，备份与同步你的桌面。'),
          settingBlock(
            RefreshCw,
            updateText,
            updateDesc,
            info?.updateAvailable
              ? h(
                  'a',
                  {
                    href: info.page || 'https://xtab.ycwlsoft.com/site/',
                    target: '_blank',
                    rel: 'noopener noreferrer',
                    class: 'xtab-settings-action',
                  },
                  '前往官网更新',
                )
              : null,
          ),
          settingBlock(
            Globe,
            '官网',
            '访问 xTab 官网了解最新版本与组件。',
            h(
              'a',
              {
                href: 'https://xtab.ycwlsoft.com/site/',
                target: '_blank',
                rel: 'noopener noreferrer',
                class: 'xtab-settings-action',
              },
              '打开官网',
            ),
          ),
        ),
      ])
    }
  },
}
