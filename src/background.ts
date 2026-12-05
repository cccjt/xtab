import {dispatch,type Message} from './coordinator';
import {widgetService,type WidgetRequest} from './widget-service';
// 不向网页提供外部消息通道，所有消息必须来自本扩展页面。
chrome.runtime.onMessage.addListener((message:Message|WidgetRequest,sender,respond)=>{if(sender.id!==chrome.runtime.id)return false;(message.type==='widgetService'?widgetService(message):dispatch(message)).then(data=>respond({ok:true,data}),error=>respond({ok:false,error:error instanceof Error?error.message:'操作失败'}));return true;});
chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name==='xtab-sync')void dispatch({type:'sync'});});
// 限制存储区域只对受信扩展上下文可见。
void chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
