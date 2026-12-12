import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'

/** 将共享媒体加载逻辑接入实际桌面分块；精确替换且可重复执行。 */
export async function patchWallpaperMedia(target = referencePath('public/xtab'), version = 'v1118') {
  const mainPath = path.join(target, 'chunks/main-Cup55hnY.js')
  const indexPath = path.join(target, 'chunks/index-CnFXHz1c.js')
  let main = await fs.readFile(mainPath, 'utf8')
  let index = await fs.readFile(indexPath, 'utf8')
  // 切换视频时检查视频首帧；封面仅负责静态展示和配色提取。
  if (!main.includes('preloadWallpaper(o).then')) {
    const start = main.indexOf('const an=')
    const end = main.indexOf(';customElements.define("xtab-wallpaper"', start)
    if (start < 0 || end < 0) throw Error('找不到桌面壁纸应用函数')
    let apply = main.slice(start, end)
    const replacements = [
      [
        'new Promise((t,l)=>{let s=new Image;s.src=2==o.type?o.thumb:o.src,s.addEventListener("load",function(){',
        'preloadWallpaper(o).then(()=>{',
      ],
      ['let a=o.thumb||o.src;i(', 'let a=2==o.type?wallpaperPoster(o):o.thumb||o.src;a&&i('],
      ['),t()}),s.addEventListener("error",function(){', ')},()=>{'],
      ['return tn(),P(),void l();', 'return tn(),P(),Promise.reject(new Error("本地壁纸不可用"));'],
      [',l()})}))}', ';throw new Error("壁纸加载失败")}) )}'],
    ]
    for (const [before, after] of replacements) {
      if (!apply.includes(before)) throw Error('壁纸应用接线未找到：' + before)
      apply = apply.replace(before, after)
    }
    main = main.slice(0, start) + apply + main.slice(end)
    main = main.replaceAll('o.poster=n.thumb||""', '(wallpaperPoster(n)?o.poster=wallpaperPoster(n):o.removeAttribute("poster"))')
    main = `import{preloadWallpaper,wallpaperPoster}from"./wallpaper-media.js?v=${version}";\n` + main
  }
  // 无独立图片封面时，卡片直接展示视频首帧；有封面的官方/本地视频保持图片缩略图。
  if (!index.includes('wallpaperPoster(n)?')) {
    const before = 'x(E(N),_({src:n.thumb,fit:"cover",loading:"lazy","scroll-container":".wallScroll"},o.$attrs),null,16,["src"])'
    if (!index.includes(before)) throw Error('找不到壁纸卡片缩略图')
    index = index.replace(
      before,
      'i()&&!wallpaperPoster(n)?w("video",{src:n.src,muted:!0,playsinline:!0,preload:"auto",style:{width:"100%",height:"100%",objectFit:"cover"}},null,8,["src"]):' +
        before,
    )
    index = index.replace('getPoster:()=>n.thumb', 'getPoster:()=>wallpaperPoster(n)')
    index = index.replace('2==n.type?n.thumb:n.src', '2==n.type?n.thumb||n.src:n.src')
    index = `import{wallpaperPoster}from"./wallpaper-media.js?v=${version}";\n` + index
  }
  await fs.writeFile(mainPath, main)
  await fs.writeFile(indexPath, index)
}
