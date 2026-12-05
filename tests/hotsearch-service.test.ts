import {expect,it,vi} from 'vitest';
import fs from 'node:fs';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error 交付资源补丁是原生 JavaScript 模块
import {patchItabTopsearch} from '../tools/patch-itab-topsearch.mjs';
import {nativeWidgetRoute} from '../src/native-widget-service';

it('热搜路由只转发榜单标识与数量，不接受上游网址',()=>{
 expect(nativeWidgetRoute('/api/top/category')).toEqual({path:'/app/xtab/widgets/hot/categories',query:{}});
 expect(nativeWidgetRoute('/api/top/list?id=Jb0vmloB1G&size=20&url=https://evil.example')).toEqual({path:'/app/xtab/widgets/hot/list',query:{id:'Jb0vmloB1G',size:'20'}});
});
/** 执行真实适配器，验证桌面通过宿主取数及失败时不残留示例新闻。 */
function adapter(service:unknown){
 const code=fs.readFileSync('native/content-api.js','utf8').replace("import defaults from './native-defaults.js';",'const defaults={navConfig:[]};').replace('export const b=','globalThis.contentApi=');
 const scope=vm.createContext({window:{__XTAB_SERVICE:service},URLSearchParams});vm.runInContext(code,scope);return scope.contentApi;
}
it('榜单与目录经自有服务通道，保留状态和来源时间',async()=>{
 const response={data:[{id:'1',index:1,title:'真实热点',link:'https://www.baidu.com/s?wd=test',hotValue:'100万'}],status:'ok',updatedAt:'2026-12-05T08:00:00Z'};
 const service=vi.fn().mockResolvedValue(response),api=adapter(service);
 expect(await api.get('/api/top/list',{params:{id:'Jb0vmloB1G',size:20,url:'https://evil.example'}})).toEqual(response);
 expect(service).toHaveBeenCalledWith('native',{path:'/api/top/list?id=Jb0vmloB1G&size=20'});
 await api.get('/api/top/category');expect(service).toHaveBeenLastCalledWith('native',{path:'/api/top/category'});
});
it('接口失败返回可展示的状态，不抛未处理异常或伪造数据',async()=>{
 const api=adapter(vi.fn().mockRejectedValue(Error('内部错误正文')));
 expect(await api.get('/api/top/list',{params:{id:'weibo'}})).toMatchObject({status:'unavailable',data:[],message:'热搜请求失败，请稍后重试'});
});
it('并发卡片共享请求，手动刷新跳过短缓存且不传上游强刷参数',async()=>{
 let done!:(v:unknown)=>void;
 const service=vi.fn().mockImplementation(()=>new Promise(resolve=>{done=resolve})),api=adapter(service);
 const options={params:{id:'baidu',size:20}},first=api.get('/api/top/list',options),second=api.get('/api/top/list',options);
 expect(service).toHaveBeenCalledTimes(1);done({status:'ok',data:[]});await Promise.all([first,second]);
 await api.get('/api/top/list',options);expect(service).toHaveBeenCalledTimes(1);
 const refresh=api.get('/api/top/list',{params:{...options.params,refresh:true}});expect(service).toHaveBeenCalledTimes(2);done({status:'ok',data:[]});await refresh;
 expect(service).toHaveBeenLastCalledWith('native',{path:'/api/top/list?id=baidu&size=20'});
});
it('资源补丁重复运行保持一致，不叠加状态属性或重新接回旧缓存',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'xtab-hot-test-'));
 try{
  fs.mkdirSync(path.join(dir,'chunks'));
  const names=['icon-Bd_tbDna.js','index-BAzQNMi2.js'];
  for(const name of names)fs.copyFileSync('public/itab/chunks/'+name,path.join(dir,'chunks',name));
  await patchItabTopsearch(dir);
  const once=names.map(name=>fs.readFileSync(path.join(dir,'chunks',name),'utf8'));
  await patchItabTopsearch(dir);
  expect(names.map(name=>fs.readFileSync(path.join(dir,'chunks',name),'utf8'))).toEqual(once);
  expect(once[0]).not.toContain('_.get("hotSearch")');
  expect(once[1]).not.toContain('searchTopCategory');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
