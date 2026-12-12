// 轻量 JavaScript 词法配色，仅生成文本片段，不执行源码或生成 HTML。
const JS_KEYWORDS=new Set('async await break case catch class const continue debugger default delete do else export extends finally for from function get if import in instanceof let new of return set static super switch throw try typeof var void while with yield'.split(' '));
const JS_LITERALS=new Set(['true','false','null','undefined','NaN','Infinity']);
const JS_BUILTINS=new Set(['Array','Boolean','Date','Error','JSON','Map','Math','Number','Object','Promise','RegExp','Set','String','Symbol','console','window','document','root','Vue']);

/** 支持未完成输入、多行注释、模板插值和常见正则字面量；每个字符原样保留。 */
export function javascriptTokens(source){
 const tokens=[],templates=[];
 const lex=/\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|\s+|"(?:\\[^\r\n]|[^"\\\r\n])*(?:"|$)|'(?:\\[^\r\n]|[^'\\\r\n])*(?:'|$)|(?:0[xX][\da-fA-F_]+n?|0[bB][01_]+n?|0[oO][0-7_]+n?|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?[\d_]+)?n?)|[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*|(?:===|!==|=>|\*\*=?|==|!=|<=|>=|\?\.|\?\?|&&|\|\||\+\+|--|[+*/%=&|^!<>?-]=?)|[\s\S]/uy;
 const regexp=/\/(?:\\[^\r\n]|\[(?:\\[^\r\n]|[^\]\\\r\n])*\]|[^/\\[\r\n])+\/[a-z]*/y;
 let index=0,expression=true,previous='';
 // 合并连续无样式文本，减少大段空白产生的 DOM 节点。
 function emit(kind,text){if(!text)return;const last=tokens.at(-1);if(kind==='plain'&&last?.kind===kind)last.text+=text;else tokens.push({kind,text});}
 // 模板字符串用栈跟踪插值的花括号，嵌套对象和嵌套模板仍可正确回到字符串配色。
 function template(opening){
  const start=index;if(opening){templates.push({mode:'text',depth:0});index++;}
  while(index<source.length){
   if(source[index]==='\\'){index=Math.min(source.length,index+2);continue;}
   if(source[index]==='`'){index++;emit('string',source.slice(start,index));templates.pop();expression=false;return;}
   if(source[index]==='$'&&source[index+1]==='{'){
    emit('string',source.slice(start,index));emit('punctuation','${');index+=2;
    templates.at(-1).mode='expression';templates.at(-1).depth=0;expression=true;return;
   }
   index++;
  }
  emit('string',source.slice(start,index));
 }
 while(index<source.length){
  const frame=templates.at(-1),char=source[index];
  if(frame?.mode==='text'){template(false);continue;}
  if(char==='`'){template(true);continue;}
  if(frame&&char==='}'&&frame.depth===0){emit('punctuation','}');index++;frame.mode='text';continue;}
  if(char==='/'&&expression&&source[index+1]!=='/'&&source[index+1]!=='*'){
   regexp.lastIndex=index;const match=regexp.exec(source);
   if(match){emit('regex',match[0]);index=regexp.lastIndex;expression=false;previous='/';continue;}
  }
  lex.lastIndex=index;const text=lex.exec(source)[0];index=lex.lastIndex;
  let kind='plain';
  if(/^\s+$/.test(text)){emit(kind,text);continue;}
  if(text.startsWith('//')||text.startsWith('/*')){emit('comment',text);continue;}
  if(text[0]==='"'||text[0]==="'")kind='string';
  else if(/^(?:\d|\.\d)/.test(text))kind='number';
  else if(/^[$_\p{ID_Start}]/u.test(text)){
   if(previous==='.'||previous==='?.')kind=/^\s*\(/.test(source.slice(index))?'function':'property';
   else if(JS_KEYWORDS.has(text))kind='keyword';
   else if(JS_LITERALS.has(text))kind='literal';
   else if(JS_BUILTINS.has(text)||text.startsWith('GM_'))kind='builtin';
   else kind=/^\s*\(/.test(source.slice(index))?'function':'identifier';
  }else kind=/^[{}()[\];,.]$/.test(text)?'punctuation':'operator';
  if(frame&&text==='{')frame.depth++;
  if(frame&&text==='}')frame.depth--;
  emit(kind,text);
  expression=kind==='keyword'||kind==='operator'&&!['++','--','?.'].includes(text)||['(','[','{',',',';',':'].includes(text);
  previous=text;
 }
 return tokens;
}
