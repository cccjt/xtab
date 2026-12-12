import { referencePath } from './reference-path.mjs'
import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * 自定义壁纸上传支持 MP4。
 *
 * 原版上传只接受图片，并在上传前统一压缩；这里保留图片压缩，MP4 直接走宿主 multipart，
 * 后端返回 type=2 后按视频壁纸保存。云端列表同时按 type 标记视频，避免选成静态图。
 * 所有替换都带幂等标记，重复执行不会再次改写。
 */
async function replaceOnce(file, from, to, marker) {
  const text = await fs.readFile(file, 'utf8')
  if (marker && text.includes(marker)) return
  if (!text.includes(from)) throw Error('找不到壁纸 MP4 片段：' + path.basename(file) + ' / ' + from.slice(0, 60))
  await fs.writeFile(file, text.split(from).join(to))
}

export async function patchWallpaperMp4(target = referencePath('public/xtab')) {
  const index = path.join(target, 'chunks/index-CnFXHz1c.js')
  const localVideo = path.join(target, 'chunks/localVideo-DdtOwsjc.js')

  // 上传组件接受 MP4；图片类型仍按原列表校验。
  await replaceOnce(
    index,
    'Bo="image/gif, image/jpeg, image/jfif, image/jpg, image/png, image/pjpeg, image/pjp, image/webp"',
    'Bo="image/gif, image/jpeg, image/jfif, image/jpg, image/png, image/pjpeg, image/pjp, image/webp, video/mp4"',
    'image/webp, video/mp4',
  )

  // 视频跳过图片压缩，并按后端返回的 type 保存为动态壁纸。
  const oldUpload =
    'async function m(e){if(e.size/1024/1024>20)return void te.error("不能超过20MB!");if(!Bo.includes(e.raw.type))return void te.error("不支持的类型文件!");const l=await pe(e.raw,{width:3840,quality:.96});ne("上传中...","loading");try{const t=await window.__XTAB_UPLOAD(l.file);a.value.wallpaper.src=t.url,a.value.wallpaper.thumb=t.url,a.value.wallpaper.type=4,a.value.wallpaper.name=t.name||"自定义壁纸",a.value.wallpaper.time=0,ne("上传成功","check"),Y("baseConfig"),window.__XTAB_WALLPAPERS_CHANGED&&window.__XTAB_WALLPAPERS_CHANGED()}catch(err){v(e),te.error("云端同步失败，已保存到本机")}}'
  const newUpload =
    'async function m(e){const raw=e.raw||{},video=raw.type==="video/mp4"||/\\.mp4$/i.test(raw.name||"");if(video&&raw.size>2147483648)return void te.error("视频不能超过2GB!");if(!video&&e.size/1024/1024>20)return void te.error("图片不能超过20MB!");if(!video&&!Bo.includes(raw.type))return void te.error("不支持的类型文件!");ne("上传中...","loading");try{const file=video?raw:(await pe(raw,{width:3840,quality:.96})).file;const t=await window.__XTAB_UPLOAD(file);a.value.wallpaper.src=t.url,a.value.wallpaper.thumb=t.thumb||t.url,a.value.wallpaper.type=t.type===2||video?2:4,a.value.wallpaper.name=t.name||"自定义壁纸",a.value.wallpaper.time=0,ne("上传成功","check"),Y("baseConfig"),window.__XTAB_WALLPAPERS_CHANGED&&window.__XTAB_WALLPAPERS_CHANGED()}catch(err){v(e),te.error("云端同步失败，已保存到本机")}}'
  await replaceOnce(index, oldUpload, newUpload, 'const file=video?raw:')

  // 上传区预览：视频用 video 元素显示首帧，图片仍走原图片组件。
  const oldPreview =
    '4==E(a).wallpaper.type&&E(a).wallpaper.src?(h(),F(E(N),{key:0,style:{width:"100%",height:"100%"},fit:"cover",src:E(a).wallpaper.thumb},null,8,["src"])):(h(),y("div",ho,[x(d,{size:40},{default:C(()=>[x(E(Ce))]),_:1}),p[7]||(p[7]=w("p",{class:"f14"},"选择图片",-1))]))'
  const newPreview =
    '2==E(a).wallpaper.type&&E(a).wallpaper.src?(h(),y("video",{key:"video",style:{width:"100%",height:"100%",objectFit:"cover"},src:E(a).wallpaper.src,muted:!0,playsinline:!0,preload:"metadata"})):4==E(a).wallpaper.type&&E(a).wallpaper.src?(h(),F(E(N),{key:0,style:{width:"100%",height:"100%"},fit:"cover",src:E(a).wallpaper.thumb},null,8,["src"])):(h(),y("div",ho,[x(d,{size:40},{default:C(()=>[x(E(Ce))]),_:1}),p[7]||(p[7]=w("p",{class:"f14"},"选择图片或视频",-1))]))'
  await replaceOnce(index, oldPreview, newPreview, '2==E(a).wallpaper.type')

  await replaceOnce(
    index,
    '"支持 jpg/png/bmp/gif/webp 等格式；登录后自动同步云端，未登录仅保存在本机"',
    '"支持 jpg/png/bmp/gif/webp 图片和 MP4 视频；登录后自动同步云端，未登录仅保存在本机"',
    'MP4 视频；登录后自动同步云端',
  )

  // 云端列表按后端 type 标记视频，选择时才会写入 wallpaper.type=2。
  await replaceOnce(
    localVideo,
    'map(t=>({id:"cloud-"+t.id,kind:"image",name:t.name||"自定义壁纸",updatedAt:Date.parse(t.createdAt)||Date.now(),remote:{id:t.id,url:t.url,thumb:t.thumb||t.url}}))',
    'map(t=>({id:"cloud-"+t.id,kind:Number(t.type)===2?"video":"image",name:t.name||"自定义壁纸",updatedAt:Date.parse(t.createdAt)||Date.now(),remote:{id:t.id,url:t.url,thumb:t.thumb||t.url}}))',
    'kind:Number(t.type)===2',
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve('tools/patch-wallpaper-mp4.mjs')) {
  await patchWallpaperMp4()
}
