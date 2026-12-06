import fs from 'node:fs';

/**
 * 组件目录由服务端初始化配置下发；测试同样从后端资源读取，
 * 不在前端仓库保留第二份名称/尺寸数据。
 */
const file='../ycwlsoft-java/xtab/src/main/resources/xtab/component-catalog.json';
if(fs.existsSync(file))(globalThis as unknown as {__XTAB_CATALOG:unknown}).__XTAB_CATALOG=JSON.parse(fs.readFileSync(file,'utf8'));
