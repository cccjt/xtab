// 从原版设置叶子迁移；渲染结构和字段联动保留，数据仅修改弹层草稿。
import { SettingsSwitch as s } from './settings-controls'
import { ref as o, openBlock as t, createElementBlock as i, createElementVNode as e, createVNode as r, Fragment as p } from 'vue'
const m = { class: 'setting-panel' },
  a = { class: 'setting-panel mt10' },
  j = {
    __name: 'open',
    props: { data: {} },
    setup: (j) => (o, n) => (
      t(),
      i(
        p,
        null,
        [
          e('div', m, [
            r(
              s,
              {
                async: '',
                title: '新标签页打开搜索结果',
                modelValue: j.data.searchBlank,
                'onUpdate:modelValue': n[0] || (n[0] = (s) => (j.data.searchBlank = s)),
              },
              null,
              8,
              ['modelValue'],
            ),
          ]),
          e('div', a, [
            r(
              s,
              {
                async: '',
                title: '新标签页打开图标',
                modelValue: j.data.iconBlank,
                'onUpdate:modelValue': n[1] || (n[1] = (s) => (j.data.iconBlank = s)),
              },
              null,
              8,
              ['modelValue'],
            ),
          ]),
        ],
        64,
      )
    ),
  }
export { j as default }
