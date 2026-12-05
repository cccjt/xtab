<script setup lang="ts">
import {ref,computed} from 'vue';
import {X,Cloud,Cloud as CloudCheck,RefreshCw,LogOut,ArrowRight,ShieldCheck,Download,HardDrive} from 'lucide-vue-next';
import {request,isExtension} from '../bridge';
import type {ViewState,Message} from '../coordinator';
const props=defineProps<{state:ViewState}>();const emit=defineEmits<{close:[];state:[state:ViewState];export:[]}>();
const mode=ref<'password'|'sms'>('password');const account=ref('');const secret=ref('');const busy=ref(false);const error=ref('');const sent=ref(false);
const username=computed(()=>props.state.profile?.nickname||props.state.profile?.phone||'xTab 用户');
/** 账号操作完成后由父级刷新桌面，失败时保持输入和当前数据。 */
async function run(message:Message){if(busy.value)return;busy.value=true;error.value='';try{const state=await request({...message,key:props.state.key,version:props.state.document.version});emit('state',state);if(message.type==='login')secret.value='';if(message.type==='sendSms')sent.value=true;}catch(e){error.value=e instanceof Error?e.message:'请求失败';}finally{busy.value=false;}}
/** 根据用户选择的登录方式提交表单。 */
function submit(){void run({type:'login',mode:mode.value,account:account.value,secret:secret.value});}
/** 发码由服务器统一限流，客户端不自行生成验证码。 */
function sendSms(){void run({type:'sendSms',account:account.value});}
/** 冲突处理前显式保留用户选中的一端。 */
function resolve(choice:'local'|'cloud'){void run({type:'resolve',key:props.state.key,choice});}
</script>
<template>
 <div class="drawer-backdrop" @click.self="emit('close')"><aside class="drawer account-drawer" role="dialog" aria-modal="true" aria-label="账号与同步"><header class="drawer-header"><div><small>YOUR SPACE, EVERYWHERE</small><h2>让熟悉的桌面，随你而行</h2></div><button class="icon-button" aria-label="关闭账号" @click="emit('close')"><X :size="21"/></button></header><div class="drawer-body">
  <div class="account-hero"><div class="cloud-emblem"><Cloud :size="38" stroke-width="1.4"/></div><h3>{{state.profile?username:'欢迎来到 xTab'}}</h3><p>{{state.profile?'你的账号已连接':'登录云创未来账号，同步你的专属桌面'}}</p></div>
  <!-- 本地保存与云端同步分开展示，未登录也明确说明配置的保存位置。 -->
  <div class="sync-box"><HardDrive :size="23"/><div><strong>{{state.profile?'当前账号配置 · 已保存到本机':'访客配置 · 已保存到本机'}}</strong><p>{{state.document.localSavedAt?'最近保存 '+new Date(state.document.localSavedAt).toLocaleString('zh-CN'):'设置修改后自动保存在此浏览器'}}</p><p>{{state.profile?'退出登录会恢复访客配置，此账号的本地配置继续保留。':'访客配置不会上传云端；登录后可手动导入到账号。'}}</p></div></div>
  <!-- 普通用户登录复用现有密码及短信接口，不模拟成功。 -->
  <template v-if="!state.profile"><div class="segmented"><button :class="{active:mode==='password'}" @click="mode='password'">密码登录</button><button :class="{active:mode==='sms'}" @click="mode='sms'">短信登录</button></div><form class="login-form" @submit.prevent="submit"><label>手机号<input v-model="account" name="username" type="tel" autocomplete="username" placeholder="请输入手机号" required maxlength="30"></label><label>{{mode==='password'?'密码':'验证码'}}<div class="input-with-button"><input v-model="secret" :type="mode==='password'?'password':'text'" :autocomplete="mode==='password'?'current-password':'one-time-code'" :placeholder="mode==='password'?'请输入密码':'6 位验证码'" required :maxlength="mode==='password'?100:6"><button v-if="mode==='sms'" type="button" :disabled="busy||!account" @click="sendSms">{{sent?'重新发送':'发送验证码'}}</button></div></label><button class="primary" :disabled="busy">{{busy?'正在连接…':'登录并同步'}}<ArrowRight :size="16"/></button></form><p class="login-note"><ShieldCheck :size="14"/>账号与密码使用 RSA 加密传输</p><p class="muted">仅支持普通用户账号。短信首次登录自动注册，沿用现有账号规则。</p><p v-if="!isExtension" class="notice">当前为网页预览。安装扩展后即可连接账号服务。</p></template>
  <template v-else><div class="sync-box"><CloudCheck :size="23"/><div><strong>{{state.document.conflict?'需要处理同步冲突':state.document.error?'暂未同步':state.document.dirty?'本地更改等待同步':'桌面已保存'}}</strong><p>{{state.document.error||(state.document.lastSynced?'最近同步 '+new Date(state.document.lastSynced).toLocaleString('zh-CN'):'点击立即同步连接云端')}}</p></div></div><button class="primary" :disabled="busy" @click="run({type:'sync'})"><RefreshCw :size="16" :class="{spin:busy}"/>{{busy?'正在同步…':'立即同步'}}</button>
   <div v-if="state.document.conflict" class="conflict-box"><h3>两端都有更新</h3><p>选择保留哪一份桌面。替换前自动保留一份本地恢复副本，也可以先导出备份。</p><div class="button-row"><button :disabled="busy" @click="resolve('local')">使用本机</button><button :disabled="busy||!state.document.conflict.snapshot" @click="resolve('cloud')">使用云端</button></div><button class="text-button" @click="emit('export')"><Download :size="14"/>先导出本机备份</button></div>
   <div class="account-actions"><button :disabled="busy" @click="run({type:'importGuest'})">导入访客桌面到当前账号<ArrowRight :size="15"/></button><p class="muted">账号与访客数据分开保存。导入前会保留当前桌面副本。</p><button :disabled="busy" @click="run({type:'logout'})"><LogOut :size="16"/>退出登录，返回访客桌面</button></div></template>
  <p v-if="error" class="form-error" role="alert">{{error}}</p>
 </div><footer class="drawer-footer"><ShieldCheck :size="15"/><span>配置优先保存在本机，登录后同步至自有云端</span></footer></aside></div>
</template>
