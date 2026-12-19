// 外置详情窗口（画中画 / 独立浮出窗口）的轻量桥接：
// 沙箱 iframe 的 parent 是当前窗口而不是卡片所在页面，宿主的消息必须经过这里转发，
// 这样沙箱收到的 message.source 才等于 parent，符合 runner 的来源校验。
;(() => {
  const frame = document.querySelector('iframe[data-xtab-detail-frame]')
  if (!frame) return
  window.addEventListener('message', (event) => {
    const data = event.data
    if (!data || data.__xtabDetailHost !== true || !data.payload) return
    if (event.source === frame.contentWindow) return
    if (window.opener && event.source !== window.opener) return
    try {
      frame.contentWindow.postMessage(data.payload, '*')
    } catch {
      /* 沙箱尚未就绪或已销毁时忽略 */
    }
  })
})()
