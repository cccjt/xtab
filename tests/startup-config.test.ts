import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {createDesktop} from '../src/native-model';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// 执行实际便签迁移与桥接初始化写入，重现首帧后的自动保存。
function runtimeSnapshot(snapshot:ReturnType<typeof createDesktop>){
 const next=structuredClone(snapshot);
 vm.runInNewContext(readFileSync('native/itab-notes-data.js','utf8').replace('export function','function')+'\nmigrateItabNotes(snapshot)',{snapshot:next});
 const bridge=readFileSync('native/bridge.js','utf8');
 const storage={setItem(key:string,value:string){if(key!=='collectAnalytics')next.storage[key]=JSON.parse(value);}};
 vm.runInNewContext(bridge.match(/localStorage.setItem\('collectAnalytics'[^\n]+/)![0],{localStorage:storage});
 next.notes.push({id:'__itabNotesMeta__',_meta:'sync',since:1});return next;
}

// 只使用模拟持久层与接口核对已确认的流程，不访问真实账号或服务。
const fixture=vi.hoisted(()=>({store:new Map<string,unknown>(),api:vi.fn()}));
vi.mock('../src/storage',async original=>({...await original<object>(),readStore:async(key:string)=>structuredClone(fixture.store.get(key)),writeStore:async(key:string,value:unknown)=>{fixture.store.set(key,structuredClone(value));}}));
vi.mock('../src/auth',async original=>({...await original<object>(),api:(...args:unknown[])=>fixture.api(...args)}));
beforeEach(()=>{vi.resetModules();vi.useFakeTimers();fixture.store.clear();fixture.api.mockReset();vi.stubGlobal('chrome',{});});
afterEach(()=>{vi.clearAllTimers();vi.useRealTimers();vi.unstubAllGlobals();});
const config=()=>({version:'test',desktop:createDesktop(),catalog:[{id:'clock',component:'clock',name:'时钟',description:'',category:'生活',size:'2x4',kind:'clock'}],wallhaven:{data:[]}});

it('流程要求：访客已有本地桌面时不再请求网络默认配置',async()=>{
 fixture.store.set('guest',{snapshot:createDesktop(),version:1,baseRevision:0,dirty:false});
 fixture.api.mockReturnValue(new Promise(()=>{}));
 const {dispatch}=await import('../src/coordinator');
 await dispatch({type:'load',localOnly:true});
 await dispatch({type:'load',startup:true});
 expect(fixture.api.mock.calls.some(([path])=>path==='/app/xtab/config')).toBe(false);
});

it('流程要求：已登录且无本地配置时应应用已有用户配置，而不是产生默认配置冲突',async()=>{
 fixture.store.set('session',{token:'audit-only',profile:{userId:'42'}});
 const defaults=config();defaults.desktop.navConfig[0].name='网络默认配置';
 const cloud=createDesktop();cloud.navConfig[0].name='用户自己的云端配置';
 fixture.api.mockImplementation(async(path:string)=>{
  if(path==='/app/xtab/config')return defaults;
  if(path==='/app/xtab/catalog')return defaults;
  if(path==='/app/xtab/desktop')return {revision:4,schemaVersion:2,snapshot:cloud};
  if(path==='/app/xtab/notes')return {revision:0,notes:[]};
  throw Error(path);
 });
 const {dispatch}=await import('../src/coordinator');
 const local=await dispatch({type:'load',localOnly:true});
 await dispatch({type:'save',key:local.key,version:local.document.version,desktop:runtimeSnapshot(local.document.snapshot)});
 await dispatch({type:'load',startup:true});
 await vi.advanceTimersByTimeAsync(3500);
 const result=await dispatch({type:'load',localOnly:true});
 expect(result.document.snapshot.navConfig[0].name).toBe('用户自己的云端配置');
 expect(result.document.conflict).toBeUndefined();
});

it('流程要求：默认配置请求未完成时不能把空骨架上传作为用户初始化配置',async()=>{
 fixture.store.set('session',{token:'audit-only',profile:{userId:'42'}});
 fixture.api.mockImplementation(async(path:string,_token:string,body?:any)=>{
  if(path==='/app/xtab/config')return new Promise(()=>{});
  if(path==='/app/xtab/catalog')return new Promise(()=>{});
  if(path==='/app/xtab/desktop')return body?{revision:1,schemaVersion:2,snapshot:body.snapshot}:{revision:0,schemaVersion:2,snapshot:null};
  if(path==='/app/xtab/notes')return {revision:0,notes:[]};
  throw Error(path);
 });
 const {dispatch}=await import('../src/coordinator');
 const local=await dispatch({type:'load',localOnly:true});
 await dispatch({type:'save',key:local.key,version:local.document.version,desktop:runtimeSnapshot(local.document.snapshot)});
 await dispatch({type:'load',startup:true});
 await vi.advanceTimersByTimeAsync(3500);
 const uploads=fixture.api.mock.calls.filter(([path,_token,body])=>path==='/app/xtab/desktop'&&body);
 expect(uploads).toHaveLength(0);
});

it('访客骨架自动保存不会阻止迟到的默认配置，但真实编辑仍受保护',async()=>{
 fixture.api.mockReturnValue(new Promise(()=>{}));
 const {dispatch}=await import('../src/coordinator');
 let local=await dispatch({type:'load',localOnly:true});
 local=await dispatch({type:'save',key:local.key,version:local.document.version,desktop:runtimeSnapshot(local.document.snapshot)});
 expect(local.document.seed).toBe(true);expect(local.document.dirty).toBe(false);
 const defaults=config();defaults.desktop.navConfig[0].name='服务端默认';
 local=await dispatch({type:'applyInit',config:defaults});expect(local.document.snapshot.navConfig[0].name).toBe('服务端默认');
 const edited=runtimeSnapshot(local.document.snapshot);edited.navConfig[0].name='用户编辑';
 local=await dispatch({type:'save',key:local.key,version:local.document.version,desktop:edited});
 expect(local.document.dirty).toBe(true);expect(local.document.seed).toBeUndefined();
});

it('访客默认请求返回前登录，迟到的默认配置不能覆盖用户骨架或标记 dirty',async()=>{
 const defaults=config();defaults.desktop.navConfig[0].name='迟到的访客默认';
 let release!:(value:unknown)=>void;fixture.api.mockReturnValue(new Promise(resolve=>{release=resolve;}));
 const {dispatch}=await import('../src/coordinator');
 await dispatch({type:'load',startup:true});
 fixture.store.set('session',{token:'audit-only',profile:{userId:'42'}});
 await dispatch({type:'load',localOnly:true});release(defaults);
 await vi.waitFor(()=>expect(fixture.store.has('initConfig')).toBe(true));
 const result=await dispatch({type:'load',localOnly:true});
 expect(result.document.snapshot.navConfig[0].name).not.toBe('迟到的访客默认');
 expect(result.document.dirty).toBe(false);expect(result.document.seed).toBe(true);
});

it('目录补取只缓存运行资料，不能写入或替换桌面',async()=>{
 const snapshot=createDesktop();snapshot.navConfig[0].name='本机桌面';
 fixture.store.set('guest',{snapshot,version:3,baseRevision:0,dirty:false});
 fixture.api.mockResolvedValue(config());
 const {dispatch}=await import('../src/coordinator');await dispatch({type:'load',startup:true});
 await vi.waitFor(()=>expect(fixture.store.has('runtimeConfig')).toBe(true));
 expect(fixture.api).toHaveBeenCalledWith('/app/xtab/catalog');
 expect(fixture.store.has('initConfig')).toBe(false);
 expect(fixture.store.get('runtimeConfig')).not.toHaveProperty('desktop');
 expect((await dispatch({type:'load',localOnly:true})).document).toMatchObject({version:3,dirty:false,snapshot});
});

it('骨架上的真实便签编辑不能被默认配置覆盖',async()=>{
 const {dispatch}=await import('../src/coordinator');let local=await dispatch({type:'load',localOnly:true});
 const edited=runtimeSnapshot(local.document.snapshot);edited.notes.push({id:'user-note',title:'用户便签',content:'保留正文'});
 local=await dispatch({type:'save',key:local.key,version:local.document.version,desktop:edited});
 expect(local.document.seed).toBeUndefined();expect(local.document.notesSync?.dirty).toBe(true);
 local=await dispatch({type:'applyInit',config:config()});expect(local.document.snapshot.notes).toContainEqual(edited.notes[1]);
});

it('首次显式重置补取并缓存默认值，并发调用合并，失败后允许重试',async()=>{
 const {ensureDefaultConfig}=await import('../src/init-config');
 fixture.api.mockRejectedValueOnce(Error('离线'));
 await expect(ensureDefaultConfig()).rejects.toThrow('离线');expect(fixture.store.has('initConfig')).toBe(false);
 fixture.api.mockResolvedValue(config());
 const [one,two]=await Promise.all([ensureDefaultConfig(),ensureDefaultConfig()]);expect(one).toEqual(two);
 await ensureDefaultConfig();expect(fixture.api).toHaveBeenCalledTimes(2);expect(fixture.api).toHaveBeenLastCalledWith('/app/xtab/config');
});
