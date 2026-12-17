<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { isExtension } from '../bridge'

const missing = ref(false),
  dismissed = ref(false),
  webHelp = ref(false),
  busy = ref(false),
  message = ref('')
const firefox = /Firefox\//.test(globalThis.navigator?.userAgent || '')
const visible = computed(() => !dismissed.value && (isExtension ? missing.value || !!message.value : webHelp.value))
let disposed = false

/** 仅在可信扩展页读取权限；返回设置页时恢复注册，不要求刷新整个桌面。 */
async function check(retry = false) {
  if (!isExtension || busy.value || disposed) return
  busy.value = true
  message.value = ''
  try {
    const result = await globalThis.chrome.runtime.sendMessage({ type: 'pagePlugin', action: retry ? 'retryRegistration' : 'status' })
    if (!result?.ok || !result.data?.capability) throw Error('暂时无法检测，请稍后重试。')
    if (disposed) return
    missing.value = result.data.capability.available !== true
    if (result.data.preparation?.reason) {
      missing.value = true
      message.value = result.data.preparation.reason
    }
    if (retry && missing.value && !message.value) message.value = result.data.capability.reason || '尚未开启权限，请完成设置后重新检测。'
  } catch {
    if (!disposed) message.value = '暂时无法检测，请稍后重试。'
  } finally {
    if (!disposed) busy.value = false
  }
}

/** 浏览器设置必须由用户手动授权，这里只打开当前扩展的详情入口。 */
async function openSettings() {
  try {
    const scheme = /Edg\//.test(navigator.userAgent) ? 'edge' : 'chrome'
    await globalThis.chrome.tabs.create({
      url: firefox ? 'about:addons' : `${scheme}://extensions/?id=${encodeURIComponent(globalThis.chrome.runtime.id)}`,
    })
  } catch {
    message.value = '请手动打开浏览器的扩展管理，找到 xTab 后进入详情。'
  }
}

/** 仅提示仍待处理时自动检测，关闭提示后不再打扰当前页面。 */
function onFocus() {
  if (!dismissed.value) void check(missing.value)
}
/** 网站卡片主动打开完整指引，避免把步骤挤在小尺寸卡片里。 */
function openHelp() {
  dismissed.value = false
  webHelp.value = true
  if (isExtension) void check()
}
onMounted(() => {
  void check()
  window.addEventListener('focus', onFocus)
  window.addEventListener('xtab:script-permission-help', openHelp)
})
onBeforeUnmount(() => {
  disposed = true
  window.removeEventListener('focus', onFocus)
  window.removeEventListener('xtab:script-permission-help', openHelp)
})
</script>

<template>
  <aside v-if="visible" class="script-permission-guide" aria-labelledby="script-permission-title">
    <button class="script-permission-close" type="button" aria-label="暂时关闭脚本权限引导" @click="dismissed = true">×</button>
    <span class="script-permission-label">{{ isExtension ? '完成扩展设置' : '网页组件使用指引' }}</span>
    <h2 id="script-permission-title">{{ !isExtension ? '在扩展中使用网页组件' : missing ? '开启网页脚本权限' : '检查网页脚本权限' }}</h2>
    <p v-if="!isExtension">当前是 xTab 网站，无法运行网页脚本。已安装扩展也需要进入扩展的新标签页使用。</p>
    <p v-else>网页增强组件需要这项权限，普通桌面组件可继续使用。</p>
    <ol v-if="!isExtension">
      <li>已安装 xTab？请打开浏览器新标签页；未安装可点击下方按钮。</li>
      <li v-if="!firefox">在浏览器扩展管理中找到 xTab，进入详情并开启「允许用户脚本」。</li>
      <li v-else>在 Firefox 扩展管理中检查 xTab 权限，并确认当前浏览器支持用户脚本。</li>
      <li>在扩展中安装或启用网页组件，再刷新要使用它的网页。</li>
    </ol>
    <ol v-else-if="!firefox">
      <li>打开 xTab 的扩展详情。</li>
      <li>开启「允许用户脚本」。</li>
      <li>回到此页重新检测，完成后刷新要使用脚本的网页。</li>
    </ol>
    <p v-else>请在 Firefox 扩展管理中检查 xTab 权限，并确认当前浏览器支持用户脚本；完成后重新检测。</p>
    <small v-if="!firefox">Chrome 138 之前的版本，请在扩展管理页开启「开发者模式」。</small>
    <p v-if="message" class="script-permission-message" role="status">{{ message }}</p>
    <div v-if="isExtension" class="script-permission-actions">
      <button type="button" class="script-permission-primary" @click="openSettings">打开扩展设置</button>
      <button type="button" :disabled="busy" @click="check(true)">{{ busy ? '正在检测…' : '重新检测' }}</button>
    </div>
    <div v-else class="script-permission-actions">
      <a class="script-permission-primary" href="https://xtab.ycwlsoft.com/site/" target="_blank" rel="noopener noreferrer"
        >尚未安装？安装扩展</a
      >
      <button type="button" @click="dismissed = true">知道了</button>
    </div>
  </aside>
</template>

<style scoped>
/* 非模态引导保留桌面操作，窄屏时限宽并允许滚动。 */
.script-permission-guide {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 1500;
  width: 340px;
  max-width: calc(100vw - 32px);
  max-height: calc(100dvh - 48px);
  overflow: auto;
  padding: 24px;
  box-sizing: border-box;
  border: 1px solid #dce5ef;
  border-radius: 20px;
  background: #fff;
  color: #26364a;
  box-shadow: 0 12px 48px #172a4626;
  font:
    13px/1.65 system-ui,
    sans-serif;
}
.script-permission-guide h2 {
  margin: 6px 0 8px;
  font-size: 20px;
  line-height: 1.4;
}
.script-permission-guide p {
  margin: 8px 0;
}
.script-permission-label {
  color: #1476e0;
  font-size: 11px;
  font-weight: 600;
}
.script-permission-guide ol {
  padding-left: 20px;
  margin: 14px 0;
}
.script-permission-guide li + li {
  margin-top: 5px;
}
.script-permission-guide small {
  display: block;
  color: #69798d;
  font-size: 11px;
}
.script-permission-guide button,
.script-permission-guide a {
  border: 1px solid #dce5ef;
  border-radius: 9px;
  padding: 8px 12px;
  background: #fff;
  color: inherit;
  font: inherit;
  cursor: pointer;
  text-decoration: none;
}
.script-permission-guide button:focus-visible {
  outline: 2px solid #1476e0;
  outline-offset: 3px;
}
.script-permission-guide button:disabled {
  cursor: wait;
  opacity: 0.6;
}
.script-permission-guide .script-permission-close {
  position: absolute;
  top: 10px;
  right: 12px;
  border: 0;
  padding: 0 6px;
  font-size: 22px;
  color: #69798d;
}
.script-permission-actions {
  display: flex;
  gap: 8px;
  margin-top: 18px;
  flex-wrap: wrap;
}
.script-permission-guide .script-permission-primary {
  color: #fff;
  background: #1476e0;
  border-color: #1476e0;
}
.script-permission-message {
  color: #a85516;
}
:global(.dark) .script-permission-guide {
  background: #1b2433;
  color: #e5edf8;
  border-color: #344257;
}
:global(.dark) .script-permission-guide button {
  background: #253349;
  border-color: #42536c;
}
:global(.dark) .script-permission-guide small {
  color: #aab8cb;
}
</style>
