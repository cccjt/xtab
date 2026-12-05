import {describe,it,expect} from 'vitest';
import {createDesktop,validateDesktop,migrateLegacy,portableDesktop} from '../src/native-model';
import {createDesktop as legacyDesktop} from '../src/model';

describe('原版结构与账号边界',()=>{
 it('天气城市与状态进入本地及云端快照，刷新后不丢失选择',()=>{const desktop=createDesktop();desktop.storage.weather={location:{id:'1',name:'成都',coords:'104.06667,30.66667'},now:{tmp:15}};expect(validateDesktop(desktop).storage.weather).toEqual(desktop.storage.weather);expect(portableDesktop(desktop).storage.weather).toEqual(desktop.storage.weather);});
 it('默认六分组和原版尺寸通过校验',()=>{const d=validateDesktop(createDesktop());expect(d.navConfig.map(g=>g.name)).toEqual(['主页','编程','设计','产品','AI','摸鱼']);expect(d.baseConfig.icon).toMatchObject({iconSize:60,iconX:30,iconY:30,iconRadius:18,width:1540});});
 it('拒绝凭据混入组件配置',()=>{const d=createDesktop();d.navConfig[0].token='secret';expect(()=>validateDesktop(d)).toThrow('凭据');});
 it('拒绝脚本网址和原型污染',()=>{const d=createDesktop();d.navConfig[0].children=[{id:'unsafe',type:'icon',name:'危险',url:'javascript:alert(1)'}];expect(()=>validateDesktop(d)).toThrow();expect(()=>validateDesktop(JSON.parse(JSON.stringify(createDesktop()).replace('"schemaVersion":2','"__proto__":{},"schemaVersion":2')))).toThrow();});
 it('拒绝未知组件存储项和超限快照',()=>{const d=createDesktop();d.storage.userInfo={phone:'123'};expect(()=>validateDesktop(d)).toThrow();delete d.storage.userInfo;d.notes=['x'.repeat(1048576)];expect(()=>validateDesktop(d)).toThrow('1 MiB');});
 it('便签保留全文并拒绝执行型 HTML',()=>{const d=createDesktop();d.notes=[{id:'note1',title:'我的便签',content:'<p>正文</p>'}];expect(validateDesktop(d).notes).toEqual(d.notes);d.notes=[{id:'note1',content:'<img onerror="alert(1)">'}];expect(()=>validateDesktop(d)).toThrow();});
 it('旧版站点和便签可迁移且不修改原备份',()=>{const old=legacyDesktop();const before=JSON.stringify(old);const d=migrateLegacy(old);expect(d.navConfig[0].name).toBe(old.groups[0].name);expect(d.notes.length).toBeGreaterThan(0);expect(JSON.stringify(old)).toBe(before);});
 it('原版自定义文字图标可保存',()=>{const d=createDesktop();(d.navConfig[0].children as unknown[]).push({id:'custom',type:'text',name:'自建站',url:'https://example.com',iconText:'自'});expect(validateDesktop(d)).toEqual(d);});
 it('拒绝导致原版组件崩溃的搜索配置和无效尺寸',()=>{const d=createDesktop();d.baseConfig.topSearch=[];expect(()=>validateDesktop(d)).toThrow('搜索配置');const other=createDesktop();(other.baseConfig.icon as Record<string,number>).iconSize=0;expect(()=>validateDesktop(other)).toThrow('布局尺寸');});
 it('拒绝会导致初始化失败或被覆盖的便签',()=>{const d=createDesktop();d.notes=[null];expect(()=>validateDesktop(d)).toThrow();d.notes=[{id:'same',title:'1',content:'1'},{id:'same',title:'2',content:'2'}];expect(()=>validateDesktop(d)).toThrow('重复');});
 it('本机壁纸地址不进入备份且不改变本地选择',()=>{const d=createDesktop();d.baseConfig.wallpaper={src:'opfs:xtab-wallpaper-guest/example',source:'local-image'};expect(portableDesktop(d).baseConfig.wallpaper).toEqual(createDesktop().baseConfig.wallpaper);expect(d.baseConfig.wallpaper).toMatchObject({source:'local-image'});});
 it('旧版待办迁移为原版 content 字段',()=>{const old=legacyDesktop();old.widgets=[{id:'todo',kind:'todo',title:'待办',size:'wide',todos:[{id:'t1',text:'迁移内容',done:false}]}];expect(migrateLegacy(old).storage['db:todo']).toMatchObject([{content:'迁移内容',folderId:'',done:false}]);});
});


it('首次启动与重置使用同一默认配置，默认值不携带个人内容和天气缓存',async()=>{
 const {readFile}=await import('node:fs/promises'),d=createDesktop();
 expect(JSON.parse(await readFile('public/itab/defaults.json','utf8'))).toEqual(d);
 const module=await readFile('public/itab/chunks/native-defaults.js','utf8');
 expect(JSON.parse(module.replace(/^export default /,'').replace(/;\s*$/,''))).toEqual(d);
 const storageModule=await readFile('public/itab/chunks/globStorageState-Ci2MglOw.js','utf8');
 expect(JSON.parse(storageModule.split('},h=')[1].split(',d=Object.freeze')[0])).toEqual(d.baseConfig);
 expect(d.notes).toEqual([]);expect(d.storage.todo).toBeUndefined();expect(d.storage.searchHistory).toBeUndefined();
 expect(d.storage.weather).toMatchObject({recentCities:[],hourly:[],daily_forecast:[]});
 const notes=(d.navConfig[0].children as any[]).find(item=>item.config?.builtinTemplate==='notes');
 expect(notes.config.scriptData.notes).toEqual([]);
});
