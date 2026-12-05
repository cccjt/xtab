import {dispatch,type Message,type ViewState} from './coordinator';
import {widgetService,type WidgetRequest} from './widget-service';
export const isExtension=!!globalThis.chrome?.runtime?.id;
/** 沙箱服务只能经可信宿主进入固定的业务白名单。 */
export async function requestWidget(message:WidgetRequest):Promise<unknown>{if(!isExtension)return widgetService(message);const result=await chrome.runtime.sendMessage(message);if(!result?.ok)throw Error(result?.error||'组件服务暂不可用');return result.data;}
/** 页面只调用明确业务消息，不自行持有会话令牌。 */
export async function request(message:Message):Promise<ViewState>{if(!isExtension){if(['login','sendSms'].includes(message.type))throw Error('账号功能请在安装后的扩展中使用');return dispatch(message);}const result=await chrome.runtime.sendMessage(message);if(!result?.ok)throw Error(result?.error||'后台暂不可用');return result.data as ViewState;}
