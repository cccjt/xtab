<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,ref} from 'vue';
// 首屏时间与搜索仅依赖本机，可在配置读取缓慢或失败时继续使用。
const now=ref(new Date());
const time=computed(()=>now.value.toLocaleTimeString('zh-CN',{hour12:false}));
const date=computed(()=>now.value.toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'}));
let timer:ReturnType<typeof setInterval>;
onMounted(()=>{timer=setInterval(()=>{now.value=new Date();},1000);});
onBeforeUnmount(()=>clearInterval(timer));
</script>
<template>
 <section class="startup-desktop" aria-label="桌面">
  <time class="startup-time">{{time}}</time><div class="startup-date">{{date}}</div>
  <form action="https://www.baidu.com/s" method="get" class="startup-search" role="search">
   <input name="wd" aria-label="搜索内容" placeholder="输入搜索内容" autocomplete="off">
   <button type="submit" aria-label="搜索">搜索</button>
  </form>
 </section>
</template>
<style scoped>
.startup-desktop{position:fixed;inset:0;z-index:1;background:#171d28;color:#fff;display:flex;align-items:center;flex-direction:column;padding:56px 24px;font-family:Arial,"Microsoft YaHei",sans-serif}
.startup-time{font-size:clamp(56px,12vw,88px);font-weight:300;line-height:1.15;font-variant-numeric:tabular-nums}.startup-date{font-size:14px;margin-top:8px}
.startup-search{display:flex;width:min(680px,100%);margin-top:30px;border-radius:28px;background:#ffffff80;overflow:hidden}.startup-search input{flex:1;min-width:0;border:0;background:transparent;padding:15px 20px;color:#171d28;font-size:14px;outline:none}.startup-search button{padding:0 20px;color:#171d28}.startup-search:focus-within{outline:2px solid #ffffffb3;outline-offset:3px}
</style>
