/** 递归下降计算器，仅解析数字与算术符号，不使用 eval / Function。 */
function calculate(source){
 const tokens=source.match(/(?:\d*\.\d+|\d+\.?\d*)|[()+*/%\-]/g)||[];let index=0;
 function value(){const token=tokens[index++];if(token==='-')return -value();if(token==='+')return value();if(token==='('){const result=sum();if(tokens[index++]!==')')throw Error('缺少右括号');return result;}if(token===undefined||!/^(?:\d*\.\d+|\d+\.?\d*)$/.test(token))throw Error('无效数字');return Number(token);}
 function product(){let result=value();while(['*','/','%'].includes(tokens[index])){const op=tokens[index++],next=value();result=op==='*'?result*next:op==='/'?result/next:result%next;}return result;}
 function sum(){let result=product();while(['+','-'].includes(tokens[index])){const op=tokens[index++],next=product();result=op==='+'?result+next:result-next;}return result;}
 const result=sum();if(index!==tokens.length||!Number.isFinite(result))throw Error('算式无效');return result;
}
