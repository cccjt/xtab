import {expect,it} from 'vitest';
import fs from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';

it('原生交付模块均可解析，固定旧组件不依赖动态代码执行',()=>{
 const errors:string[]=[];
 const files=['public/builtin/runtime.js','public/builtin/legacy-builtins.js',...fs.readdirSync('public/builtin/assets').filter(name=>name.endsWith('.js')).map(name=>'public/builtin/assets/'+name)];
 for(const name of files){const source=ts.createSourceFile(name,fs.readFileSync(name,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);if((source as typeof source&{parseDiagnostics:unknown[]}).parseDiagnostics.length)errors.push(name);}
 expect(errors).toEqual([]);
 expect(fs.readFileSync('public/builtin/legacy-builtins.js','utf8')).not.toMatch(/\b(?:eval|Function)\s*\(/);
});
it('原生入口不加载远程脚本，资源策略保持自有服务边界',()=>{
 const html=fs.readFileSync('public/builtin/index.html','utf8');
 expect(html).not.toMatch(/<script[^>]+https?:/);
 expect(html).toContain("connect-src 'self' https://api.ycwlsoft.com blob: data:");
 expect(html).not.toContain('unsafe-eval');
});
it('原生存储接收快捷链接键，拒绝无关键和超额写入',()=>{
 const messages:unknown[]=[];
 const scope=vm.createContext({TextEncoder,DOMException,window:{fetch:()=>{}},document:{getElementById:()=>({})},location:{origin:'https://local.invalid'},parent:{postMessage:(value:unknown)=>messages.push(value)}});
 const source=fs.readFileSync('native/builtin-runtime.js','utf8').split('/** 限定资源')[0];vm.runInContext(source,scope);
 vm.runInContext("local.setItem('apps','[]');local.setItem('unrelated','ignored')",scope);
 expect(vm.runInContext("local.getItem('apps')",scope)).toBe('[]');
 expect(vm.runInContext("local.getItem('unrelated')",scope)).toBeNull();
 expect(messages).toHaveLength(1);
 expect(()=>vm.runInContext("local.setItem('newtab:large','x'.repeat(262144))",scope)).toThrow();
 expect(vm.runInContext("local.getItem('newtab:large')",scope)).toBeNull();
});
