import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {expect,it,vi} from 'vitest';
import {compileTemplate} from 'vue/compiler-sfc';
import ts from 'typescript';

const bridge=readFileSync('native/bridge.js','utf8');
const host=readFileSync('src/App.vue','utf8');

// 执行宿主真实挂载回调，确保本地读取被首屏绘制让出，而不是先 await 数据再显示。
it('基础桌面先显示，首帧结束之前不开始本地读取',async()=>{
 const callback=host.slice(host.indexOf('onMounted(async()=>'),host.indexOf('onBeforeUnmount(()=>'));
 let mounted!:()=>Promise<void>,paint!:()=>void;
 const request=vi.fn().mockReturnValue(new Promise(()=>{}));
 vm.runInNewContext(ts.transpileModule(callback,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,{onMounted:(fn:()=>Promise<void>)=>{mounted=fn;},window:{addEventListener(){}},receive(){},keyboard(){},reconnect(){},afterFirstPaint:()=>new Promise<void>(resolve=>{paint=resolve;}),state:{},request,error:{}});
 void mounted();expect(request).not.toHaveBeenCalled();
 expect(host).toContain('<StartupDesktop v-if="!ready"');
 paint();await vi.waitFor(()=>expect(request).toHaveBeenCalledWith({type:'load',localOnly:true}));
});

// 执行真实模板，防止缓存桌面再次被启动遮罩覆盖。
it('桌面启动期间不显示全屏加载提示，保存时仍显示',()=>{
 const template=host.match(/<template>([\s\S]*)<\/template>/)![1];
 const {code}=compileTemplate({source:template,filename:'App.vue',id:'startup'});
 expect(code).not.toContain('正在打开桌面');
 expect(template).toContain('v-if="busy&&!error"');
});

// 执行真实桥接服务入口；首帧前等待，等待阶段不消耗接口超时时间。
it('组件请求在桌面绘制后才发送，慢接口不影响桌面就绪',async()=>{
 const sent:unknown[]=[],timers:unknown[]=[];
 const code=bridge.slice(bridge.indexOf('let version='),bridge.indexOf('// 上传携带 File'));
 const context=vm.createContext({window:{},parent:{postMessage:(message:unknown)=>sent.push(message)},location:{origin:'https://local.test'},crypto:{randomUUID:()=> 'request'},setTimeout:(fn:unknown)=>{timers.push(fn);return timers.length;},clearTimeout:vi.fn()});
 vm.runInContext(code,context);
 vm.runInContext("window.__XTAB_SERVICE('weather')",context);
 await Promise.resolve();expect(sent).toEqual([]);expect(timers).toEqual([]);
 vm.runInContext('releaseServices()',context);
 await Promise.resolve();expect(sent).toHaveLength(1);expect(timers).toHaveLength(1);
});

// 模拟主模块返回后才挂载 DOM，避免过早放行网络，或依赖图片加载事件。
it('实际挂载后经过绘制帧才就绪，不等待图片或接口',async()=>{
 const root={firstElementChild:null as unknown},frames:Array<()=>void>=[];
 let changed!:()=>void;
 const disconnect=vi.fn();
 const code=bridge.slice(bridge.indexOf('async function waitForDesktopPaint'),bridge.indexOf("window.addEventListener('message'"));
 const context=vm.createContext({document:{getElementById:()=>root},MutationObserver:class {constructor(callback:()=>void){changed=callback;}observe(){}disconnect=disconnect;},requestAnimationFrame:(callback:()=>void)=>frames.push(callback)});
 const done=vi.fn();
 const task=vm.runInContext(code+'\nwaitForDesktopPaint()',context).then(done);
 await Promise.resolve();expect(frames).toHaveLength(0);expect(done).not.toHaveBeenCalled();
 root.firstElementChild={};changed();await Promise.resolve();expect(disconnect).toHaveBeenCalledOnce();
 frames.shift()!();expect(done).not.toHaveBeenCalled();
 frames.shift()!();await task;expect(done).toHaveBeenCalledOnce();
});
