/**
 * 分组图标：路径数据取自参考运行时实际渲染的 Tabler 线性图标（MIT），
 * 与原版一致使用 24×24 视图、2.4 描边，保证侧栏图形完全相同。
 */
import { GROUP_CATALOG } from './group-catalog'
export interface GroupGlyph {
  paths: string[]
}

const GLYPHS: Record<string, GroupGlyph> = {
  home: {
    paths: [
      'M19 8.71l-5.333 -4.148a2.666 2.666 0 0 0 -3.274 0l-5.334 4.148a2.665 2.665 0 0 0 -1.029 2.105v7.2a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-7.2c0 -.823 -.38 -1.6 -1.03 -2.105',
      'M16 15c-2.21 1.333 -5.792 1.333 -8 0',
    ],
  },
  code: { paths: ['M7 8l-4 4l4 4', 'M17 8l4 4l-4 4', 'M14 4l-4 16'] },
  darw: {
    paths: [
      'M12 21a9 9 0 0 1 0 -18c4.97 0 9 3.582 9 8c0 1.06 -.474 2.078 -1.318 2.828c-.844 .75 -1.989 1.172 -3.182 1.172h-2.5a2 2 0 0 0 -1 3.75a1.3 1.3 0 0 1 -1 2.25',
      'M7.5 10.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0',
      'M11.5 7.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0',
      'M15.5 10.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0',
    ],
  },
  producthunt: {
    paths: ['M10 16v-8h2.5a2.5 2.5 0 1 1 0 5h-2.5', 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0'],
  },
  apiapp: {
    paths: [
      'M12 3c.375 0 .711 .231 .846 .581l1.65 4.29a2.85 2.85 0 0 0 1.632 1.633l4.291 1.65a.906 .906 0 0 1 0 1.692l-4.29 1.65a2.84 2.84 0 0 0 -1.633 1.632l-1.65 4.291a.906 .906 0 0 1 -1.692 0l-1.65 -4.29a2.84 2.84 0 0 0 -1.632 -1.633l-4.291 -1.65a.906 .906 0 0 1 0 -1.692l4.29 -1.65a2.84 2.84 0 0 0 1.633 -1.632l1.65 -4.291a.91 .91 0 0 1 .846 -.581',
    ],
  },
  entertainment: {
    paths: [
      'M12 5h3.5a5 5 0 0 1 0 10h-5.5l-4.015 4.227a2.3 2.3 0 0 1 -3.923 -2.035l1.634 -8.173a5 5 0 0 1 4.904 -4.019h3.4',
      'M14 15l4.07 4.284a2.3 2.3 0 0 0 3.925 -2.023l-1.6 -8.232',
      'M8 9v2',
      'M7 10h2',
      'M14 10h2',
    ],
  },
}

/** 中文分组名兜底：用户自己建的分组没有图标名时，按名称猜一个最接近的线性图标。 */
const NAME_ALIAS: Record<string, string> = {
  主页: 'home',
  首页: 'home',
  编程: 'code',
  开发: 'code',
  设计: 'darw',
  产品: 'producthunt',
  ai: 'apiapp',
  摸鱼: 'entertainment',
  娱乐: 'entertainment',
}

/** 按图标名取路径，未知名称回退主页图标，避免侧栏出现空白。 */
export function groupGlyph(icon: string, name = ''): GroupGlyph {
  const key = icon?.toLowerCase()
  const original = GROUP_CATALOG.find(item => item.icon.toLowerCase() === key)
  if (original) return { paths: original.paths }
  if (key && GLYPHS[key]) return GLYPHS[key]
  const alias = NAME_ALIAS[name?.trim().toLowerCase()] ?? NAME_ALIAS[name]
  return GLYPHS[alias ?? 'home'] ?? GLYPHS.home
}
