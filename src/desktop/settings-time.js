/* eslint-disable @typescript-eslint/no-unused-expressions -- 保留原版编译 render 的条件赋值表达式。 */
// 从原版设置叶子迁移；渲染结构和字段联动保留，数据仅修改弹层草稿。
import { SettingsSwitch as e, SettingsSlider as f, SettingsColor as c, SettingsFont as V } from './settings-controls'
import { withOptions as t } from './settings-controls'
import {
  ref as o,
  computed as l,
  openBlock as a,
  createElementBlock as s,
  createElementVNode as r,
  toDisplayString as i,
  normalizeStyle as d,
  normalizeClass as m,
  nextTick as n,
  createVNode as u,
  Fragment as p,
  createCommentVNode as j,
} from 'vue'
const v = ['checked', 'true-value', 'false-value'],
  g = t(
    {
      __name: 'd-toggle',
      props: {
        modelValue: { type: [Number, String, Boolean] },
        title: String,
        trueValue: { type: [Number, String, Boolean], default: !0 },
        falseValue: { type: [Number, String, Boolean], default: !1 },
      },
      emits: ['update:modelValue', 'change'],
      setup(e, { emit: t }) {
        const u = e,
          p = t,
          j = o(null),
          c = l(() => u.modelValue === u.trueValue),
          f = (e) => {
            n(() => {
              const t = e.target.checked ? u.trueValue : u.falseValue
              ;(p('update:modelValue', t), p('change', t))
            })
          },
          V = l(() => {
            let e = document.documentElement.style.getPropertyValue('--primary-color').trim()
            return c.value ? `background-color:${e}10` : ''
          })
        return (t, o) => (
          a(),
          s(
            'div',
            { class: m(['d-toggle ac', { 'is-checked': c.value }]) },
            [
              r(
                'input',
                {
                  class: 'd-toggle__input',
                  ref_key: 'input',
                  ref: j,
                  type: 'checkbox',
                  checked: c.value,
                  onChange: f,
                  'true-value': e.trueValue,
                  'false-value': e.falseValue,
                },
                null,
                40,
                v,
              ),
              r('div', { style: d(V.value), class: 'd-toggle__core' }, i(e.title), 5),
            ],
            2,
          )
        )
      },
    },
    [['__scopeId', 'data-xtab-time-settings']],
  ),
  h = { class: 'setting-panel' },
  x = {
    class: 'flex flex-wrap justify-around items-center p-2 rounded-xl',
    style: { 'background-color': 'rgba(var(--alpha-color),.04)', height: '120px' },
  },
  b = {
    __name: 'time',
    props: { data: { default: {} } },
    setup(t) {
      const o = t
      return (
        null == o.data.show && (o.data.show = !0),
        null == o.data.hour24 && (o.data.hour24 = !0),
        (o, l) => (
          a(),
          s('div', h, [
            u(
              e,
              { async: '', title: '显示时间', modelValue: t.data.show, 'onUpdate:modelValue': l[0] || (l[0] = (e) => (t.data.show = e)) },
              null,
              8,
              ['modelValue'],
            ),
            t.data.show
              ? (a(),
                s(
                  p,
                  { key: 0 },
                  [
                    r('div', x, [
                      u(
                        g,
                        {
                          async: '',
                          title: '月日',
                          'true-value': 'inline',
                          'false-value': 'none',
                          modelValue: t.data.month,
                          'onUpdate:modelValue': l[1] || (l[1] = (e) => (t.data.month = e)),
                        },
                        null,
                        8,
                        ['modelValue'],
                      ),
                      u(
                        g,
                        {
                          async: '',
                          title: '周',
                          'true-value': 'inline',
                          'false-value': 'none',
                          modelValue: t.data.week,
                          'onUpdate:modelValue': l[2] || (l[2] = (e) => (t.data.week = e)),
                        },
                        null,
                        8,
                        ['modelValue'],
                      ),
                      u(
                        g,
                        {
                          async: '',
                          title: '农历',
                          'true-value': 'inline',
                          'false-value': 'none',
                          modelValue: t.data.lunar,
                          'onUpdate:modelValue': l[3] || (l[3] = (e) => (t.data.lunar = e)),
                        },
                        null,
                        8,
                        ['modelValue'],
                      ),
                      u(
                        g,
                        {
                          async: '',
                          title: '24',
                          modelValue: t.data.hour24,
                          'onUpdate:modelValue': l[4] || (l[4] = (e) => (t.data.hour24 = e)),
                        },
                        null,
                        8,
                        ['modelValue'],
                      ),
                      u(
                        g,
                        { async: '', title: '秒', modelValue: t.data.sec, 'onUpdate:modelValue': l[5] || (l[5] = (e) => (t.data.sec = e)) },
                        null,
                        8,
                        ['modelValue'],
                      ),
                      u(
                        g,
                        {
                          async: '',
                          title: '粗体',
                          'true-value': '600',
                          'false-value': '400',
                          modelValue: t.data.fontWeight,
                          'onUpdate:modelValue': l[6] || (l[6] = (e) => (t.data.fontWeight = e)),
                        },
                        null,
                        8,
                        ['modelValue'],
                      ),
                    ]),
                    l[11] || (l[11] = r('p', { class: 'bb w-full mt20 mb10' }, null, -1)),
                    u(
                      f,
                      {
                        async: '',
                        title: '大小',
                        min: 30,
                        max: 130,
                        modelValue: t.data.size,
                        'onUpdate:modelValue': l[7] || (l[7] = (e) => (t.data.size = e)),
                      },
                      null,
                      8,
                      ['modelValue'],
                    ),
                    u(
                      V,
                      { title: '字体', modelValue: t.data.font, 'onUpdate:modelValue': l[8] || (l[8] = (e) => (t.data.font = e)) },
                      null,
                      8,
                      ['modelValue'],
                    ),
                    r('span', null, [
                      l[10] || (l[10] = r('h2', null, '颜色', -1)),
                      u(
                        c,
                        {
                          colors: ['#fff', '#9de5fe', '#b8ceff', '#efabc4', '#daccfd', '#df98fe', '#fceaba', '#f4f7ca', '#d0eabb'],
                          modelValue: t.data.color,
                          'onUpdate:modelValue': l[9] || (l[9] = (e) => (t.data.color = e)),
                          class: 'mb10',
                        },
                        null,
                        8,
                        ['modelValue'],
                      ),
                    ]),
                  ],
                  64,
                ))
              : j('', !0),
          ])
        )
      )
    },
  }
export { b as default }
