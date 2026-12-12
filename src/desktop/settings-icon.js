/* eslint-disable @typescript-eslint/no-unused-expressions -- 保留原版编译 render 的条件赋值表达式。 */
// 从原版设置叶子迁移；渲染结构和字段联动保留，数据仅修改弹层草稿。
import { SettingsSwitch as a, SettingsSlider as e, SettingsColor as o, SettingsRadio as i } from './settings-controls'
import {
  computed as n,
  openBlock as r,
  createElementBlock as d,
  createElementVNode as p,
  Fragment as m,
  renderList as u,
  createVNode as c,
  withCtx as j,
  normalizeStyle as f,
  mergeProps as x,
  createTextVNode as y,
  createBlock as v,
  createCommentVNode as g,
} from 'vue'
const h = { class: 'setting-panel xtab-icon-style-panel' },
  V = { class: 'text-center flex flex-wrap justify-around mb-12' },
  b = { class: 'd-flex-center w-full h-full' },
  C = { class: 'mt20 setting-li-sub flex justify-between' },
  w = { class: 'setting-panel' },
  F = { class: 'setting-panel' },
  _ = { class: 'setting-panel' },
  L = { name: 'setting-icon' },
  k = Object.assign(L, {
    props: { data: {} },
    setup(L) {
      const U = L
      void 0 === U.data.xysync && (U.data.xysync = !0)
      const B = [
          { title: '默认', value: 'default', val: '6px' },
          { title: '圆形', value: 'round', val: '50%' },
        ],
        S = n(() => {
          let t = { min: 40, max: 100 }
          return ('px' == U.data.unit && ((t.min = 900), (t.max = 2e3)), t)
        })
      function D(t) {
        'default' == t
          ? (U.data.iconRadius = Math.round(U.data.iconSize / 3.75))
          : 'round' == t && (U.data.iconRadius = Math.round(U.data.iconSize / 2))
      }
      const M = (t) => {
          U.data.width = '%' == t ? 72 : 1350
        },
        I = (t) => {
          U.data.xysync && (U.data.iconY = t)
        }
      function Z() {
        U.data.iconY = U.data.iconX
      }
      return (t, s) => (
        r(),
        d('span', null, [
          s[19] || (s[19] = p('h2', { class: 'setting-li-sub' }, '图标最大宽度', -1)),
          p('div', _, [
            c(
              a,
              {
                title: '单位',
                async: '',
                onChange: M,
                'active-text': '%',
                'inactive-text': 'px',
                'active-value': '%',
                'inactive-value': 'px',
                modelValue: L.data.unit,
                'onUpdate:modelValue': s[12] || (s[12] = (t) => (L.data.unit = t)),
              },
              null,
              8,
              ['modelValue'],
            ),
            c(
              e,
              x({ async: '', unit: L.data.unit, class: 'd-cell' }, S.value, {
                modelValue: L.data.width,
                'onUpdate:modelValue': s[13] || (s[13] = (t) => (L.data.width = t)),
              }),
              null,
              16,
              ['unit', 'modelValue'],
            ),
          ]),
          p('div', h, [
            p('ul', V, [
              (r(),
              d(
                m,
                null,
                u(B, (t) =>
                  c(
                    i,
                    x(
                      { modelValue: L.data.iconLayout, 'onUpdate:modelValue': s[0] || (s[0] = (t) => (L.data.iconLayout = t)) },
                      { ref_for: !0 },
                      t,
                      {
                        key: t.value,
                        style: {
                          '--height': '60px',
                          '--width': '60px',
                          '--border-width': '1px',
                          '--border-color': 'rgba(var(--alpha-color), 0.1)',
                        },
                        onChange: D,
                      },
                    ),
                    {
                      default: j(() => [
                        p('p', b, [
                          p(
                            'span',
                            {
                              class: 'w-[30px] h-[30px] overflow-hidden',
                              style: f([`border-radius:${t.val}`, { background: 'linear-gradient(135deg, #4d4d4d, #0a0a0a)' }]),
                            },
                            s[14] ||
                              (s[14] = [
                                p(
                                  'svg',
                                  {
                                    class: 'w-[34px] h-[50px]',
                                    xmlns: 'http://www.w3.org/2000/svg',
                                    'xmlns:xlink': 'http://www.w3.org/1999/xlink',
                                    width: '125',
                                    height: '175',
                                    viewBox: '0 0 125 175',
                                    fill: 'none',
                                  },
                                  [
                                    p('defs', null, [
                                      p('path', {
                                        id: 'path_0',
                                        transform: 'translate(0 0) rotate(0 50 50)',
                                        d: 'M0,16L0,84C0,92.84 7.16,100 16,100L84,100C92.84,100 100,92.84 100,84L100,16C100,7.16 92.84,0 84,0L16,0C7.16,0 0,7.16 0,16Z',
                                      }),
                                      p(
                                        'linearGradient',
                                        {
                                          id: 'linear_0',
                                          x1: '5100%',
                                          y1: '1870.27%',
                                          x2: '5099%',
                                          y2: '3318.5499999999997%',
                                          gradientUnits: 'objectBoundingBox',
                                        },
                                        [
                                          p('stop', { offset: '0', 'stop-color': '#FFFFFF', 'stop-opacity': '1' }),
                                          p('stop', { offset: '1', 'stop-color': '#FFFFFF', 'stop-opacity': '1' }),
                                        ],
                                      ),
                                      p(
                                        'linearGradient',
                                        {
                                          id: 'linear_1',
                                          x1: '26.916000000000007%',
                                          y1: '0%',
                                          x2: '25.916000000000004%',
                                          y2: '52.932%',
                                          gradientUnits: 'objectBoundingBox',
                                        },
                                        [
                                          p('stop', { offset: '0.25', 'stop-color': '#FFFFFF', 'stop-opacity': '1' }),
                                          p('stop', { offset: '1', 'stop-color': '#D6D6D6', 'stop-opacity': '1' }),
                                        ],
                                      ),
                                      p(
                                        'linearGradient',
                                        {
                                          id: 'linear_2',
                                          x1: '50%',
                                          y1: '0%',
                                          x2: '49%',
                                          y2: '188.59%',
                                          gradientUnits: 'objectBoundingBox',
                                        },
                                        [
                                          p('stop', { offset: '0', 'stop-color': '#FFFFFF', 'stop-opacity': '1' }),
                                          p('stop', { offset: '1', 'stop-color': '#99C9FF', 'stop-opacity': '1' }),
                                        ],
                                      ),
                                    ]),
                                    p(
                                      'g',
                                      {
                                        opacity: '1',
                                        transform: 'translate(-0.00005290892613629694 0)  rotate(0 62.49966024352561 87.36628403240377)',
                                      },
                                      [
                                        p('g', { opacity: '1', transform: 'translate(0 0)  rotate(0 50 50)' }, [
                                          p('g', { opacity: '1', transform: 'translate(0 0)  rotate(0 50 50)' }, [
                                            p('mask', { id: 'mask-0', fill: 'white' }, [p('use', { 'xlink:href': '#path_0' })]),
                                            p('g', { mask: 'url(#mask-0)' }),
                                            p('g', { mask: 'url(#mask-0)' }, [
                                              p(
                                                'g',
                                                {
                                                  opacity: '1',
                                                  transform:
                                                    'translate(36.55769068782956 19.381602222701076)  rotate(0 14.44064319053026 7.269444295501112)',
                                                },
                                                [
                                                  p('path', {
                                                    id: '路径 3',
                                                    'fill-rule': 'evenodd',
                                                    fill: 'url(#linear_0)',
                                                    transform: 'translate(0 0)  rotate(0 14.440643190530258 7.269444295501112)',
                                                    opacity: '1',
                                                    d: 'M14.44,4.81L8.3,2.77L1.36,0.07C0.58,-0.23 -0.2,0.5 0.04,1.29L3.7,13.24C3.8,13.59 4.09,13.85 4.45,13.91C5.74,14.11 9.11,14.54 14.44,14.54C19.77,14.54 23.14,14.11 24.42,13.91C24.78,13.85 25.07,13.59 25.18,13.24L28.83,1.29C29.08,0.5 28.29,-0.23 27.52,0.07L20.57,2.77L14.44,4.81Z ',
                                                  }),
                                                ],
                                              ),
                                            ]),
                                          ]),
                                        ]),
                                        p('path', {
                                          id: '路径 2',
                                          'fill-rule': 'evenodd',
                                          fill: 'url(#linear_1)',
                                          transform:
                                            'translate(23.000436287867615 42.73071070704248)  rotate(0 50.99944209959174 66.00092867888253)',
                                          opacity: '1',
                                          d: 'M7.96,27.6C5.94,42.41 -4.14,72.72 1.91,89.56C7.96,106.39 26.79,132.66 76.54,131.99C116.34,131.45 100.74,120.54 87.97,115.15C83.04,112.46 71.7,97.37 65.78,58.58C59.86,19.79 56.37,13.46 49.65,6.72C42.92,-0.01 27.19,-5.54 1.91,10.09C4.6,10.99 9.57,15.74 7.96,27.6Z ',
                                        }),
                                        p('path', {
                                          id: '路径 5',
                                          'fill-rule': 'evenodd',
                                          style: { fill: '#3d3d3d' },
                                          transform: 'translate(43 54)  rotate(0 3.5 3.5)',
                                          opacity: '1',
                                          d: 'M7,3.5C7,1.57 5.43,0 3.5,0C1.57,0 0,1.57 0,3.5C0,5.43 1.57,7 3.5,7C5.43,7 7,5.43 7,3.5Z ',
                                        }),
                                        p('path', {
                                          id: '路径 4',
                                          'fill-rule': 'evenodd',
                                          fill: 'url(#linear_2)',
                                          transform: 'translate(45.13999999999987 14.021242251977913)  rotate(0 5.875 5.079378874011043)',
                                          opacity: '1',
                                          d: 'M6.7,0.45C6.3,-0.15 5.42,-0.15 5.02,0.46L0,8.22L5.86,10.16L11.75,8.21L6.7,0.45Z ',
                                        }),
                                      ],
                                    ),
                                  ],
                                  -1,
                                ),
                              ]),
                            4,
                          ),
                        ]),
                      ]),
                      _: 2,
                    },
                    1040,
                    ['modelValue'],
                  ),
                ),
                64,
              )),
            ]),
            p('span', null, [
              s[15] || (s[15] = p('div', { class: 'w-full bb mb10' }, null, -1)),
              c(
                e,
                {
                  step: 2,
                  onChange: s[1] || (s[1] = (t) => (L.data.iconLayout = 'custom')),
                  async: '',
                  title: '图标大小',
                  min: 50,
                  max: 100,
                  modelValue: L.data.iconSize,
                  'onUpdate:modelValue': s[2] || (s[2] = (t) => (L.data.iconSize = t)),
                },
                null,
                8,
                ['modelValue'],
              ),
              c(
                e,
                {
                  async: '',
                  onChange: s[3] || (s[3] = (t) => (L.data.iconLayout = 'custom')),
                  title: '图标圆角',
                  max: Math.round(L.data.iconSize / 2),
                  modelValue: L.data.iconRadius,
                  'onUpdate:modelValue': s[4] || (s[4] = (t) => (L.data.iconRadius = t)),
                },
                null,
                8,
                ['max', 'modelValue'],
              ),
              c(
                e,
                {
                  async: '',
                  title: '不透明度',
                  min: 0.2,
                  max: 1,
                  step: 0.01,
                  value: 100 * L.data.opactiy,
                  modelValue: L.data.opactiy,
                  'onUpdate:modelValue': s[5] || (s[5] = (t) => (L.data.opactiy = t)),
                  unit: '%',
                },
                null,
                8,
                ['value', 'modelValue'],
              ),
            ]),
          ]),
          p('h2', C, [
            s[16] || (s[16] = y(' 间距 ')),
            c(
              a,
              {
                async: '',
                title: '同步',
                onChange: Z,
                modelValue: L.data.xysync,
                'onUpdate:modelValue': s[6] || (s[6] = (t) => (L.data.xysync = t)),
              },
              null,
              8,
              ['modelValue'],
            ),
          ]),
          p('div', w, [
            c(
              e,
              {
                onInput: I,
                async: '',
                title: L.data.xysync ? '图标间距' : 'X间距',
                modelValue: L.data.iconX,
                'onUpdate:modelValue': s[7] || (s[7] = (t) => (L.data.iconX = t)),
              },
              null,
              8,
              ['title', 'modelValue'],
            ),
            L.data.xysync
              ? g('', !0)
              : (r(),
                v(
                  e,
                  {
                    key: 0,
                    async: '',
                    title: 'Y间距',
                    modelValue: L.data.iconY,
                    'onUpdate:modelValue': s[8] || (s[8] = (t) => (L.data.iconY = t)),
                  },
                  null,
                  8,
                  ['modelValue'],
                )),
          ]),
          s[18] || (s[18] = p('h2', { class: 'mt20 setting-li-sub' }, '名称', -1)),
          p('div', F, [
            c(
              a,
              {
                async: '',
                title: '图标名称',
                'active-value': 1,
                'inactive-value': 0,
                modelValue: L.data.name,
                'onUpdate:modelValue': s[9] || (s[9] = (t) => (L.data.name = t)),
              },
              null,
              8,
              ['modelValue'],
            ),
            c(
              e,
              {
                disabled: !L.data.name,
                async: '',
                title: '文字大小',
                min: 12,
                max: 20,
                modelValue: L.data.nameSize,
                'onUpdate:modelValue': s[10] || (s[10] = (t) => (L.data.nameSize = t)),
              },
              null,
              8,
              ['disabled', 'modelValue'],
            ),
            p('span', null, [
              s[17] || (s[17] = p('h2', null, '名称颜色', -1)),
              c(
                o,
                {
                  async: '',
                  modelValue: L.data.nameColor,
                  'onUpdate:modelValue': s[11] || (s[11] = (t) => (L.data.nameColor = t)),
                  colors: ['#fff', '#2ecc71', '#33c5c5', '#9b59b6', '#f1c40f', '#e67e22', '#e74c3c'],
                },
                null,
                8,
                ['modelValue'],
              ),
            ]),
          ]),
          g('', !0),
        ])
      )
    },
  })
export { k as default }
