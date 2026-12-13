// 从原版设置叶子迁移；渲染结构和字段联动保留，数据仅修改弹层草稿。
import { SettingsSwitch as t, SettingsSlider as e, SettingsRadio as o, withOptions as s } from './settings-controls'
import {
  openBlock as i,
  createElementBlock as a,
  createElementVNode as r,
  Fragment as l,
  renderList as m,
  createVNode as p,
  withCtx as d,
  normalizeClass as n,
  mergeProps as j,
} from 'vue'
const u = { class: 'setting-panel' },
  c = { class: 'd-flex-around sidebar-main mt10 mb-12 text-center' },
  x = s(
    {
      __name: 'sidebar',
      props: { data: {} },
      setup(s) {
        const x = s
        return (
          null == x.data.mouseGroup && (x.data.mouseGroup = !0),
          (x, v) => (
            i(),
            a('div', u, [
              r('ul', c, [
                (i(),
                a(
                  l,
                  null,
                  m(
                    [
                      { title: '左侧', value: 'left' },
                      { title: '右侧', value: 'right' },
                    ],
                    (t) =>
                      p(
                        o,
                        j(
                          {
                            action: '侧边栏位置',
                            modelValue: s.data.placement,
                            'onUpdate:modelValue': v[0] || (v[0] = (t) => (s.data.placement = t)),
                          },
                          { ref_for: !0 },
                          t,
                          { key: t.value, style: { '--height': '70px', width: '46%' } },
                        ),
                        {
                          default: d(() => [
                            r(
                              'div',
                              { class: n(['sidebar-item w-full h-full', t.value]) },
                              v[6] || (v[6] = [r('span', null, null, -1)]),
                              2,
                            ),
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
              v[7] || (v[7] = r('p', { class: 'bb w-full mt10 mb10' }, null, -1)),
              p(
                t,
                {
                  async: '',
                  title: '自动隐藏',
                  modelValue: s.data.autoHide,
                  'onUpdate:modelValue': v[1] || (v[1] = (t) => (s.data.autoHide = t)),
                },
                null,
                8,
                ['modelValue'],
              ),
              p(
                t,
                {
                  async: '',
                  title: '记住上次分组',
                  modelValue: s.data.lastGroup,
                  'onUpdate:modelValue': v[2] || (v[2] = (t) => (s.data.lastGroup = t)),
                },
                null,
                8,
                ['modelValue'],
              ),
              p(
                t,
                {
                  async: '',
                  title: '鼠标滚轮滚动分组',
                  modelValue: s.data.mouseGroup,
                  'onUpdate:modelValue': v[3] || (v[3] = (t) => (s.data.mouseGroup = t)),
                },
                null,
                8,
                ['modelValue'],
              ),
              p(
                e,
                {
                  async: '',
                  title: '透明度',
                  min: 0.1,
                  max: 1,
                  step: 0.01,
                  unit: '',
                  modelValue: s.data.opacity,
                  'onUpdate:modelValue': v[4] || (v[4] = (t) => (s.data.opacity = t)),
                },
                null,
                8,
                ['modelValue'],
              ),
              p(
                e,
                {
                  async: '',
                  title: '宽度',
                  min: 42,
                  max: 120,
                  modelValue: s.data.width,
                  'onUpdate:modelValue': v[5] || (v[5] = (t) => (s.data.width = t)),
                },
                null,
                8,
                ['modelValue'],
              ),
            ])
          )
        )
      },
    },
    [['__scopeId', 'data-xtab-sidebar-settings']],
  )
export { x as default }
