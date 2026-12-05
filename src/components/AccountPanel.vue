<script setup lang="ts">
import {ref,computed,onBeforeUnmount,watch} from 'vue';
import {Cloud as CloudCheck,RefreshCw,LogOut,ArrowRight,Download,HardDrive} from 'lucide-vue-next';
import {request} from '../bridge';
import {validateLogin,validatePhone} from '../auth';
import type {ViewState,Message} from '../coordinator';
const props=defineProps<{state:ViewState;prepare?:()=>Promise<void>}>();const emit=defineEmits<{busy:[value:boolean];state:[state:ViewState];export:[]}>();
const mode=ref<'password'|'sms'>('sms');const account=ref('');const secret=ref('');const busy=ref(false);const error=ref('');const sent=ref(false),remaining=ref(0);let countdown:ReturnType<typeof setInterval>|undefined,active=true;
const needsLogin=computed(()=>!props.state.profile||props.state.document.authExpired);
// 切换分类或关闭设置时清空敏感输入并释放计时器，忽略已卸载页面的异步结果。
watch(mode,()=>{secret.value='';error.value='';});
onBeforeUnmount(()=>{active=false;clearInterval(countdown);secret.value='';emit('busy',false);});
/** 发码成功后按实际时间倒计时，后台标签页节流不会延长提示。 */
function startCountdown(){sent.value=true;const until=Date.now()+60000;remaining.value=60;clearInterval(countdown);countdown=setInterval(()=>{remaining.value=Math.max(0,Math.ceil((until-Date.now())/1000));if(!remaining.value)clearInterval(countdown);},250);}
const username=computed(()=>props.state.profile?.nickname||props.state.profile?.phone||'xTab 用户');
/** 账号操作完成后由父级刷新桌面，失败时保持输入和当前数据。 */
async function run(message:Message){if(busy.value)return;busy.value=true;emit('busy',true);error.value='';try{await props.prepare?.();if(!active)return;const state=await request({...message,key:props.state.key,version:props.state.document.version});if(!active)return;emit('state',state);if(message.type==='login')secret.value='';if(message.type==='sendSms')startCountdown();}catch(e){error.value=e instanceof Error?e.message:'请求失败';}finally{busy.value=false;emit('busy',false);}}
/** 根据用户选择的登录方式提交表单。 */
function submit(){try{validateLogin(mode.value,account.value,secret.value);void run({type:'login',mode:mode.value,account:account.value,secret:secret.value});}catch(e){error.value=(e as Error).message;}}
/** 发码由服务器统一限流，客户端不自行生成验证码。 */
function sendSms(){if(remaining.value)return;try{validatePhone(account.value);void run({type:'sendSms',account:account.value});}catch(e){error.value=(e as Error).message;}}
/** 冲突处理前显式保留用户选中的一端。 */
function resolve(choice:'local'|'cloud'){void run({type:'resolve',key:props.state.key,choice});}
</script>
<template>
 <div class="account-inline" aria-label="账号与同步">
  <!-- 账号资料及登录退出独立成区，同步与存储操作统一下移。 -->
  <section class="account-group" aria-label="账号"><h3>账号</h3><div class="account-card">
  <!-- 登录表单直接展示在设置页，不再叠加欢迎区或独立登录弹窗。 -->
  <div v-if="!needsLogin" class="account-summary"><strong>{{username}}</strong><span>账号已连接</span></div>
  <p v-if="state.document.authExpired" class="notice">登录已过期，请重新验证账号。</p>
  <!-- 普通用户登录复用现有密码及短信接口，不模拟成功。 -->
  <template v-if="needsLogin"><div class="segmented"><button :class="{active:mode==='password'}" :disabled="busy" @click="mode='password'">密码登录</button><button :class="{active:mode==='sms'}" :disabled="busy" @click="mode='sms'">短信注册 / 登录</button></div><form class="login-form" @submit.prevent="submit"><label>手机号<input v-model="account" name="username" type="tel" autocomplete="username" placeholder="请输入手机号" :disabled="busy" required maxlength="11" inputmode="tel"></label><label>{{mode==='password'?'密码':'验证码'}}<div class="input-with-button"><input v-model="secret" :type="mode==='password'?'password':'text'" :autocomplete="mode==='password'?'current-password':'one-time-code'" :placeholder="mode==='password'?'请输入密码':'6 位验证码'" :disabled="busy" :inputmode="mode==='sms'?'numeric':'text'" required :maxlength="mode==='password'?100:6"><button v-if="mode==='sms'" type="button" :disabled="busy||remaining>0||!/^1[3-9]\d{9}$/.test(account.trim())" @click="sendSms">{{remaining?remaining+' 秒后重发':sent?'重新发送':'发送验证码'}}</button></div></label><button class="primary" :disabled="busy">{{busy?'正在连接…':mode==='sms'?'注册 / 登录并同步':'登录并同步'}}<ArrowRight :size="16"/></button></form><p class="login-hint">首次短信验证自动注册。访客桌面保留，登录后可手动导入。</p><button v-if="state.document.authExpired" class="text-button" :disabled="busy" @click="run({type:'logout'})">退出账号，返回访客桌面</button></template>
  <template v-else><div class="account-actions"><button :disabled="busy" @click="run({type:'logout'})"><LogOut :size="16"/>退出登录，返回访客桌面</button><p class="muted">退出后恢复访客桌面，此账号的本地配置继续保留。</p></div></template>
  </div></section>
  <section class="account-group" aria-label="同步与存储"><h3>同步与存储</h3><div class="account-card">
  <!-- 本地保存与云端同步分开展示，未登录也明确说明配置的保存位置。 -->
  <div class="sync-box local-status"><HardDrive :size="23"/><div><strong>{{state.profile?'当前账号配置 · 已保存到本机':'访客配置 · 已保存到本机'}}</strong><p v-if="!needsLogin">{{state.document.localSavedAt?'最近保存 '+new Date(state.document.localSavedAt).toLocaleString('zh-CN'):'设置修改后自动保存在此浏览器'}}</p></div></div>
  <template v-if="!needsLogin"><div class="sync-box"><CloudCheck :size="23"/><div><strong>{{state.document.conflict?'需要处理同步冲突':state.document.error?'暂未同步':state.document.dirty?'设置已保存，等待自动同步':'已同步到云端'}}</strong><p>{{state.document.error||(state.document.lastSynced?'最近同步 '+new Date(state.document.lastSynced).toLocaleString('zh-CN'):'设置修改后会自动同步到云端')}}</p></div></div><button class="primary" :disabled="busy" @click="run({type:'sync'})"><RefreshCw :size="16" :class="{spin:busy}"/>{{busy?'正在同步…':'立即同步'}}</button>
   <div v-if="state.document.conflict" class="conflict-box"><h3>两端都有更新</h3><p>选择保留哪一份桌面。替换前自动保留一份本地恢复副本，也可以先导出备份。</p><div class="button-row"><button :disabled="busy" @click="resolve('local')">使用本机</button><button :disabled="busy||!state.document.conflict.snapshot" @click="resolve('cloud')">使用云端</button></div><button class="text-button" @click="emit('export')"><Download :size="14"/>先导出本机备份</button></div>
   <div class="account-actions"><button :disabled="busy" @click="run({type:'importGuest'})">导入访客桌面到当前账号<ArrowRight :size="15"/></button><p class="muted">账号与访客数据分开保存。导入前会保留当前桌面副本。</p></div></template>
  <p v-if="needsLogin" class="muted">{{state.document.authExpired?'重新登录后可继续同步当前账号桌面。':'访客配置只保存在本机，登录后可使用云同步。'}}</p>
  </div></section>
  <p v-if="error" class="form-error" role="alert">{{error}}</p>
 </div>
</template>
