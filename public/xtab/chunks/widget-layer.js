/** Teleport 浮层跟随所属弹窗层级，避免文件夹内组件被遮罩盖住。 */
export function widgetLayer(anchor,fallback){
 const overlay=anchor.closest('.el-overlay');
 return overlay?Math.max(fallback,(Number(getComputedStyle(overlay).zIndex)||2000)+1):fallback;
}
