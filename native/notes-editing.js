// 菜单、快捷键及源码编辑共用同一格式定义。
export const noteFormats=[
 ['bold','加粗','Ctrl+B','toggleBold'],['italic','斜体','Ctrl+I','toggleItalic'],['strike','删除线','Ctrl+Shift+X','toggleStrike'],['code','行内代码','Ctrl+E','toggleCode'],
 ['h1','一级标题','Ctrl+1','toggleHeading',{level:1}],['h2','二级标题','Ctrl+2','toggleHeading',{level:2}],['h3','三级标题','Ctrl+3','toggleHeading',{level:3}],
 ['bullet','无序列表','Ctrl+Shift+8','toggleBulletList'],['ordered','有序列表','Ctrl+Shift+7','toggleOrderedList'],['quote','引用','Ctrl+Shift+Q','toggleBlockquote']
];
/** 不抢占输入法、Alt 系统按键或普通文字输入。 */
export function noteShortcut(event){
 if(event.isComposing||event.altKey||!(event.ctrlKey||event.metaKey))return null;
 const key=event.key.toLowerCase();
 if(event.shiftKey)return {x:'strike','8':'bullet','*':'bullet','7':'ordered','&':'ordered',q:'quote'}[key]||null;
 return {b:'bold',i:'italic',e:'code','1':'h1','2':'h2','3':'h3'}[key]||null;
}
/** 块级格式扩展至完整行；行内格式仅包裹选区。 */
export function formatMarkdownSelection(text,start,end,action){
 const marker={bold:'**',italic:'*',strike:'~~',code:'`'}[action];
 if(marker)return {text:text.slice(0,start)+marker+text.slice(start,end)+marker+text.slice(end),start:start+marker.length,end:end+marker.length};
 const left=start===0?0:text.lastIndexOf('\n',start-1)+1,rightIndex=text.indexOf('\n',Math.max(start,end-1)),right=rightIndex<0?text.length:rightIndex;
 const prefix={h1:'# ',h2:'## ',h3:'### ',bullet:'- ',ordered:'1. ',quote:'> '}[action];
 if(!prefix)return {text,start,end};
 const lines=text.slice(left,right).split('\n').map(line=>prefix+line).join('\n');
 return {text:text.slice(0,left)+lines+text.slice(right),start:left,end:left+lines.length};
}
