// 原生目录只暴露元数据；名称、描述、分类和尺寸来自服务端初始化配置。
export const BUILTIN_KINDS={clock:'clock',calendar:'calendar',todo:'todo',notes:'notes',daysMatter:'countdown',worldClock:'world-clock',weather:'weather',topsearch:'news',pandaSports:'competition',pandaMonitor:'server-monitor',pandaStocks:'stock-market',pandaRates:'exchange-rate',pandaScenery:'scenery',pandaPainting:'daily-muse',pandaAnimation:'demos',pandaWoodfish:'wooden-fish',pandaHabits:'habit',pandaWords:'english-words',pandaLinks:'links',pandaRandom:'random-lab',pandaBooks:'bookshelf',pandaBookmarks:'bookmarks',pandaGames:'games',pandaBoard:'go-game',pandaTransfer:'file-transfer',pandaLandlord:'landlord'};
const catalog=Array.isArray(globalThis.__XTAB_CATALOG)?globalThis.__XTAB_CATALOG:[];
export const BUILTINS=catalog.filter(item=>item&&typeof item.id==='string').map(item=>({...item,kind:BUILTIN_KINDS[item.id]||item.kind||item.id}));

/** 按稳定模板标识获取参考组件类型，独有组件使用自身标识。 */
export const nativeKind=id=>BUILTIN_KINDS[id]||id;
