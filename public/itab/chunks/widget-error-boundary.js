import { _ as h } from './vendor-vue-QiEyXJYV.js?v=v1118';

// 每张卡片独立捕获 Vue 子树异常，保留桌面和其他组件的交互。
export function withWidgetBoundary(component){
 return {
  name:'XtabWidgetBoundary',inheritAttrs:false,props:component.props,
  data(){return{failed:false,revision:0};},
  errorCaptured(error,_instance,info){
   this.failed=true;
   console.error('[xTab] 组件运行失败',this.$props.data?.id,info,error);
   return false;
  },
  // 重试只重建出错的子树，不修改组件配置或本地数据。
  render(){
   if(!this.failed)return h(component,{...this.$attrs,...this.$props,key:this.revision},this.$slots);
   return h('div',{...this.$attrs,class:['xtab-widget-failure',this.$attrs.class],role:'alert'},[
    h('strong',null,'组件运行出错'),
    h('span',null,'可重试，或右键移除'),
    h('button',{type:'button',onClick:event=>{event.stopPropagation();this.revision++;this.failed=false;}},'重试'),
   ]);
  },
 };
}
