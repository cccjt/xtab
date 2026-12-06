import {BUILTINS as SCRIPT_BUILTINS} from './builtin-scripts.js?v=mxbpfyjc';
// 原生目录只暴露元数据；旧源码仅用于识别未改动的历史实例。
export const BUILTIN_KINDS={clock:'clock',calendar:'calendar',todo:'todo',notes:'notes',daysMatter:'countdown',worldClock:'world-clock',weather:'weather',topsearch:'news',pandaSports:'competition',pandaMonitor:'server-monitor',pandaStocks:'stock-market',pandaRates:'exchange-rate',pandaScenery:'scenery',pandaPainting:'daily-muse',pandaAnimation:'demos',pandaWoodfish:'wooden-fish',pandaHabits:'habit',pandaWords:'english-words',pandaLinks:'links',pandaRandom:'random-lab',pandaBooks:'bookshelf',pandaBookmarks:'bookmarks',pandaGames:'games',pandaBoard:'go-game',pandaTransfer:'file-transfer',pandaLandlord:'landlord'};
const descriptions={weather:'查看城市天气，数据经自有服务转接',topsearch:'浏览平台热榜，数据经自有服务转接',movieCalendar:'每日电影灵感与日期',pandaAnimation:'选择桌面动效，打开详情体验',pandaHabits:'记录每日习惯与打卡历史',pandaWords:'每日单词与英语学习',pandaBooks:'书架与阅读进度',pandaBookmarks:'搜索与管理常用书签',pandaGames:'选择并打开桌面小游戏',pandaBoard:'围棋棋盘与对局' };
// 新增日历默认使用横向月历布局，已有实例的独立尺寸保持不变。
export const BUILTINS=[...SCRIPT_BUILTINS.map(({source,...item})=>({...item,size:['calendar','topsearch'].includes(item.id)?'2x4':item.size,kind:BUILTIN_KINDS[item.id]||item.id,name:item.id==='pandaRates'?'汇率':item.name,description:descriptions[item.id]||item.description.replace(/可编辑[^，。]*脚本/g,'原生组件')})),
 {id:'pandaTransfer',component:'pandaTransfer',kind:'file-transfer',name:'文件传输',description:'设备间文件传输，服务状态以详情为准',category:'工具',size:'2x2'},
 {id:'pandaLandlord',component:'pandaLandlord',kind:'landlord',name:'斗地主',description:'打开牌桌，在线能力以服务状态为准',category:'娱乐',size:'2x2'}];

/** 按稳定模板标识获取参考组件类型，独有组件使用自身标识。 */
export const nativeKind=id=>BUILTIN_KINDS[id]||id;
