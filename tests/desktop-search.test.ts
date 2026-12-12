import { expect, it } from 'vitest'
import { createPinyinQuery, flattenSearchEntries } from '../src/desktop/search-pinyin'
import { classifySearch } from '../src/desktop/search-query'

it('原版拼音索引支持全拼、首字母、网址并展开文件夹', () => {
  const entries = flattenSearchEntries([
    {
      children: [
        { id: 'a', type: 'text', name: '淘宝', url: 'https://taobao.com' },
        { type: 'folder', children: [{ id: 'b', type: 'icon', name: '百度', url: 'https://baidu.com' }] },
      ],
    },
  ])
  const query = createPinyinQuery(entries)
  expect(query('taobao')[0].id).toBe('a')
  expect(query('bd')[0].id).toBe('b')
  expect(query('taobao.com')[0].id).toBe('a')
})
it('搜索类型区分地址、数学表达式与普通文本，不执行输入代码', () => {
  expect(classifySearch('example.com/path')).toBe('link')
  expect(classifySearch('0.1+0.2')).toBe('0.1+0.2 = 0.3')
  expect(classifySearch('hello + world')).toBe('text')
  expect(classifySearch('alert(1)')).toBe('text')
  expect(classifySearch('(1+2')).toBe('text')
})
