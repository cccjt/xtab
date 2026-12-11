// 原生目录只暴露天气、日历、新闻、备忘录四种内置组件；名称、描述、分类和尺寸来自服务端初始化配置。
export const BUILTIN_KINDS = {
  calendar: 'calendar',
  weather: 'weather',
  topsearch: 'news',
  notes: 'notes',
};
const allowed = new Set(Object.keys(BUILTIN_KINDS));
const catalog = Array.isArray(globalThis.__XTAB_CATALOG) ? globalThis.__XTAB_CATALOG : [];
export const BUILTINS = catalog
  .filter((item) => item && typeof item.id === 'string' && allowed.has(item.id))
  .map((item) => ({ ...item, kind: BUILTIN_KINDS[item.id] || item.kind || item.id }));
/** 服务端目录里已下架的组件 ID，用于清理旧桌面实例。 */
export const REMOVED_IDS = new Set(
  catalog.filter((item) => item && typeof item.id === 'string' && !allowed.has(item.id)).map((item) => item.id),
);

/** 按稳定模板标识获取原生组件类型；已下架组件不继续渲染。 */
export const nativeKind = (id) => BUILTIN_KINDS[id] || '';
