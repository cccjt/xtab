/** 使用当前宿主的持久化身份指定目标；在线列表不能用于猜测当前插件。详细接入约定见安装页。 */
export function aiPromptTarget(data) {
  const id = data?.state?.browser?.id
  if (data?.error || typeof id !== 'string' || !id.trim()) {
    throw Error('无法读取当前 xTab 识别码，请刷新后重试')
  }
  return (
    `当前 xTab 识别码（browserId）：${id}\n` +
    '请只连接 id 与该识别码完全一致的 xTab，后续命令和事件查询均须带上该 browserId；目标未连接时停止并提示我打开对应 xTab，不得改用其他浏览器。'
  )
}

/** 两种剪贴板路径使用同一份完整提示词；兼容路径失败时不得报告成功。 */
export async function copyAiPromptText(content) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(content)
      return
    }
  } catch {
    // 异步读取身份可能耗尽浏览器的临时激活，继续尝试兼容复制路径。
  }
  const area = document.createElement('textarea')
  area.value = content
  area.setAttribute('readonly', '')
  area.style.cssText = 'position:fixed;left:-9999px;top:0'
  document.body.appendChild(area)
  try {
    area.select()
    if (!document.execCommand('copy')) throw Error('复制失败，请手动选择完整提示词复制')
  } finally {
    area.remove()
  }
}
