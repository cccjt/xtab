/** 内置预设头像：渐变底 + 白色几何图形，随扩展离线交付，不请求远程图片。 */
export interface AvatarPreset {
  id: string
  key: string
  from: string
  to: string
  paths: string[]
}

/**
 * 预设头像清单。
 *
 * <p>标识（`preset:N`）是唯一被写进账号资料的内容，图形本身由客户端渲染，
 * 因此换设备、换浏览器登录后仍是同一张头像，服务端也不需要存图片资源。</p>
 */
export const avatarPresets: AvatarPreset[] = [
  { id: 'preset:1', key: 'p1', from: '#5B8DEF', to: '#3B6FE0', paths: ['M8 34 L18 16 L26 28 L31 20 L40 34 Z'] },
  {
    id: 'preset:2',
    key: 'p2',
    from: '#FF8A65',
    to: '#F4511E',
    paths: ['M24 10 L27.5 20.5 L38.5 20.5 L29.6 27.1 L33 37.5 L24 31 L15 37.5 L18.4 27.1 L9.5 20.5 L20.5 20.5 Z'],
  },
  { id: 'preset:3', key: 'p3', from: '#66BB6A', to: '#2E7D32', paths: ['M24 10 L38 24 L24 38 L10 24 Z'] },
  { id: 'preset:4', key: 'p4', from: '#AB7BE8', to: '#7B4FD1', paths: ['M30 12 A13 13 0 1 0 30 36 A10.5 10.5 0 1 1 30 12 Z'] },
  { id: 'preset:5', key: 'p5', from: '#4DD0E1', to: '#0097A7', paths: ['M24 13 A11 11 0 1 0 24.1 13 Z M24 19 A5 5 0 1 1 23.9 19 Z'] },
  {
    id: 'preset:6',
    key: 'p6',
    from: '#FFB74D',
    to: '#EF6C00',
    paths: ['M24 10 C28 16 33 18 33 25 C33 31 29 35 24 35 C19 35 15 31 15 25 C15 21 17 18 19 16 C20 20 22 21 23 21 C23 17 23 13 24 10 Z'],
  },
  {
    id: 'preset:7',
    key: 'p7',
    from: '#F06292',
    to: '#C2185B',
    paths: ['M24 11 C33 13 37 20 35 30 C25 33 15 29 13 21 C15 15 19 12 24 11 Z'],
  },
  {
    id: 'preset:8',
    key: 'p8',
    from: '#90A4AE',
    to: '#546E7A',
    paths: [
      'M14 24 A3.5 3.5 0 1 0 21 24 A3.5 3.5 0 1 0 14 24 Z',
      'M21 24 A3.5 3.5 0 1 0 28 24 A3.5 3.5 0 1 0 21 24 Z',
      'M28 24 A3.5 3.5 0 1 0 35 24 A3.5 3.5 0 1 0 28 24 Z',
    ],
  },
]

/** 按标识查找预设头像，普通图片或空值返回 undefined。 */
export function findPreset(value: string | null | undefined): AvatarPreset | undefined {
  return value ? avatarPresets.find((item) => item.id === value) : undefined
}
