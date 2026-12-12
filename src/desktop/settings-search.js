// 原版搜索设置只保留桌面字段，移除已停用的网页悬浮窗分支。
import { SettingsSwitch as e, SettingsSlider as t } from './settings-controls'
import {
  ref as h,
  openBlock as n,
  createElementBlock as m,
  createElementVNode as u,
  createVNode as c,
  Fragment as j,
  createCommentVNode as g,
} from 'vue'
const L = { class: 'setting-panel mb10' },
  k = { key: 0, class: 'flex-col mt10 lh24 bg-white rounded-[12px] overflow-hidden' },
  I = { class: 'w-full' },
  z = { class: 'mb-2 w-full border-t border-t-black/5' },
  S = { class: 'd-flex-between setting-panel mt10 lh24', style: { color: 'rgba(var(--alpha-color), 0.7)' } },
  B = {
    __name: 'search',
    props: { data: { default: {} } },
    setup(r) {
      const d = h(!0)
      const p = r,
        x = [
          { label: '百度翻译', value: 'https://fanyi.baidu.com/mtpe-individual/transText?query=%s' },
          { label: 'DeepL翻译', value: 'https://www.deepl.com/zh/translator#zh/en/' },
        ]
      return (
        p.data.translate && p.data.translate.includes('translate.volcengine.com') && (p.data.translate = x[0].value),
        (s, i) => (
          n(),
          m('span', null, [
            u('div', L, [
              c(
                e,
                {
                  async: '',
                  title: '显示搜索栏',
                  modelValue: r.data.show,
                  'onUpdate:modelValue': i[0] || (i[0] = (e) => (r.data.show = e)),
                },
                null,
                8,
                ['modelValue'],
              ),
              r.data.show
                ? (n(),
                  m(
                    j,
                    { key: 0 },
                    [
                      c(
                        t,
                        {
                          async: '',
                          title: '搜索栏高度',
                          min: 36,
                          max: 60,
                          modelValue: r.data.height,
                          'onUpdate:modelValue': i[1] || (i[1] = (e) => (r.data.height = e)),
                        },
                        null,
                        8,
                        ['modelValue'],
                      ),
                      c(
                        t,
                        {
                          async: '',
                          title: '搜索栏圆角',
                          min: 0,
                          max: 50,
                          modelValue: r.data.radius,
                          'onUpdate:modelValue': i[2] || (i[2] = (e) => (r.data.radius = e)),
                        },
                        null,
                        8,
                        ['modelValue'],
                      ),
                      c(
                        t,
                        {
                          async: '',
                          title: '搜索栏透明',
                          min: 0.1,
                          step: 0.01,
                          max: 1,
                          modelValue: r.data.bgColor,
                          'onUpdate:modelValue': i[3] || (i[3] = (e) => (r.data.bgColor = e)),
                          unit: '',
                        },
                        null,
                        8,
                        ['modelValue'],
                      ),
                    ],
                    64,
                  ))
                : g('', !0),
            ]),
            r.data.show
              ? (n(),
                m(
                  j,
                  { key: 0 },
                  [
                    c(
                      e,
                      {
                        class: 'setting-panel lh24',
                        async: '',
                        title: '搜索历史',
                        modelValue: r.data.history,
                        'onUpdate:modelValue': i[4] || (i[4] = (e) => (r.data.history = e)),
                      },
                      null,
                      8,
                      ['modelValue'],
                    ),
                  ],
                  64,
                ))
              : g('', !0),
          ])
        )
      )
    },
  }
export { B as default }
