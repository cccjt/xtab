import {_ as h,T as Teleport,s as ref,b as watch,n as nextTick,f as mounted,v as unmounted} from './vendor-vue-QiEyXJYV.js?v=searchfix20261207';
import Tiptap from './tiptap-iMnSy1eP.js?v=searchfix20261207';
import {noteFormats,noteShortcut,formatMarkdownSelection} from './notes-editing.js?v=searchfix20261207';

/** 默认所见即所得编辑 Markdown，仅通过右上角图标展开源码。 */
export default {props:['modelValue','readonly','limit'],emits:['update:modelValue','input'],setup(props,{emit,expose}){
 const sourceMode=ref(false),editor=ref(),textarea=ref(),menu=ref(null),source=ref(props.modelValue||'');
 const format=ref(/^\s*<(?:p|h[1-6]|div|ul|ol|li|table|blockquote|pre|code|strong|b|em|i|u|s|span|mark|br|hr)\b/i.test(source.value)?'html':'markdown');let lastEmitted;
 function update(value){source.value=value;lastEmitted=value;emit('update:modelValue',value);emit('input');}
 watch(()=>props.modelValue,value=>{if(value!==lastEmitted&&value!==source.value)source.value=value||'';});
 // 历史 HTML 先交由原编辑器解析，再保存为 Markdown，避免把标签当正文显示。
 mounted(async()=>{await nextTick();if(format.value==='html'){const value=editor.value?.getMarkdown();if(typeof value==='string'&&(value||!source.value)){format.value='markdown';update(value);}}});
 async function toggleSource(){
  menu.value=null;
  if(!sourceMode.value){const value=editor.value?.getMarkdown();if(typeof value==='string'){format.value='markdown';update(value);}}
  sourceMode.value=!sourceMode.value;await nextTick();if(sourceMode.value)textarea.value?.focus();else editor.value?.focus();
 }
 // 富文本命令沿用原编辑器选区及撤销历史，源码命令保留文本选区。
 async function apply(action){
  if(props.readonly)return;menu.value=null;
  const entry=noteFormats.find(row=>row[0]===action);if(!entry)return;
  if(!sourceMode.value){editor.value?.applyFormat(entry[3],entry[4]);return;}
  const field=textarea.value;if(!field)return;
  const result=formatMarkdownSelection(source.value,field.selectionStart,field.selectionEnd,action);update(result.text);
  await nextTick();field.focus();field.setSelectionRange(result.start,result.end);
 }
 function keydown(event){
  if(event.key==='Escape'){menu.value=null;return;}
  if(event.defaultPrevented||props.readonly)return;
  const action=noteShortcut(event);if(action){event.preventDefault();event.stopPropagation();void apply(action);}
 }
 function context(event){
  if(props.readonly)return;event.preventDefault();event.stopPropagation();
  menu.value={x:Math.max(8,Math.min(event.clientX,innerWidth-242)),y:Math.max(8,Math.min(event.clientY,innerHeight-350))};
 }
 function closeMenu(event){if(!event.target.closest?.('.xtab-notes-menu'))menu.value=null;}
 function closeOnScroll(){menu.value=null;}
 window.addEventListener('pointerdown',closeMenu);window.addEventListener('resize',closeOnScroll);window.addEventListener('scroll',closeOnScroll,true);
 unmounted(()=>{window.removeEventListener('pointerdown',closeMenu);window.removeEventListener('resize',closeOnScroll);window.removeEventListener('scroll',closeOnScroll,true);});
 expose({focus:()=>{if(sourceMode.value)textarea.value?.focus();else editor.value?.focus();}});
 return ()=>h('div',{class:'xtab-notes-editor',onClick:event=>event.stopPropagation(),onKeydown:keydown},[
  h('button',{type:'button',class:'xtab-notes-source-toggle','aria-label':sourceMode.value?'返回所见即所得编辑':'查看 Markdown 源码',title:sourceMode.value?'返回所见即所得编辑':'Markdown 源码','aria-pressed':sourceMode.value,onClick:toggleSource},[
   h('svg',{viewBox:'0 0 24 24',width:18,height:18,fill:'none',stroke:'currentColor','stroke-width':1.7,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'},[h('path',{d:sourceMode.value?'M4 20h4L20 8l-4-4L4 16v4M14 6l4 4':'m8 6-6 6 6 6m8-12 6 6-6 6m-3-15-2 18'})])
  ]),
  h('div',{class:'xtab-notes-editor-body',onContextmenu:context},[
   h(Tiptap,{key:format.value,ref:editor,modelValue:source.value,format:format.value,readonly:props.readonly,limit:props.limit,'onUpdate:modelValue':update,style:{display:sourceMode.value?'none':'block'}}),
   sourceMode.value?h('textarea',{ref:textarea,class:'xtab-notes-source','aria-label':'Markdown 源码',spellcheck:false,readOnly:props.readonly,value:source.value,onInput:event=>update(event.target.value)}):null
  ]),
  menu.value?h(Teleport,{to:'body'},[h('div',{class:'xtab-notes-menu',role:'menu','aria-label':'Markdown 格式',style:{left:menu.value.x+'px',top:menu.value.y+'px'},onContextmenu:event=>event.preventDefault(),onMousedown:event=>event.preventDefault()},noteFormats.map(([key,label,shortcut])=>h('button',{type:'button',role:'menuitem',onClick:()=>apply(key)},[h('span',null,label),h('kbd',null,shortcut)]))) ]):null
 ]);
}};
