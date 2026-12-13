/** 离线视觉验收专用固定数据，只有 fixture 显式启用时才使用。 */
const cities = [
  { id: 1815286, name: '成都', admin1: '四川', country: '中国', latitude: 30.66667, longitude: 104.06667 },
  { id: 1816670, name: '北京', admin1: '北京', country: '中国', latitude: 39.9042, longitude: 116.4074 },
  { id: 1796236, name: '上海', admin1: '上海', country: '中国', latitude: 31.2304, longitude: 121.4737 },
  { id: 1809858, name: '广州', admin1: '广东', country: '中国', latitude: 23.1291, longitude: 113.2644 },
]
const start = Date.parse('2026-12-13T00:00:00+08:00')
const iso = (offset) => new Date(start + offset).toISOString()
const codes = [0, 1, 2, 3, 61, 80, 0]
const weather = {
  source: '离线验收数据', timezone: 'Asia/Shanghai', updatedAt: iso(8 * 3600000),
  current: { temperature: 22, feelsLike: 23, weatherCode: 1, isDay: true, humidity: 58, pressure: 1016, precipitationAmount: 0, windSpeed: 12, windDirection: 90, visibility: 12 },
  hourly: Array.from({ length: 48 }, (_, i) => ({
    time: iso(i * 3600000), temperature: 15 + Math.round(8 * Math.sin((i % 24) * Math.PI / 24)),
    weatherCode: codes[Math.floor(i / 8) % codes.length], isDay: i % 24 >= 6 && i % 24 < 18,
    precipitationProbability: (i * 7) % 80, precipitationAmount: i % 9 === 0 ? 0.4 : 0,
    windSpeed: 5 + i % 16, windDirection: (i * 45) % 360,
  })),
  forecast: Array.from({ length: 7 }, (_, i) => ({
    date: new Date(start + i * 86400000 + 8 * 3600000).toISOString().slice(0, 10),
    low: 13 + i % 4, high: 23 + i % 5, weatherCode: codes[i], windSpeed: 8 + i,
    sunrise: iso(i * 86400000 + 7 * 3600000), sunset: iso(i * 86400000 + 18 * 3600000),
  })),
}
const boardRows = [
  ['Jb0vmloB1G', '百度', '实时热点', '综合', 'Jb0vmloB1G'],
  ['KqndgxeLl9', '微博', '热搜榜', '综合', 'KqndgxeLl9'],
  ['zhihu', '知乎', '热榜', '综合', 'mproPpoq6O'],
  ['74KvxwokxM', '哔哩哔哩', '全站日榜', '综合', '74KvxwokxM'],
  ['toutiao', '今日头条', '头条热榜', '综合', 'toutiao'],
  ['Y2KeDGQdNP', '少数派', '热门文章', '科技', 'Y2KeDGQdNP'],
  ['DpQvNABoNE', '抖音', '热门视频榜', '娱乐', 'DpQvNABoNE'],
  ['Om4ejxvxEN', '百度贴吧', '热议榜', '社区', 'Om4ejxvxEN'],
]
const boards = boardRows.map(([id, name, type, category, icon]) => ({ id, name, type, category, icon: `/xtab/offline/hotsearch/${icon}.png`, status: 'available', message: '' }))
const titles = ['城市公园迎来冬日暖阳', '国产科技创新成果发布', '新一轮文化活动精彩开启', '绿色出行让城市更宜居', '周末博物馆推出特色展览', '年轻人分享生活新发现', '各地美食点亮烟火气', '年度科学影像作品揭晓']
const hotList = (id, size) => {
  const board = boards.find((item) => item.id === id) || boards[0]
  return { status: 'ok', message: '', updatedAt: iso(8 * 3600000), data: Array.from({ length: Math.min(50, Math.max(1, Number(size) || 50)) }, (_, i) => ({
    id: `${board.id}-${i + 1}`, index: i + 1, title: `【验收】${board.name} · ${titles[i % titles.length]} ${i + 1}`,
    link: `https://example.com/widget-sample/${encodeURIComponent(board.id)}/${i + 1}`, hotValue: `${(520 - i * 7).toFixed(1)}万热度`,
  })) }
}

/** 接收正式插件请求 URL，返回 GM_fetch 所需的响应 JSON；未知路径不拦截。 */
export function sampleWidgetResponse(url) {
  let parsed
  try { parsed = new URL(String(url), 'https://api.ycwlsoft.com') } catch { return undefined }
  const path = parsed.pathname.replace(/^\/xtab\/widgets/, '')
  let data
  if (path === '/weather') data = weather
  else if (path === '/weather/location') data = { city: cities[0] }
  else if (path === '/weather/cities') {
    const query = parsed.searchParams.get('q') || ''
    data = { cities: cities.filter((city) => !query || `${city.name}${city.admin1}`.includes(query)) }
  } else if (path === '/hot/categories' || path === '/api/top/category') data = { status: 'ok', data: boards }
  else if (path === '/hot/list' || path === '/api/top/list') data = hotList(parsed.searchParams.get('id'), parsed.searchParams.get('size'))
  else if (path === '/api/weather') data = weather
  else if (path === '/api/weather/location') data = { city: cities[0] }
  else if (path === '/api/weather/cities') {
    const query = parsed.searchParams.get('q') || ''
    data = { cities: cities.filter((city) => !query || `${city.name}${city.admin1}`.includes(query)) }
  } else return undefined
  return { code: 200, data }
}

/** 旧版 native 服务读取解包后的 data，未匹配时返回 undefined 交由原 fixture 处理。 */
export function referenceService(name, input = {}) {
  if (name !== 'native' || typeof input.path !== 'string') return undefined
  return sampleWidgetResponse(input.path)?.data
}
