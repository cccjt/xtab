<script setup lang="ts">
import { computed, ref } from 'vue'
import { Sparkles, X } from 'lucide-vue-next'
import { isExtension } from '../bridge'
import { useAiBridgeStore } from '../ai-ui'

const emit = defineEmits<{ (event: 'open-settings-page'): void }>()
const { settings, update } = useAiBridgeStore()
/** 本次页面内点击关闭或按钮后立即隐藏，不必等待设置写入回执。 */
const closed = ref(false)
/** 仅扩展首次打开且未开启、未配对 AI 连接时显示；网页版不弹使用说明。 */
const open = computed(
  () => isExtension && !closed.value && !!settings.value && !settings.value.guideSeen && !settings.value.enabled && !settings.value.paired,
)
/** 关闭后写入已读标记，后续启动不再提示；写入失败只影响下次是否重现。 */
async function markSeen() {
  closed.value = true
  try {
    await update({ guideSeen: true })
  } catch {
    /* 本页已隐藏，设置存储异常不影响桌面使用。 */
  }
}
function dismiss() {
  void markSeen()
}
/** 「打开 AI 连接」直接进入设置面板的 AI 连接页，并视为已完成本次引导。 */
function openSettings() {
  void markSeen()
  emit('open-settings-page')
}
</script>
<template>
  <!-- 右下角首次使用说明：非模态卡片，不阻挡桌面操作。 -->
  <aside v-if="open" class="ai-usage-guide" role="region" aria-label="使用说明">
    <button type="button" class="ai-usage-close" aria-label="关闭使用说明" @click="dismiss">
      <X :size="14" aria-hidden="true" />
    </button>
    <span class="ai-usage-icon" aria-hidden="true"><Sparkles :size="18" /></span>
    <div class="ai-usage-text">
      <h3>使用说明</h3>
      <p>在「AI 连接」中打开「允许 AI 连接」，AI 就能自己修改桌面配置、创建组件并添加到桌面。</p>
    </div>
    <button type="button" class="ai-usage-action" @click="openSettings">打开 AI 连接</button>
  </aside>
</template>
<style scoped>
/* 固定在右下角并避开消息堆叠、同步提示与 AI 状态条所在区域。 */
.ai-usage-guide {
  position: fixed;
  right: 18px;
  bottom: 24px;
  z-index: 1900;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: min(380px, calc(100vw - 36px));
  max-height: calc(100vh - 48px);
  padding: 12px 34px 12px 14px;
  border: 1px solid #e6eaf0;
  border-radius: 12px;
  background: #fff;
  color: #222;
  box-shadow: 0 12px 36px rgba(15, 23, 42, 0.22);
  box-sizing: border-box;
}
.ai-usage-close {
  position: absolute;
  top: 8px;
  right: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #8b93a1;
  cursor: pointer;
}
.ai-usage-close:hover {
  background: rgba(15, 23, 42, 0.08);
  color: #333;
}
.ai-usage-close:focus-visible,
.ai-usage-action:focus-visible {
  outline: 2px solid var(--primary-color, #1890ff);
  outline-offset: 2px;
}
.ai-usage-icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: #eaf4ff;
  color: #1677c8;
}
.ai-usage-text {
  flex: 1;
  min-width: 0;
}
.ai-usage-text h3 {
  margin: 0 0 2px;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
}
.ai-usage-text p {
  margin: 0;
  color: #596273;
  font-size: 12px;
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.ai-usage-action {
  flex: none;
  align-self: center;
  height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: 8px;
  background: var(--primary-color, #1890ff);
  color: #fff;
  font: inherit;
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}
.ai-usage-action:hover {
  filter: brightness(0.94);
}
/* 暗色主题与桌面整体保持一致。 */
:global(.own-desktop.dark) .ai-usage-guide {
  border-color: #3a3a3f;
  background: #222;
  color: #efefef;
  box-shadow: 0 12px 36px rgba(0, 0, 0, 0.5);
}
:global(.own-desktop.dark) .ai-usage-text p {
  color: #a9b0bc;
}
:global(.own-desktop.dark) .ai-usage-icon {
  background: #1c2c40;
  color: #7cc0ff;
}
:global(.own-desktop.dark) .ai-usage-close:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
}
/* 窄屏改为纵向排布，按钮独占一行；卡片仍受视口约束。 */
@media (max-width: 560px) {
  .ai-usage-guide {
    right: 12px;
    bottom: 16px;
    flex-wrap: wrap;
  }
  .ai-usage-text {
    flex-basis: calc(100% - 40px);
  }
  .ai-usage-action {
    width: 100%;
  }
}
</style>
