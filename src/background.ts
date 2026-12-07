import {dispatch,type Message} from './coordinator';
import {widgetService,type WidgetRequest} from './widget-service';
// 不向网页提供外部消息通道，所有消息必须来自本扩展页面。
chrome.runtime.onMessage.addListener((message:Message|WidgetRequest,sender,respond)=>{if(sender.id!==chrome.runtime.id)return false;(message.type==='widgetService'?widgetService(message):dispatch(message)).then(data=>respond({ok:true,data}),error=>respond({ok:false,error:error instanceof Error?error.message:'操作失败'}));return true;});
// 定时重试遵守当前编辑防抖，避免在用户持续修改时提前上传。
chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name==='xtab-sync')void dispatch({type:'sync',automatic:true});});
// 限制存储区域只对受信扩展上下文可见；Firefox 没有该 API，缺失时跳过而不是让后台脚本启动失败。
if(typeof chrome.storage.local.setAccessLevel==='function')void chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});

// 每次浏览器启动都检查账号云端版本，并恢复未提交修改；访客不会联网。
chrome.runtime.onStartup.addListener(()=>{void dispatch({type:'load',startup:true}).catch(()=>undefined);});
