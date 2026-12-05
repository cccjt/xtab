<script setup lang="ts">
import {onMounted,onBeforeUnmount,ref,shallowRef} from 'vue';
import {X,Cloud,Download,Upload,RotateCcw} from 'lucide-vue-next';
import accountStyles from './account-inline.css?url';
import AccountPanel from './components/AccountPanel.vue';
import {request,requestWidget} from './bridge';
import {uploadWallpaper} from './wallpaper-service';
import {createDesktop,validateDesktop,portableDesktop,type Desktop} from './native-model';
import type {ViewState} from './coordinator';
import {writeExitCheckpoint,clearExitCheckpoint,readExitCheckpoints} from './exit-checkpoint';
const frame=ref<HTMLIFrameElement>(),state=ref<ViewState>(),panel=ref(''),error=ref(''),busy=ref(false),ready=ref(false),fileInput=ref<HTMLInputElement>();
const accountTarget=shallowRef<HTMLElement|null>(null),accountBusy=ref(false);let reopenAccount=false;
let pending:Desktop|undefined,draft:Desktop|undefined,saveTask:Promise<void>|undefined,saving=false,editing=false,blocked=false,revision=0,poll:ReturnType<typeof setInterval>,lastSnapshot='',previousFocus:Element|null=null;
const checkpointId=crypto.randomUUID();let leaving:Promise<void>|undefined;
let flushFrame: (()=>void)|undefined;
/** 可信父页掌握版本与会话，原版页面只接收布局数据。 */
function send(value:unknown){frame.value?.contentWindow?.postMessage(JSON.parse(JSON.stringify(value)),location.origin);}
/** 初始化只传公开展示资料，不传登录凭据。 */
function initialize(){if(state.value)send({type:'xtab:init',key:state.value.key,instance:revision,profile:state.value.profile?{userId:state.value.profile.userId,nickname:state.value.profile.nickname}:null,version:state.value.document.version,snapshot:state.value.document.snapshot});}
/** 切换用户或云端桌面时重新创建运行环境，释放旧用户状态。 */
function reloadDesktop(){reopenAccount=!!accountTarget.value;accountTarget.value=null;ready.value=false;editing=false;draft=undefined;revision++;lastSnapshot=JSON.stringify(state.value?.document.snapshot);if(frame.value)frame.value.src='/itab/index.html?revision='+revision;}
/** 连续编辑串行提交，后一轮使用前一轮确认的本地版本。 */
function flush(closing=false):Promise<void>{if(saveTask)return saveTask;if(!state.value||blocked||!pending)return Promise.resolve();saving=true;const generation=revision;saveTask=(async()=>{try{while(pending&&state.value&&generation===revision){const desktop=pending;pending=undefined;const checkpoint=writeExitCheckpoint(checkpointId,state.value.key,state.value.document.version,JSON.parse(lastSnapshot),desktop);const next=await request({type:'save',key:state.value.key,version:state.value.document.version,desktop,closing});if(generation!==revision)return;state.value=next;clearExitCheckpoint(checkpoint);lastSnapshot=JSON.stringify(desktop);send({type:'xtab:ack',version:next.document.version});}}catch(e){if(generation===revision){blocked=true;error.value=(e as Error).message+'；请先导出当前编辑再刷新。';}}finally{saving=false;saveTask=undefined;}})();return saveTask;}
/** 打开账号或备份前刷新原版组件的延迟写入。 */
async function settleDesktop(){if(ready.value){await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>{flushFrame=undefined;reject(Error('桌面仍在保存，请稍后重试'));},5000);flushFrame=()=>{clearTimeout(timer);flushFrame=undefined;resolve();};send({type:'xtab:flush'});});}await flush();}
/** 对话框阻止继续编辑，待桌面保存后再执行账号切换。 */
async function openPanel(name:string){previousFocus=document.activeElement;busy.value=true;try{await settleDesktop();if(name==='backup')panel.value='backup';else{panel.value='';send({type:'xtab:settings',account:true});}}catch(e){error.value=(e as Error).message;}finally{busy.value=false;}}
/** 只挂载到当前同源设置页的固定插槽，表单逻辑和认证请求仍由宿主管理。 */
function mountAccount(){const doc=frame.value?.contentDocument,target=doc?.getElementById('xtab-account-host');if(!doc||!target)return;if(!doc.getElementById('xtab-account-style')){const link=doc.createElement('link');link.id='xtab-account-style';link.rel='stylesheet';link.href=new URL(accountStyles,location.href).href;doc.head.append(link);}accountTarget.value=target;}
/** 只信任当前同源 iframe 的消息，认证凭据不会通过此通道传递。 */
function receive(event:MessageEvent){if(event.source!==frame.value?.contentWindow||event.origin!==location.origin)return;const data=event.data;
 if(data?.type==='xtab:handshake')initialize();
 if(data?.type!=='xtab:handshake'&&data?.instance!==revision)return;
 // 上传包含二进制 File，不能走 JSON 消息通道；由宿主直接持有会话上传。
 if(data?.type==='xtab:wallpaperUpload'&&state.value){const generation=revision,id=data.id;if(typeof id!=='string'||id.length>80)return;void uploadWallpaper(data.file).then(value=>{if(generation===revision)send({type:'xtab:serviceResult',instance:generation,id,value});},e=>{if(generation===revision)send({type:'xtab:serviceResult',instance:generation,id,error:String(e.message||e).slice(0,200)});});return;}
 if(data?.type==='xtab:service'&&state.value){const generation=revision,id=data.id;if(typeof id!=='string'||id.length>80)return;void requestWidget({type:'widgetService',key:state.value.key,service:data.service,params:data.params}).then(value=>{if(generation===revision)send({type:'xtab:serviceResult',instance:generation,id,value});},e=>{if(generation===revision)send({type:'xtab:serviceResult',instance:generation,id,error:String(e.message||e).slice(0,200)});});return;}
 if(data?.type==='xtab:ready'){ready.value=true;if(reopenAccount||location.hash==='#account'){send({type:'xtab:settings',account:true});reopenAccount=false;}else if(location.hash==='#settings')send({type:'xtab:settings'});}
 if(data?.type==='xtab:open'){if(data.panel==='account-mount')mountAccount();else if(data.panel==='account-unmount')accountTarget.value=null;else void openPanel(data.panel);}
 if(data?.type==='xtab:flushed')flushFrame?.();
 if(data?.type==='xtab:editing')editing=!!data.editing;
 if(data?.type==='xtab:error')error.value=String(data.message);
 if(data?.type==='xtab:change'){try{draft=validateDesktop(data.snapshot);pending=draft;void flush();}catch(e){error.value=(e as Error).message;}}
}
/** 账号操作返回后应用相应分区，丢弃旧运行环境的待提交消息。 */
function accountState(next:ViewState){const changed=next.key!==state.value?.key||JSON.stringify(next.document.snapshot)!==lastSnapshot;state.value=next;pending=undefined;blocked=false;if(changed)reloadDesktop();}
function close(){panel.value='';if(previousFocus instanceof HTMLElement)previousFocus.focus();}
/** 导出仅包含桌面快照，不包含账号令牌。 */
function exportBackup(){const snapshot=draft||state.value?.document.snapshot;if(!snapshot)return;const url=URL.createObjectURL(new Blob([JSON.stringify(portableDesktop(snapshot),null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='xtab-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
async function replaceDesktop(snapshot:Desktop){if(!state.value)return;busy.value=true;try{await flush();state.value=await request({type:'import',key:state.value.key,version:state.value.document.version,desktop:snapshot});pending=undefined;blocked=false;reloadDesktop();}catch(e){error.value=(e as Error).message;}finally{busy.value=false;}}
async function importBackup(event:Event){const file=(event.target as HTMLInputElement).files?.[0];if(!file)return;try{if(file.size>1048576)throw Error('备份不能超过 1 MiB');await replaceDesktop(validateDesktop(JSON.parse(await file.text())));}catch(e){error.value=(e as Error).message;}(event.target as HTMLInputElement).value='';}
/** 设置页打开时也刷新同步结果；涉及桌面或账号变化则等待编辑结束，避免覆盖草稿。 */
async function refresh(){
 if(saving||pending||accountBusy.value||blocked||busy.value)return;
 const generation=revision;
 try{
  const next=await request({type:'load'});
  if(!state.value||generation!==revision||saving||pending||accountBusy.value||blocked||busy.value)return;
  const changed=next.key!==state.value.key||JSON.stringify(next.document.snapshot)!==lastSnapshot;
  if(changed&&(editing||panel.value||accountTarget.value))return;
  state.value=next;
  if(changed)reloadDesktop();
 }catch{/* 离线保留已加载桌面。 */}
}
/** 网络恢复时重试当前账号；先落盘桌面编辑，再请求云端，访客不发起同步。 */
async function reconnect(){if(!state.value?.profile||busy.value||accountBusy.value||blocked)return;const key=state.value.key;try{await settleDesktop();if(blocked||state.value?.key!==key)return;await request({type:'sync',key,automatic:true});await refresh();}catch{/* 同步错误由持久化状态展示，下次恢复网络或手动同步重试。 */}}
/** 页面隐藏或关闭时先同步留下恢复记录，再立即落盘并提交，不等待 3 秒防抖。 */
function leaveDesktop(){
 if(!state.value||!ready.value||blocked)return;
 try{
  const runtime=frame.value?.contentWindow as (Window&{__XTAB_CHECKPOINT?:()=>{instance:number;snapshot:Desktop}|null})|null;
  const current=runtime?.__XTAB_CHECKPOINT?.();
  if(current?.instance===revision){
   const snapshot=validateDesktop(current.snapshot);
   if(JSON.stringify(snapshot)!==lastSnapshot){
    writeExitCheckpoint(checkpointId,state.value.key,state.value.document.version,JSON.parse(lastSnapshot),snapshot);
    draft=snapshot;pending=snapshot;
   }
  }
 }catch(e){error.value='关闭前保存失败：'+(e as Error).message;return;}
 if(leaving)return;
 const key=state.value.key;
 // 已落盘的待提交设置先提交，不等待编辑器的异步刷新；随后补交刷新产生的新修改。
 const submit=async()=>{if(!blocked&&state.value?.key===key&&state.value.document.dirty){const next=await request({type:'exit',key});if(state.value?.key===key)state.value=next;}};
 leaving=(async()=>{try{await flush(true);await submit();await settleDesktop();await submit();}catch(e){error.value=(e as Error).message;}finally{leaving=undefined;}})();
}
/** 隐藏是浏览器可靠的最后保存时机之一，保留关闭事件作为补充。 */
function visibility(){if(document.visibilityState==='hidden')leaveDesktop();}
/** 恢复同账号退出记录；版本冲突时保留记录和导出内容，不覆盖另一标签页。 */
async function recoverExit(){
 if(!state.value)return;
 for(const checkpoint of readExitCheckpoints(state.value.key)){
  try{state.value=await request({type:'recover',key:checkpoint.key,version:checkpoint.version,desktop:checkpoint.snapshot,baseline:checkpoint.baseline});clearExitCheckpoint(checkpoint);}
  catch(e){draft=checkpoint.snapshot;blocked=true;error.value=(e as Error).message;break;}
 }
}
function keyboard(event:KeyboardEvent){if(event.key==='Escape'){close();return;}if(event.key==='Tab'&&panel.value){const elements=Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"] button,[role="dialog"] input')).filter(el=>!el.hasAttribute('disabled'));const first=elements[0],last=elements.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}}
onMounted(async()=>{window.addEventListener('message',receive);window.addEventListener('keydown',keyboard);window.addEventListener('online',reconnect);document.addEventListener('visibilitychange',visibility);window.addEventListener('pagehide',leaveDesktop);window.addEventListener('beforeunload',leaveDesktop);try{state.value=await request({type:'load',startup:true});await recoverExit();lastSnapshot=JSON.stringify(state.value.document.snapshot);initialize();poll=setInterval(refresh,2000);}catch(e){error.value=(e as Error).message;}});
onBeforeUnmount(()=>{window.removeEventListener('message',receive);window.removeEventListener('keydown',keyboard);window.removeEventListener('online',reconnect);document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',leaveDesktop);window.removeEventListener('beforeunload',leaveDesktop);clearInterval(poll);});
</script>
<template>
 <main class="native-host"><iframe ref="frame" src="/itab/index.html" title="xTab 新标签页桌面" @load="initialize"/>
  <div v-if="(!ready||busy)&&!error" class="native-loading">{{busy?'正在保存桌面…':'正在打开桌面…'}}</div>
  <button v-if="state?.document.conflict||state?.document.error" class="sync-alert" @click="openPanel('account')"><Cloud :size="14"/>{{state.document.conflict?'同步冲突':'同步未完成'}}</button>
  <div v-if="error" class="native-error" role="alert"><span>{{error}}</span><button @click="exportBackup">导出桌面</button><button aria-label="关闭提示" @click="error=''"><X :size="16"/></button></div>
  <Teleport v-if="state&&accountTarget" :to="accountTarget"><AccountPanel :state="state" :prepare="settleDesktop" @busy="accountBusy=$event" @state="accountState" @export="exportBackup"/></Teleport>
  <div v-if="state&&panel==='backup'" class="backup-overlay" @click.self="close"><section class="native-backup" role="dialog" aria-modal="true" aria-label="备份与恢复"><header><h2>备份与恢复</h2><button aria-label="关闭备份" @click="close"><X :size="20"/></button></header><p>保存完整桌面、分组、组件设置、待办和备忘录。</p>
   <button @click="exportBackup"><Download :size="18"/><span>导出备份<small>将当前桌面保存为 JSON 文件</small></span></button>
   <button :disabled="busy" @click="fileInput?.click()"><Upload :size="18"/><span>导入备份<small>替换前自动保留当前桌面的恢复副本</small></span></button><input ref="fileInput" hidden type="file" accept="application/json,.json" @change="importBackup">
   <button :disabled="busy||!state.document.backup" @click="state.document.backup&&replaceDesktop(state.document.backup)"><RotateCcw :size="18"/><span>恢复上一次桌面<small>恢复导入或云端替换前的副本</small></span></button>
   <button :disabled="busy" @click="replaceDesktop(createDesktop())"><RotateCcw :size="18"/><span>恢复默认布局<small>恢复六个分组与默认组件，当前桌面保留为恢复副本</small></span></button>
   <button @click="openPanel('account')"><Cloud :size="18"/><span>账号与云同步<small>连接云创未来账号</small></span></button>
  </section></div>
 </main>
</template>
