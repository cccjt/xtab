/** 先让基础桌面完成一帧绘制，再读取本地存储；后台标签页恢复可见后自然继续。 */
export function afterFirstPaint():Promise<void>{
 return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
}
