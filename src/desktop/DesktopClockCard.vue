<script setup lang="ts">
import { inject } from 'vue'
import { CLOCK_WIDGET_KEY } from './native-widgets'
/** 时钟卡片只读取 Shell 的秒级状态，字号与显示项继续沿用桌面时间设置变量。 */
const clock = inject(CLOCK_WIDGET_KEY)
</script>
<template>
  <div v-if="clock" class="xtab-clock-widget app-date-box ac" data-xtab-clock @click.stop>
    <div class="app-time" :class="{ 'fontFamily-align': clock.fontAlign }" data-xtab-clock>
      <time class="hh" data-xtab-clock>{{ clock.parts.hour }}</time><span class="colon" data-xtab-clock>:</span
      ><time class="mm" data-xtab-clock>{{ clock.parts.minute }}</time
      ><span class="colon" data-xtab-clock style="display: var(--time-sec)">:</span
      ><span class="sec" data-xtab-clock>{{ clock.parts.second }}</span>
    </div>
    <div class="app-date" data-xtab-clock>
      <span class="time-month" data-xtab-clock>{{ clock.dateLine.monthDay }}</span><span class="time-week" data-xtab-clock>{{
        clock.dateLine.week
      }}</span
      ><span class="time-lunar" data-xtab-clock>{{ clock.dateLine.lunar }}</span>
    </div>
  </div>
</template>
