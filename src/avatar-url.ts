import { findPreset } from './avatar-presets'

/**
 * 把账号头像转换成可直接用于 <img src> 的图片地址。
 *
 * <p>账号资料只保存 `preset:N` 标识或裁切后的 data URL：上传图片已是图片地址，原样使用；
 * 预设头像由客户端按同一套渐变与图形即时生成 SVG data URL，保持离线可用、跨端一致，
 * 不向服务端或第三方域名发请求。空值与无法识别的标识返回空串，由使用方回退默认头像。</p>
 */
export function avatarImageUrl(value: string | null | undefined): string {
  if (typeof value !== 'string' || !value) return ''
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value)) return value
  const preset = findPreset(value)
  if (!preset) return ''
  const shapes = preset.paths.map((path) => `<path d="${path}" fill="#fff" opacity=".92"/>`).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${preset.from}"/><stop offset="1" stop-color="${preset.to}"/></linearGradient></defs><rect width="48" height="48" fill="url(#g)"/>${shapes}</svg>`
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}
