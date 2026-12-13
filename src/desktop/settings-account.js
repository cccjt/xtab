import { h, getCurrentInstance, onMounted as mounted, onUnmounted as unmounted, inject } from 'vue'
import ResetSettings from './settings-reset.vue'

// 账号与同步只保留账号、备份和重置，AI 连接由独立设置页承载。
export default {
  name: 'XtabAccountSettings',
  setup() {
    const instance = getCurrentInstance()
    const context = inject('desktopSettingsContext')
    const open = (panel) => context.open(panel, instance?.proxy?.$el?.querySelector?.('#xtab-account-host'))
    // 宿主将可信账号表单挂入设置页，凭据不通过桌面消息通道传递。
    mounted(() => open('account-mount'))
    unmounted(() => open('account-unmount'))
    return () =>
      h('div', { class: 'xtab-account-settings' }, [
        // 账号和同步各自的标题与卡片由宿主统一渲染。
        h('div', { id: 'xtab-account-host' }),
        h('section', { class: 'xtab-account-section' }, [
          h('h3', null, '备份与恢复'),
          h('div', { class: 'setting-panel xtab-account-row' }, [
            h('div', null, [h('p', null, '本地桌面备份'), h('p', { class: 'd-sub' }, '导出、导入备份，或恢复上一次桌面')]),
            h('button', { type: 'button', class: 'xtab-account-action', onClick: () => open('backup') }, '管理备份'),
          ]),
        ]),
        h('section', { class: 'xtab-account-section' }, [h('h3', null, '重置设置'), h(ResetSettings)]),
      ])
  },
}
