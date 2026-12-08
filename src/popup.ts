import { createApp, h } from 'vue'
import './style.css'
/** 工具栏入口使用显式扩展 URL 打开桌面及对应面板。 */
function open(panel = '') {
  const url = chrome.runtime.getURL('newtab.html') + (panel ? '#' + panel : '')
  void chrome.tabs.create({ url })
  window.close()
}
createApp({
  render: () =>
    h('div', { class: 'popup' }, [
      h('div', { class: 'popup-brand' }, [h('span', { class: 'brand-mark' }, 'x'), h('strong', 'xTab'), h('small', '新标签页')]),
      h('p', '让每一次打开，都成为新的开始。'),
      h('button', { class: 'primary', onClick: () => open() }, '打开我的桌面 ↗'),
      h('div', { class: 'button-row' }, [
        h('button', { onClick: () => open('history') }, '历史记录'),
        h('button', { onClick: () => open('account') }, '账号与同步'),
        h('button', { onClick: () => open('settings') }, '个性化设置'),
      ]),
    ]),
}).mount('#app')
