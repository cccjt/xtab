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

// 生命周期变化不能额外保存或绕过正常同步防抖。
it('宿主与运行时不注册关闭或隐藏保存事件',()=>{
 const bridge=readFileSync(new URL('../native/bridge.js',import.meta.url),'utf8');
 for(const code of [source,bridge])expect(code).not.toMatch(/addEventListener\(['"](?:beforeunload|pagehide|visibilitychange)['"]/);
});
