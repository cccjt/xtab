import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {expect,it} from 'vitest';

// 执行宿主实际保存函数，覆盖无待保存内容时错误保留 Promise 的回归。
const source=readFileSync(new URL('../src/App.vue',import.meta.url),'utf8');
const start=source.indexOf('function flush(');
const end=source.indexOf('/** 打开账号',start);
const implementation=ts.transpileModule(source.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
it('空 flush 后继续编辑仍然提交，并允许后续多轮保存',async()=>{
 const result=await vm.runInNewContext(`(async()=>{
 let pending,saveTask,saving=false,blocked=false,revision=0,lastSnapshot='{}',count=0;
 const checkpointId='test',writeExitCheckpoint=()=>({}),clearExitCheckpoint=()=>{};
 const state={value:{key:'guest',document:{version:0}}},error={value:''};
 const send=()=>{};
 const request=async()=>{count++;return {key:'guest',document:{version:count}};};
 ${implementation}
 await flush();pending={name:'first'};await flush();await flush();pending={name:'second'};await flush();
 return {count,version:state.value.document.version,blocked,taskCleared:saveTask===undefined};
 })()`);
 expect(result).toEqual({count:2,version:2,blocked:false,taskCleared:true});
});

// 关闭事件同步留下快照，网络提交不依赖编辑器稍后发出的刷新回执。
it('关闭时先留恢复记录并提交，再等待编辑器刷新',async()=>{
 const leaveStart=source.indexOf('function leaveDesktop()');
 const leaveEnd=source.indexOf('/** 隐藏',leaveStart);
 const leaveCode=ts.transpileModule(source.slice(leaveStart,leaveEnd),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 const result=await vm.runInNewContext(`(async()=>{
  const events=[],state={value:{key:'user:42',document:{version:1,dirty:true}}},ready={value:true},error={value:''};
  const frame={value:{contentWindow:{__XTAB_CHECKPOINT:()=>({instance:0,snapshot:{changed:true}})}}};
  let blocked=false,revision=0,lastSnapshot='{}',draft,pending,leaving,release;
  const checkpointId='test',validateDesktop=value=>value,writeExitCheckpoint=()=>events.push('checkpoint');
  const flush=async()=>{},request=async message=>{events.push(message.type);return {key:'user:42',document:{dirty:false}};};
  const gate=new Promise(resolve=>release=resolve),settleDesktop=async()=>{events.push('settle');await gate;};
  ${leaveCode}
  leaveDesktop();const task=leaving,immediate=events.slice();
  await Promise.resolve();await Promise.resolve();const beforeRelease=events.slice();
  release();await task;return {immediate,beforeRelease,events,error:error.value};
 })()`);
 expect(result.immediate).toEqual(['checkpoint']);
 expect(result.beforeRelease).toContain('exit');
 expect(result.events).toEqual(['checkpoint','exit','settle']);
 expect(result.error).toBe('');
});
