/** 只附带当前宿主的持久化识别码，不展开说明；匹配、携带与离线禁止回退规则见安装页。 */
export function aiPromptTarget(data) {
  const id = data?.state?.browser?.id
  if (data?.error || typeof id !== 'string' || !id.trim()) {
    throw Error('无法读取当前 xTab 识别码，请刷新后重试')
  }
  return `当前 xTab 识别码（browserId）：${id}`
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
