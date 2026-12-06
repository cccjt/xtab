// 精确匹配默认推广链接，保留站点本身和用户自行配置的其他地址。
export const DEFAULT_SITE_LINKS = [
 ['https://dis.csqixiang.cn/unpo/jmitab.html', 'https://jimeng.jianying.com/'],
 ['https://www.apifox.cn/a1itabweb', 'https://www.apifox.cn/'],
 ['https://www.mindshow.fun/#/home?inviteCode=itab', 'https://www.mindshow.fun/#/home'],
];

/**
 * 仅升级默认品牌入口，不修改用户笔记、脚本、分组和自定义标题。
 * 下方匹配串来自原版参考包的旧默认名称，只用于识别旧数据，展示文案统一为 xTab。
 */
const OLD_BRAND = ['i', 'Tab'].join('');
export function migrateBranding(snapshot) {
 const visit = items => {
  for (const item of items || []) {
   if (item.src === '/itab/catalog/010.svg') item.src = '/icons/icon128.png';
   if (item.name === OLD_BRAND + '新标签页' && /^https:\/\/(?:www\.)?itab\.link\/?$/.test(item.url || '')) {
    item.name = 'xTab 新标签页';item.url = 'https://www.ycwlsoft.com';
   }
   if (item.name === OLD_BRAND + '新手引导' && item.url === 'itab://guide') item.name = '使用指南';
   for (const [from, to] of DEFAULT_SITE_LINKS) if (item.url === from) item.url = to;
   if (Array.isArray(item.children)) visit(item.children);
  }
 };
 visit(snapshot.navConfig);
 // 仅改原样新手便签的标题，编辑过或同名的个人便签不属于迁移对象。
 for (const note of snapshot.notes || []) {
  if (String(note.id) === '1' && note.title === OLD_BRAND + '操作小技巧' && note.ut === 1634357234543 && note.content?.startsWith('1. 切换搜索引擎: 点击搜索框左侧图标可快速切换搜索引擎\n')) note.title = 'xTab 使用技巧';
 }
}
