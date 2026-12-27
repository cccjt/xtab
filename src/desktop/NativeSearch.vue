<script setup>
import { ref, computed, watch, nextTick, onBeforeUnmount, onMounted, inject } from 'vue'
import { websiteUrl } from '../../native/script-model.js'
import { aggregateSearchUrl } from '../../native/aggregate-search.js'
import {
  normalizeBlockRules,
  normalizeSearchEnhance,
  SEARCH_ENHANCE_COLUMN_OPTIONS,
  SEARCH_ENHANCE_COLUMNS,
  SEARCH_ENHANCE_FLAGS,
  SEARCH_ENHANCE_LIMITS,
  SEARCH_ENHANCE_WIDTH_LIMITS,
} from '../search-enhance/settings'
import NativeWidgetDialog from './NativeWidgetDialog.vue'
import { XSelect } from '../ui'
const props = defineProps({
  data: { type: Object, default: () => ({}) },
  values: { type: Object, default: () => ({}) },
  settingsOpen: Boolean,
})
const emit = defineEmits(['save', 'close'])
const defaults = [
  { key: 'baidu', title: '百度', href: 'https://www.baidu.com/s?wd=' },
  { key: 'bing', title: '必应', href: 'https://www.bing.com/search?q=' },
  { key: 'google', title: '谷歌', href: 'https://www.google.com/search?q=' },
]
const MAX_ENGINES = 8
const MAX_SELECTED_ENGINES = 4
const MAX_HISTORY = 10
// 搜索设置弹窗顶部标签与结果增强限制；增强配置随 engines 设置一起保存。
const SETTINGS_TABS = [
  { key: 'engines', label: '搜索引擎' },
  { key: 'appearance', label: '外观' },
  { key: 'enhance', label: '结果增强' },
  { key: 'history', label: '历史与打开' },
]
const ENHANCE_COLUMNS = SEARCH_ENHANCE_COLUMN_OPTIONS
const MAX_ENHANCE_RULES = SEARCH_ENHANCE_LIMITS.rules
const MAX_ENHANCE_CSS = SEARCH_ENHANCE_LIMITS.cssLength
// 搜索栏外观默认值与原内置搜索栏一致：宽度占满卡片、高 46px、圆角 23px、背景透明度 0.5。
const DEFAULT_APPEARANCE = { width: 100, height: 46, radius: 23, alpha: 0.5 }
// 外观取值范围沿用旧版「桌面外观 → 搜索栏」的滑块区间；宽度是相对卡片宽度的百分比。
const APPEARANCE_LIMITS = { width: [30, 100], height: [36, 60], radius: [0, 50], alpha: [0.1, 1] }
const THEMES = {
  light: {
    '--alpha-color': '0, 0, 0',
    '--alpha-bg': '255, 255, 255',
    '--d-main': '#222',
    '--d-card-border-color': '#f2f2f2',
    '--d-bg-panel': '#ffffff',
    '--d-bg-inset': '#f2f2f7',
    '--d-bg-page': '#f2f2f7',
    '--bg-info': '#f5f5f5',
    '--primary-color': '#1890ff',
  },
  dark: {
    '--alpha-color': '255, 255, 255',
    '--alpha-bg': '0, 0, 0',
    '--d-main': '#dfdddd',
    '--d-card-border-color': 'rgba(84, 84, 88, .25)',
    '--d-bg-panel': '#1c1c1e',
    '--d-bg-inset': '#2c2c2e',
    '--d-bg-page': '#111',
    '--bg-info': '#16161a',
    '--primary-color': '#1890ff',
  },
}
// 品牌图标继续使用随扩展内置的离线资源，首帧无需请求网络。
const ICON_BAIDU =
  'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHhtbG5zOnhsaW5rPSJodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rIiB3aWR0aD0iMzIiIGhlaWdodD0iMzIiIHZpZXdCb3g9IjAgMCAzMiAzMiIgZmlsbD0ibm9uZSI+PHBhdGggZmlsbD0iI0ZGRkZGRiIgZD0iTTExIDE4TDIwIDE4QzIyLjIwOTEgMTggMjQgMTkuNzkwOSAyNCAyMkwyNCAzMEwxMSAzMEM4Ljc5MDg2IDMwIDcgMjguMjA5MSA3IDI2TDcgMjJDNyAxOS43OTA5IDguNzkwODYgMTggMTEgMThaIj48L3BhdGg+PHBhdGggZD0iTTUuNzcxMyAxNi44MzYyQzkuMjQ1NTggMTYuMDkwMiA4Ljc3MjI0IDExLjkzODIgOC42NjgyNCAxMS4wMzA3QzguNDk4MDggOS42MzE3MiA2Ljg1MjU1IDcuMTg2MzQgNC42MTgwNSA3LjM3OTc1QzEuODA2MTggNy42MzIwNiAxLjM5NTM3IDExLjY5MzkgMS4zOTUzNyAxMS42OTM5QzEuMDE1MDYgMTMuNTcxNCAyLjMwNTc1IDE3LjU4MyA1Ljc3MTMgMTYuODM2MlpNOS40NjA4IDI0LjA1ODFDOS4zNTkwMiAyNC4zNDk3IDkuMTMyMTQgMjUuMDk2NSA5LjMyODQ5IDI1Ljc0NjZDOS43MTYwNSAyNy4yMDUyIDEwLjk4MiAyNy4yNzA2IDEwLjk4MiAyNy4yNzA2TDEyLjgwMTMgMjcuMjcwNkwxMi44MDEzIDIyLjgyMzRMMTAuODUzMyAyMi44MjM0QzkuOTc3OCAyMy4wODQ1IDkuNTU1MzMgMjMuNzY1OCA5LjQ2MDggMjQuMDU4MVpNMTIuMjE5NiA5Ljg3MzgxQzE0LjEzODUgOS44NzM4MSAxNS42ODk1IDcuNjY1NDcgMTUuNjg5NSA0LjkzNTA2QzE1LjY4OTUgMi4yMDc1OSAxNC4xMzg1IDAgMTIuMjE5NiAwQzEwLjMwMzYgMCA4Ljc0ODk2IDIuMjA3NTkgOC43NDg5NiA0LjkzNTA5QzguNzQ4OTYgNy42NjU1IDEwLjMwNDMgOS44NzM4NCAxMi4yMTk2IDkuODczODRMMTIuMjE5NiA5Ljg3MzgxWk0yMC40ODQzIDEwLjIwMDNDMjMuMDQ4OSAxMC41MzMzIDI0LjY5OCA3Ljc5NjM3IDI1LjAyNiA1LjcyMTg0QzI1LjM2MDUgMy42NTAyMiAyMy43MDU1IDEuMjQ0MDkgMjEuODg5OCAwLjgzMDM3NUMyMC4wNzA1IDAuNDEzIDE3Ljc5ODkgMy4zMjczNyAxNy41OTE3IDUuMjI3MzhDMTcuMzQ0NSA3LjU0OTg3IDE3LjkyNCA5Ljg3MDkxIDIwLjQ4NDMgMTAuMjAwM1pNMjYuNzY4MiAyMi4zOTQ0QzI2Ljc2ODIgMjIuMzk0NCAyMi44MDAyIDE5LjMyNDQgMjAuNDgzNSAxNi4wMDY1QzE3LjM0MzcgMTEuMTE0NCAxMi44ODM1IDEzLjEwNTMgMTEuMzkxNCAxNS41OTM1QzkuOTA1ODMgMTguMDgxMSA3LjU5MDYxIDE5LjY1NDYgNy4yNjE5MyAyMC4wNzEzQzYuOTI4MTggMjAuNDgxNCAyLjQ2ODY1IDIyLjg4ODkgMy40NTkgMjcuMjg1OUM0LjQ0ODY1IDMxLjY4IDcuOTI1ODMgMzEuNTk2NiA3LjkyNTgzIDMxLjU5NjZDNy45MjU4MyAzMS41OTY2IDEwLjQ4ODMgMzEuODQ4NyAxMy40NjA4IDMxLjE4MzRDMTYuNDM0OCAzMC41MjM5IDE4Ljk5NTEgMzEuMzQ3OCAxOC45OTUxIDMxLjM0NzhDMTguOTk1MSAzMS4zNDc4IDI1Ljk0MTUgMzMuNjczOCAyNy44NDIyIDI5LjE5NjJDMjkuNzQwOCAyNC43MTcgMjYuNzY4MiAyMi4zOTQ1IDI2Ljc2ODIgMjIuMzk0NUwyNi43NjgyIDIyLjM5NDRaTTE0Ljg4MzEgMjkuMDU4OEwxMC4zNjY4IDI5LjA1ODhDOC40MTY2NSAyOC42Njk3IDcuNjQwMDUgMjcuMzM5MSA3LjU0MTkgMjcuMTEyMkM3LjQ0NTkgMjYuODgxNyA2Ljg5MTgzIDI1LjgxMjEgNy4xODQ4NiAyMy45OTJDOC4wMjc2MSAyMS4yNjUyIDEwLjQzMDggMjEuMDY5NyAxMC40MzA4IDIxLjA2OTdMMTIuODM0NyAyMS4wNjk3TDEyLjgzNDcgMTguMTE0NkwxNC44ODI0IDE4LjE0NThMMTQuODgyNCAyOS4wNTg4TDE0Ljg4MzEgMjkuMDU4OFpNMjMuMjkzOSAyOS4wMjc1TDE4LjA5NzEgMjkuMDI3NUMxNi4wODI5IDI4LjUwODMgMTUuOTg5MSAyNy4wNzczIDE1Ljk4OTEgMjcuMDc3M0wxNS45ODkxIDIxLjMzMDdMMTguMDk3MSAyMS4yOTY1TDE4LjA5NzEgMjYuNDYxNEMxOC4yMjU4IDI3LjAxMjYgMTguOTEgMjcuMTEyMiAxOC45MSAyNy4xMTIyTDIxLjA1MTQgMjcuMTEyMkwyMS4wNTE0IDIxLjMzMDdMMjMuMjkzOSAyMS4zMzA3TDIzLjI5MzkgMjkuMDI3NEwyMy4yOTM5IDI5LjAyNzVaTTMwLjY1MDQgMTMuNjg0MUMzMC42NTA0IDEyLjY5MTYgMjkuODI1OCA5LjcwMyAyNi43NjgyIDkuNzAzQzIzLjcwNTUgOS43MDMgMjMuMjk2MSAxMi41MjM2IDIzLjI5NjEgMTQuNTE3NEMyMy4yOTYxIDE2LjQyMDMgMjMuNDU2OCAxOS4wNzY2IDI3LjI2MTIgMTguOTkyMkMzMS4wNjcxIDE4LjkwNzggMzAuNjUwNCAxNC42ODE3IDMwLjY1MDQgMTMuNjg0MUwzMC42NTA0IDEzLjY4NDFaIiBmaWxsPSIjMzA2Q0ZGIiA+PC9wYXRoPjwvc3ZnPg=='
const ICON_BING =
  'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTAwIiBoZWlnaHQ9IjEwMCIgdmlld0JveD0iMCAwIDEwMCAxMDAiIGZpbGw9Im5vbmUiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyI+PHBhdGggZD0iTTIzLjI3MzkgODMuOTAyNkMyNC44Njk2IDg0LjkwNDkgMjcuODYxNCA4Ny42MTExIDM0LjM0MzcgODQuNjA0MkMzNy44MzQyIDgyLjY5OTkgNDAuMTI4IDgxLjI5NjcgNDEuMzI0NyA4MC4zOTQ3TDQwLjgyNiA4MC42OTUzTDQwLjkyNTggNTQuMzM1NEw0MC43MjYzIDE3Ljk1MjdDNDAuNzI2MyAxNy45NTI3IDQwLjAyODIgMTIuNzQwOSAzNi4xMzg4IDEwLjIzNTJDMzEuODUwNSA2LjgyNzQyIDI0Ljg2OTYgMi4wMTY0OCAyMy45NzIgMS43MTU4QzIzLjE3NDIgMS4wMTQyIDIwLjE4MjQgLTAuMDg4MzA1NyAxOC4yODc1IDMuNjIwMTNMMTguMzg3MyA3Ni42ODYyQzE4LjM4NzMgNzYuNjg2MiAxOC40ODcgNzcuNDg4MSAxOC42ODY0IDc4Ljc5MUMxOS44ODMyIDgwLjY5NTMgMjEuNDc4OCA4Mi45MDA0IDIzLjI3MzkgODMuOTAyNloiIGZpbGw9InVybCgjcGFpbnQwX2xpbmVhcl8xMDJfMikiLz48cGF0aCBkPSJNNzAuMjQ1OCA2Mi43NTQ2TDQxLjMyNDcgODAuMjk0NEM0MC4wMjgyIDgxLjE5NjUgMzcuODM0MiA4Mi41OTk3IDM0LjI0NCA4NC41MDRDMjcuODYxNCA4Ny41MTA5IDI0Ljg2OTYgODQuODA0NyAyMy4xNzQyIDgzLjgwMjRDMjEuMzc5MSA4Mi44MDAxIDE5Ljc4MzUgODAuNTk1MSAxOC41ODY3IDc4LjU5MDZDMTkuMTg1MSA4MS4zOTcgMjAuNTgxMyA4Ni40MDgzIDI0LjE3MTUgODkuOTE2M0MyOC43NTkgOTQuNjI3IDM0LjM0MzcgMTAwLjc0MSA0OS40MDI3IDk4LjUzNTlDNTIuNzkzNCA5Ny41MzM2IDU2LjQ4MzMgOTUuNTI5MSA2My4wNjU0IDkxLjExOTFDNjguMDUxOCA4Ny44MTE1IDczLjEzNzkgODYuMTA3NyA3Ny4zMjY1IDgwLjI5NDRDODIuMDEzNyA2Ny4zNjUxIDcyLjczOSA2My41NTY0IDcwLjI0NTggNjIuNzU0NloiIGZpbGw9InVybCgjcGFpbnQxX2xpbmVhcl8xMDJfMikiLz48cGF0aCBkPSJNODAuODE2OSA1NC4wMzQ3Qzc3LjYyNTYgNDcuOTIwOCA3Ny4xMjcgNDUuMzE0OSA2Ny4xNTQyIDM5LjUwMTdDNTYuOTgxOSAzNC4yODk4IDU1LjQ4NiAzMy40ODggNTUuNDg2IDMzLjQ4OEM1NS40ODYgMzMuNDg4IDUyLjk5MjggMzEuMzgzMiA1MC41OTkzIDMxLjU4MzdDNDguMzA1NiAzMi41ODYgNDYuODA5NyAzMy45ODkxIDQ4LjUwNTEgMzguMzk5MkM1MC43OTg4IDQ0LjcxMzUgNTMuNDkxNSA1MS42MjkzIDUzLjQ5MTUgNTEuNjI5M0M1My40OTE1IDUxLjYyOTMgNTQuNDg4NyA1Ni43NDA5IDU4LjU3NzYgNTguNDQ0N0M2NS42NTgzIDYwLjc1IDcwLjI0NTcgNjIuNjU0MyA3MC4yNDU3IDYyLjY1NDNMNzAuMTQ2IDYyLjc1NDVDNzIuNjM5MiA2My41NTY0IDgxLjkxMzkgNjcuMjY0OCA3Ny4zMjY0IDgwLjM5NDZDNzguODIyMyA3OC4zOTAxIDgwLjExODggNzUuNzg0MiA4MS4zMTU1IDcyLjU3NjlDODIuODExNSA2Ni45NjQxIDgzLjUwOTYgNjQuMTU3NyA4MC44MTY5IDU0LjAzNDdaIiBmaWxsPSJ1cmwoI3BhaW50Ml9saW5lYXJfMTAyXzIpIi8+PGRlZnM+PGxpbmVhckdyYWRpZW50IGlkPSJwYWludDBfbGluZWFyXzEwMl8yIiB4MT0iMTAuMTIwOSIgeTE9IjYuMjY1NjQiIHgyPSI0NS4xMzMyIiB5Mj0iNzkuMzgzNSIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPjxzdG9wIHN0b3AtY29sb3I9IiMzQkJERjUiLz48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiMxQjQ1RDkiLz48L2xpbmVhckdyYWRpZW50PjxsaW5lYXJHcmFkaWVudCBpZD0icGFpbnQxX2xpbmVhcl8xMDJfMiIgeDE9IjE4LjcyNjYiIHkxPSI4MC45NDQ1IiB4Mj0iNzguNzAxIiB5Mj0iODAuOTQ0NSIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPjxzdG9wIHN0b3AtY29sb3I9IiM1QUQ5RkUiLz48c3RvcCBvZmZzZXQ9IjAuNTEiIHN0b3AtY29sb3I9IiM0M0FBRTEiLz48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiMxNDRBRDUiLz48L2xpbmVhckdyYWRpZW50PjxsaW5lYXJHcmFkaWVudCBpZD0icGFpbnQyX2xpbmVhcl8xMDJfMiIgeDE9IjU1LjMwNDQiIHkxPSI0Ni40MjQ4IiB4Mj0iODIuOTMwOCIgeTI9IjY3LjYxNSIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPjxzdG9wIHN0b3AtY29sb3I9IiMzREMwRkUiLz48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiM2MURERDUiLz48L2xpbmVhckdyYWRpZW50PjwvZGVmcz48L3N2Zz4='
const ICON_360 =
  'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTYiIGhlaWdodD0iMTYiIHZpZXdCb3g9IjAgMCAxNiAxNiIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48cGF0aCBkPSJNMTQuNjM4NyAxMi41MTc2QzE1LjIyNDUgMTMuMTAzNCAxNS4yMjQ1IDE0LjA1MjkgMTQuNjM4NyAxNC42Mzg3QzE0LjA1MjkgMTUuMjI0NSAxMy4xMDM0IDE1LjIyNDUgMTIuNTE3NiAxNC42Mzg3TDEyLjA2NTQgMTQuMTg2NUMxMi45MDI4IDEzLjYyNCAxMy42MjQgMTIuOTAyOCAxNC4xODY1IDEyLjA2NTRMMTQuNjM4NyAxMi41MTc2WiIgZmlsbD0idXJsKCNwYWludDBfbGluZWFyXzU3OF8zMDMpIi8+PHBhdGggZmlsbC1ydWxlPSJldmVub2RkIiBjbGlwLXJ1bGU9ImV2ZW5vZGQiIGQ9Ik03Ljc1IDE0Ljc1QzExLjYxNiAxNC43NSAxNC43NSAxMS42MTYgMTQuNzUgNy43NUMxNC43NSAzLjg4NDAxIDExLjYxNiAwLjc1IDcuNzUgMC43NUMzLjg4NDAxIDAuNzUgMC43NSAzLjg4NDAxIDAuNzUgNy43NUMwLjc1IDExLjYxNiAzLjg4NDAxIDE0Ljc1IDcuNzUgMTQuNzVaTTcuNzUgMTEuMzI3OEM5LjcyNTk1IDExLjMyNzggMTEuMzI3OCA5LjcyNTk1IDExLjMyNzggNy43NUMxMS4zMjc4IDUuNzc0MDUgOS43MjU5NSA0LjE3MjIyIDcuNzUgNC4xNzIyMkM1Ljc3NDA1IDQuMTcyMjIgNC4xNzIyMiA1Ljc3NDA1IDQuMTcyMjIgNy43NUM0LjE3MjIyIDkuNzI1OTUgNS43NzQwNSAxMS4zMjc4IDcuNzUgMTEuMzI3OFoiIGZpbGw9InVybCgjcGFpbnQxX2xpbmVhcl81NzhfMzAzKSIvPjxtYXNrIGlkPSJtYXNrMF81NzhfMzAzIiBzdHlsZT0ibWFzay10eXBlOmFscGhhIiBtYXNrVW5pdHM9InVzZXJTcGFjZU9uVXNlIiB4PSIwIiB5PSIwIiB3aWR0aD0iMTUiIGhlaWdodD0iMTUiPjxwYXRoIGZpbGwtcnVsZT0iZXZlbm9kZCIgY2xpcC1ydWxlPSJldmVub2RkIiBkPSJNNy43NSAxNC43NUMxMS42MTYgMTQuNzUgMTQuNzUgMTEuNjE2IDE0Ljc1IDcuNzVDMTQuNzUgMy44ODQwMSAxMS42MTYgMC43NSA3Ljc1IDAuNzVDMy44ODQwMSAwLjc1IDAuNzUgMy44ODQwMSAwLjc1IDcuNzVDMC43NSAxMS42MTYgMy44ODQwMSAxNC43NSA3Ljc1IDE0Ljc1Wk03Ljc1IDExLjMyNzhDOS43MjU5NSAxMS4zMjc4IDExLjMyNzggOS43MjU5NSAxMS4zMjc4IDcuNzVDMTEuMzI3OCA1Ljc3NDA1IDkuNzI1OTUgNC4xNzIyMiA3Ljc1IDQuMTcyMjJDNS43NzQwNSA0LjE3MjIyIDQuMTcyMjIgNS43NzQwNSA0LjE3MjIyIDcuNzVDNC4xNzIyMiA5LjcyNTk1IDUuNzc0MDUgMTEuMzI3OCA3Ljc1IDExLjMyNzhaIiBmaWxsPSJ1cmwoI3BhaW50Ml9saW5lYXJfNTc4XzMwMykiLz48L21hc2s+PGcgbWFzaz0idXJsKCNtYXNrMF81NzhfMzAzKSI+PGcgZmlsdGVyPSJ1cmwoI2ZpbHRlcjBfZl81NzhfMzAzKSI+PGVsbGlwc2UgY3g9IjcuNzUwMTYiIGN5PSIwLjA4ODIwNjUiIHJ4PSI1Ljc1NzQzIiByeT0iNS40MDM0OSIgdHJhbnNmb3JtPSJyb3RhdGUoMzIuODI4MyA3Ljc1MDE2IDAuMDg4MjA2NSkiIGZpbGw9IiNEMTNCQ0IiLz48L2c+PGcgZmlsdGVyPSJ1cmwoI2ZpbHRlcjFfZl81NzhfMzAzKSI+PGVsbGlwc2UgY3g9IjE0Ljc1MDIiIGN5PSIxLjQ4ODIzIiByeD0iNS43NTc0MyIgcnk9IjUuNDAzNDkiIHRyYW5zZm9ybT0icm90YXRlKDMyLjgyODMgMTQuNzUwMiAxLjQ4ODIzKSIgZmlsbD0iIzhGOEY4RiIvPjwvZz48L2c+PHBhdGggZD0iTTAuNzUgNy43NUMwLjc1IDguNjA2MzYgMC45MDM3NzkgOS40MjY4MiAxLjE4NTIzIDEwLjE4NTJDMi4yNjgzOSAxMi4wOTQxIDQuMDQ3MDMgMTMuMzMwNiA2LjA5NzIyIDEzLjMzMDZDOC44NTUwMiAxMy4zMzA2IDEwLjc3NzMgMTEuMzUwMyAxMS4xOCA4Ljc3MTAxQzEwLjc0MDUgMTAuMjQ5NSA5LjM3MTE4IDExLjMyNzggNy43NSAxMS4zMjc4QzUuNzc0MDUgMTEuMzI3OCA0LjE3MjIyIDkuNzI1OTUgNC4xNzIyMiA3Ljc1QzQuMTcyMjIgNC42MTk0NCA2LjY4MjYgMi40NDE2NyA5LjQ3NTkxIDIuNDQxNjdDMTEuNDg4IDIuNDQxNjcgMTMuMzY2OSAzLjY5NTUyIDE0LjI5NjYgNS4yNjY0N0MxMy4yOTQ2IDIuNjI2NDMgMTAuNzQxNCAwLjc1IDcuNzUgMC43NUMzLjg4NDAxIDAuNzUgMC43NSAzLjg4NDAxIDAuNzUgNy43NVoiIGZpbGw9InVybCgjcGFpbnQzX2xpbmVhcl81NzhfMzAzKSIvPjxtYXNrIGlkPSJtYXNrMV81NzhfMzAzIiBzdHlsZT0ibWFzay10eXBlOmFscGhhIiBtYXNrVW5pdHM9InVzZXJTcGFjZU9uVXNlIiB4PSIwIiB5PSIwIiB3aWR0aD0iMTUiIGhlaWdodD0iMTQiPjxwYXRoIGQ9Ik0wLjc1IDcuNzVDMC43NSA4LjYwNjM2IDAuOTAzNzc5IDkuNDI2ODEgMS4xODUyMyAxMC4xODUyQzIuMjY4MzkgMTIuMDk0MSA0LjA0NzAzIDEzLjMzMDYgNi4wOTcyMiAxMy4zMzA2QzguODU1MDIgMTMuMzMwNiAxMC43NzczIDExLjM1MDMgMTEuMTggOC43NzEwMUMxMC43NDA1IDEwLjI0OTUgOS4zNzExOCAxMS4zMjc4IDcuNzUgMTEuMzI3OEM1Ljc3NDA1IDExLjMyNzggNC4xNzIyMiA5LjcyNTk1IDQuMTcyMjIgNy43NUM0LjE3MjIyIDQuNjE5NDQgNi42ODI2IDIuNDQxNjcgOS40NzU5MSAyLjQ0MTY3QzExLjQ4OCAyLjQ0MTY3IDEzLjM2NjkgMy42OTU1MiAxNC4yOTY2IDUuMjY2NDdDMTMuMjk0NiAyLjYyNjQzIDEwLjc0MTQgMC43NSA3Ljc1IDAuNzVDMy44ODQwMSAwLjc1IDAuNzUgMy44ODQwMSAwLjc1IDcuNzVaIiBmaWxsPSJ1cmwoI3BhaW50NF9saW5lYXJfNTc4XzMwMykiLz48L21hc2s+PGcgbWFzaz0idXJsKCNtYXNrMV81NzhfMzAzKSI+PGcgZmlsdGVyPSJ1cmwoI2ZpbHRlcjJfZl81NzhfMzAzKSI+PGVsbGlwc2UgY3g9IjguNTk2MzEiIGN5PSIxMy43MzQ1IiByeD0iNC43NjMxNiIgcnk9IjUuNDAzNDkiIHRyYW5zZm9ybT0icm90YXRlKDMyLjgyODMgOC41OTYzMSAxMy43MzQ1KSIgZmlsbD0iI0QxM0JDQiIvPjwvZz48L2c+PGRlZnM+PGZpbHRlciBpZD0iZmlsdGVyMF9mXzU3OF8zMDMiIHg9Ii0xNy45MDY1IiB5PSItMjUuNDIyMiIgd2lkdGg9IjUxLjMxMzIiIGhlaWdodD0iNTEuMDIwOCIgZmlsdGVyVW5pdHM9InVzZXJTcGFjZU9uVXNlIiBjb2xvci1pbnRlcnBvbGF0aW9uLWZpbHRlcnM9InNSR0IiPjxmZUZsb29kIGZsb29kLW9wYWNpdHk9IjAiIHJlc3VsdD0iQmFja2dyb3VuZEltYWdlRml4Ii8+PGZlQmxlbmQgbW9kZT0ibm9ybWFsIiBpbj0iU291cmNlR3JhcGhpYyIgaW4yPSJCYWNrZ3JvdW5kSW1hZ2VGaXgiIHJlc3VsdD0ic2hhcGUiLz48ZmVHYXVzc2lhbkJsdXIgc3RkRGV2aWF0aW9uPSIxMCIgcmVzdWx0PSJlZmZlY3QxX2ZvcmVncm91bmRCbHVyXzU3OF8zMDMiLz48L2ZpbHRlcj48ZmlsdGVyIGlkPSJmaWx0ZXIxX2ZfNTc4XzMwMyIgeD0iLTEwLjkwNjUiIHk9Ii0yNC4wMjIyIiB3aWR0aD0iNTEuMzEzMiIgaGVpZ2h0PSI1MS4wMjA4IiBmaWx0ZXJVbml0cz0idXNlclNwYWNlT25Vc2UiIGNvbG9yLWludGVycG9sYXRpb24tZmlsdGVycz0ic1JHQiI+PGZlRmxvb2QgZmxvb2Qtb3BhY2l0eT0iMCIgcmVzdWx0PSJCYWNrZ3JvdW5kSW1hZ2VGaXgiLz48ZmVCbGVuZCBtb2RlPSJub3JtYWwiIGluPSJTb3VyY2VHcmFwaGljIiBpbjI9IkJhY2tncm91bmRJbWFnZUZpeCIgcmVzdWx0PSJzaGFwZSIvPjxmZUdhdXNzaWFuQmx1ciBzdGREZXZpYXRpb249IjEwIiByZXN1bHQ9ImVmZmVjdDFfZm9yZWdyb3VuZEJsdXJfNTc4XzMwMyIvPjwvZmlsdGVyPjxmaWx0ZXIgaWQ9ImZpbHRlcjJfZl81NzhfMzAzIiB4PSItMTYuMzY0IiB5PSItMTEuNDg5OSIgd2lkdGg9IjQ5LjkyMDciIGhlaWdodD0iNTAuNDQ4NyIgZmlsdGVyVW5pdHM9InVzZXJTcGFjZU9uVXNlIiBjb2xvci1pbnRlcnBvbGF0aW9uLWZpbHRlcnM9InNSR0IiPjxmZUZsb29kIGZsb29kLW9wYWNpdHk9IjAiIHJlc3VsdD0iQmFja2dyb3VuZEltYWdlRml4Ii8+PGZlQmxlbmQgbW9kZT0ibm9ybWFsIiBpbj0iU291cmNlR3JhcGhpYyIgaW4yPSJCYWNrZ3JvdW5kSW1hZ2VGaXgiIHJlc3VsdD0ic2hhcGUiLz48ZmVHYXVzc2lhbkJsdXIgc3RkRGV2aWF0aW9uPSIxMCIgcmVzdWx0PSJlZmZlY3QxX2ZvcmVncm91bmRCbHVyXzU3OF8zMDMiLz48L2ZpbHRlcj48bGluZWFyR3JhZGllbnQgaWQ9InBhaW50MF9saW5lYXJfNTc4XzMwMyIgeDE9IjEyLjAyNjgiIHkxPSIxMi4yNjkiIHgyPSIxMi41OTg4IiB5Mj0iMTUuMjczMSIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPjxzdG9wIHN0b3AtY29sb3I9IiMzRUNGRkYiLz48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiMyQThBRjYiLz48L2xpbmVhckdyYWRpZW50PjxsaW5lYXJHcmFkaWVudCBpZD0icGFpbnQxX2xpbmVhcl81NzhfMzAzIiB4MT0iNC4yNSIgeTE9IjYuNzUiIHgyPSI0Ljc1IiB5Mj0iMTQuMjUiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIj48c3RvcCBzdG9wLWNvbG9yPSIjMjc3REYzIi8+PHN0b3Agb2Zmc2V0PSIxIiBzdG9wLWNvbG9yPSIjM0VEMUZGIi8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9InBhaW50Ml9saW5lYXJfNTc4XzMwMyIgeDE9IjcuNzUiIHkxPSIwLjc1IiB4Mj0iNy43NSIgeTI9IjE0Ljc1IiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSI+PHN0b3Agc3RvcC1jb2xvcj0iIzYyOUFFNiIvPjxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iIzYwQzBFRSIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJwYWludDNfbGluZWFyXzU3OF8zMDMiIHgxPSI2Ljc1IiB5MT0iMi4yNSIgeDI9IjIuMjUiIHkyPSIxMS43NSIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPjxzdG9wIHN0b3AtY29sb3I9IiMzRUNGRkYiLz48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiMyQThBRjYiLz48L2xpbmVhckdyYWRpZW50PjxsaW5lYXJHcmFkaWVudCBpZD0icGFpbnQ0X2xpbmVhcl81NzhfMzAzIiB4MT0iNy41MjMzMiIgeTE9IjAuNzUiIHgyPSI3LjUyMzMyIiB5Mj0iMTMuMzMwNiIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPjxzdG9wIHN0b3AtY29sb3I9IiMzRUNGRkYiLz48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiMyQThBRjYiLz48L2xpbmVhckdyYWRpZW50PjwvZGVmcz48L3N2Zz4='
const ICON_CUSTOM =
  'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMiIgaGVpZ2h0PSIzMiIgdmlld0JveD0iMCAwIDMyIDMyIj48cmVjdCB3aWR0aD0iMzIiIGhlaWdodD0iMzIiIHJ4PSI4IiBmaWxsPSIjZWVmMmZmIi8+PGNpcmNsZSBjeD0iMTQiIGN5PSIxNCIgcj0iNiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjNGM2ZmZmIiBzdHJva2Utd2lkdGg9IjIuNSIvPjxwYXRoIGQ9Ik0xOC41IDE4LjUgMjQgMjQiIHN0cm9rZT0iIzRjNmZmZiIgc3Ryb2tlLXdpZHRoPSIyLjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjwvc3ZnPg=='
const ICON_TILE_BAIDU =
  'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMiIgaGVpZ2h0PSIzMiIgdmlld0JveD0iMCAwIDMyIDMyIj48cmVjdCB3aWR0aD0iMzIiIGhlaWdodD0iMzIiIHJ4PSI4IiBmaWxsPSIjMjkzMmUxIi8+PHRleHQgeD0iMTYiIHk9IjIyIiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSIxNiIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI2ZmZiIgdGV4dC1hbmNob3I9Im1pZGRsZSI+55m+PC90ZXh0Pjwvc3ZnPg=='
const ICON_TILE_BING =
  'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMiIgaGVpZ2h0PSIzMiIgdmlld0JveD0iMCAwIDMyIDMyIj48cmVjdCB3aWR0aD0iMzIiIGhlaWdodD0iMzIiIHJ4PSI4IiBmaWxsPSIjMGE3YzdjIi8+PHRleHQgeD0iMTYiIHk9IjIzIiBmb250LWZhbWlseT0iQXJpYWwsIEhlbHZldGljYSwgc2Fucy1zZXJpZiIgZm9udC1zaXplPSIxOCIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0iI2ZmZiIgdGV4dC1hbmNob3I9Im1pZGRsZSI+YjwvdGV4dD48L3N2Zz4='
const ICONS = { baidu: ICON_BAIDU, bing: ICON_BING, 360: ICON_360, custom: ICON_CUSTOM }
// 引擎选择弹窗使用旧版列表里的 32px 图标。
const PICKER_ICONS = { baidu: ICON_TILE_BAIDU, bing: ICON_TILE_BING, 360: ICON_360, custom: ICON_CUSTOM }
// 自定义引擎没有品牌图标，按名称首字生成彩色方块图标；按名称缓存，避免每次渲染都拼 data URI。
const LETTER_TILE_COLORS = ['#2b7fff', '#0a7c7c', '#7c3aed', '#d97706', '#e11d48', '#0891b2', '#4d7c0f', '#c2410c']
const letterTileCache = new Map()
function letterTile(title) {
  const text = String(title || '?').trim() || '?'
  const letter = Array.from(text)[0] || '?'
  const seed = Array.from(text).reduce((sum, char) => sum + (char.codePointAt(0) || 0), 0)
  const color = LETTER_TILE_COLORS[seed % LETTER_TILE_COLORS.length]
  const cacheKey = letter + color
  if (!letterTileCache.has(cacheKey)) {
    const escaped = letter.replace(/[&<>"']/g, (char) => `&#${char.codePointAt(0)};`)
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">` +
      `<rect width="32" height="32" rx="8" fill="${color}"/>` +
      `<text x="16" y="23" font-family="Arial, Microsoft YaHei, sans-serif" font-size="17" font-weight="700" fill="#fff" text-anchor="middle">${escaped}</text>` +
      `</svg>`
    letterTileCache.set(cacheKey, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg))
    // 连续编辑名称也只保留有限预览，卸载时整体释放。
    while (letterTileCache.size > 32) letterTileCache.delete(letterTileCache.keys().next().value)
  }
  return letterTileCache.get(cacheKey)
}

const CARET_PATH =
  'M18 9c.852 0 1.297 .986 .783 1.623l-.076 .084l-6 6a1 1 0 0 1 -1.32 .083l-.094 -.083l-6 -6l-.083 -.094l-.054 -.077l-.054 -.096l-.017 -.036l-.027 -.067l-.032 -.108l-.01 -.053l-.01 -.06l-.004 -.057v-.118l.005 -.058l.009 -.06l.01 -.052l.032 -.108l.027 -.067l.07 -.132l.065 -.09l.073 -.081l.094 -.083l.077 -.054l.096 -.054l.036 -.017l.067 -.027l.108 -.032l.053 -.01l.06 -.01l.057 -.004l12.059 -.002z'
const SEARCH_PATHS = ['M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0', 'M21 21l-6 -6']
const CLEAR_PATHS = ['M18 6l-12 12', 'M6 6l12 12']
const CLOCK_PATHS = ['M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M12 12l3 2', 'M12 7v5']
const SETTINGS_PATH =
  'M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065z'
// 设置面板的引擎操作图标：修改、删除、添加。
const EDIT_PATHS = ['M4 20h4l10.5 -10.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4', 'M13.5 6.5l4 4']
const TRASH_PATHS = [
  'M4 7h16',
  'M10 11v6',
  'M14 11v6',
  'M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12',
  'M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3',
]
const PLUS_PATHS = ['M12 5v14', 'M5 12h14']

let hostSearch = {}
try {
  hostSearch = JSON.parse((props.data && props.data.searchJson) || '{}') || {}
} catch {}
const plain = (value) => JSON.parse(JSON.stringify(value))
/** 外观参数按滑块区间收敛；缺失或非法值回落到默认值。 */
const clampNumber = (value, limits, fallback) => {
  if (value === undefined || value === null || value === '') return fallback
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) ? Math.min(limits[1], Math.max(limits[0], number)) : fallback
}
const copyEngines = (list) =>
  (Array.isArray(list) ? list : [])
    .map((item) => ({
      key: String(item && item.key ? item.key : ''),
      title: String(item && item.title ? item.title : item && item.key ? item.key : ''),
      href: String(item && item.href ? item.href : ''),
    }))
    .filter((item, index, all) => item.key && all.findIndex((entry) => entry.key === item.key) === index)
const initialEngines = copyEngines(hostSearch.searchEngine)
const engines = ref(initialEngines.length ? initialEngines : defaults.map((item) => ({ ...item })))
const initialActive = engines.value.some((item) => item.key === hostSearch.useSearch) ? hostSearch.useSearch : engines.value[0].key
const active = ref(initialActive)
// 同时搜索的引擎集合：至少保留一个、最多 MAX_SELECTED_ENGINES 个；旧配置缺省为当前引擎。
const selected = ref([initialActive])
// 搜索栏外观完全由组件自己保存，设置面板中的滑块直接改这几项。
const appearance = ref({
  width: clampNumber(hostSearch.width, APPEARANCE_LIMITS.width, DEFAULT_APPEARANCE.width),
  height: clampNumber(hostSearch.height, APPEARANCE_LIMITS.height, DEFAULT_APPEARANCE.height),
  radius: clampNumber(hostSearch.radius, APPEARANCE_LIMITS.radius, DEFAULT_APPEARANCE.radius),
  alpha: clampNumber(hostSearch.alpha, APPEARANCE_LIMITS.alpha, DEFAULT_APPEARANCE.alpha),
})
const query = ref('')
const inputKeyword = ref('')
const history = ref([])
const historyEnabled = ref(true)
// 默认在当前标签页打开搜索结果；开启开关后改在新标签页打开。
const openInNewTab = ref(false)
const historyOpen = ref(false)
const historyIndex = ref(-1)
const composing = ref(false)
const engineOpen = ref(false)
const engineReady = ref(false)
const dragIndex = ref(-1)
const dragOver = ref(-1)
const settingsError = ref('')
// 设置面板的引擎编辑状态：editingKey 标记正在行内修改的引擎，adding 控制底部新增表单。
const editingKey = ref('')
const adding = ref(false)
const draftTitle = ref('')
const draftHref = ref('')
const settingsTab = ref('engines')
const enhance = ref(normalizeSearchEnhance(null))
const blockRulesText = ref('')
const customCssText = ref('')
const blockRulesEl = ref(null)
const customCssEl = ref(null)
const view = ref('card')
const settingsShown = ref(false)
const theme = inject('xtab-widget-theme', ref('light'))
let composedAt = 0
let suggestionTimer = 0
let resetTimer = 0
let surfaceTimer = 0
let dragEndTimer = 0
let enhanceSaveTimer = 0

const current = computed(() => engines.value.find((item) => item.key === active.value) || engines.value[0])
/** 已勾选同时搜索的引擎；当前引擎排在最前，其余按引擎列表顺序层叠展示。 */
const selectedEngines = computed(() => {
  const keys = new Set(selected.value)
  const list = engines.value.filter((item) => keys.has(item.key))
  if (list.length <= 1) return list.length ? list : current.value ? [current.value] : []
  const primary = list.find((item) => item.key === active.value)
  return primary ? [primary, ...list.filter((item) => item.key !== primary.key)] : list
})
// 多选时搜索栏左侧显示层叠图标，搜索时改用聚合页同时查询多个引擎。
const isMultiSearch = computed(() => selectedEngines.value.length > 1)
const historyItems = computed(() => (historyEnabled.value && !inputKeyword.value ? history.value : []))
// 主题变量与搜索栏外观合并下发，滑块调整后无需重载即可生效。
const rootStyle = computed(() => {
  const style = {
    ...THEMES[theme.value],
    '--search-width': appearance.value.width + '%',
    '--search-height': appearance.value.height + 'px',
    '--search-radius': appearance.value.radius + 'px',
    '--search-bgColor': `rgba(var(--alpha-bg), ${appearance.value.alpha})`,
  }
  return style
})
const showSettings = computed(() => props.settingsOpen || settingsShown.value)
const showSearch = true
const catalog = computed(() =>
  // 未添加的预设引擎作为「常用」快捷项，避免与已添加列表重复。
  defaults.filter((item) => !engines.value.some((engine) => engine.key === item.key)).map((item) => ({ ...item })),
)
const engineTitle = (engine) => {
  if (!engine) return ''
  const title = engine.title || engine.key
  // 旧版把 360 显示为「综合搜索」；用户改过名称后以其自定义名称为准。
  return engine.key === '360' && (title === '360搜索' || title === '360') ? '综合搜索' : title
}
const isPresetKey = (key) => defaults.some((item) => item.key === key)
const engineIcon = (engine) => {
  if (!engine) return ICON_CUSTOM
  // 预设引擎沿用品牌图标，自定义引擎按名称首字生成方块图标。
  return isPresetKey(engine.key) ? ICONS[engine.key] || ICON_CUSTOM : letterTile(engine.title || engine.key)
}
const pickerIcon = (engine) => {
  if (!engine) return ICON_CUSTOM
  return isPresetKey(engine.key) ? PICKER_ICONS[engine.key] || ICON_CUSTOM : letterTile(engine.title || engine.key)
}
const hasEngine = (key) => engines.value.some((item) => item.key === key)
const canAdd = computed(() => engines.value.length < MAX_ENGINES)
let customSeed = 0
/** 自定义引擎使用稳定唯一的 key，避免多个自定义项在列表与存储中互相覆盖。 */
function customKey() {
  customSeed += 1
  return 'custom-' + Date.now().toString(36) + '-' + customSeed.toString(36)
}

/** 归一化多选集合：按引擎列表顺序保留存在项、去重，至少 1 个、最多 4 个；当前引擎需属于勾选集合。 */
function normalizeSelection() {
  const available = engines.value.map((item) => item.key)
  const keys = new Set(selected.value.filter((key) => available.includes(key)))
  let list = engines.value
    .filter((item) => keys.has(item.key))
    .map((item) => item.key)
    .slice(0, MAX_SELECTED_ENGINES)
  if (!list.length) {
    const fallback = available.includes(active.value) ? active.value : available[0]
    if (fallback) list = [fallback]
  }
  selected.value = list
  if (available.includes(active.value) && list.includes(active.value)) return
  active.value = list[0] || available[0] || 'baidu'
}
/** 当前引擎被删除或列表变化后，选中项回落到可用引擎并同步多选集合。 */
function normalizeActive() {
  if (!engines.value.some((item) => item.key === active.value)) {
    active.value = engines.value[0] ? engines.value[0].key : 'baidu'
  }
  normalizeSelection()
}
// 引擎、外观与结果增强只写本地，组件不直接读取或写入云端配置。
const saveSettings = () =>
  emit(
    'save',
    'engines',
    plain({
      engines: engines.value,
      active: active.value,
      selected: selected.value.slice(),
      history: historyEnabled.value,
      openInNewTab: openInNewTab.value,
      width: appearance.value.width,
      height: appearance.value.height,
      radius: appearance.value.radius,
      alpha: appearance.value.alpha,
      enhance: { ...enhance.value, updatedAt: Date.now() },
    }),
  )
const loadSettings = () => {
  try {
    const saved = props.values.engines
    const list = copyEngines(saved && saved.engines)
    if (list.length) {
      engines.value = list
      active.value = typeof saved.active === 'string' ? saved.active : list[0].key
      // 旧配置没有 selected 时回落到当前引擎，不改变已有单引擎行为。
      selected.value = Array.isArray(saved.selected)
        ? saved.selected.filter((key) => typeof key === 'string')
        : []
      normalizeActive()
    }
    if (saved && typeof saved.history === 'boolean') historyEnabled.value = saved.history
    if (saved && typeof saved.openInNewTab === 'boolean') openInNewTab.value = saved.openInNewTab
    // 旧版本只保存引擎与历史；缺失的外观项保留当前（迁移默认）值。
    appearance.value = {
      width: clampNumber(saved && saved.width, APPEARANCE_LIMITS.width, appearance.value.width),
      height: clampNumber(saved && saved.height, APPEARANCE_LIMITS.height, appearance.value.height),
      radius: clampNumber(saved && saved.radius, APPEARANCE_LIMITS.radius, appearance.value.radius),
      alpha: clampNumber(saved && saved.alpha, APPEARANCE_LIMITS.alpha, appearance.value.alpha),
    }
    const nextEnhance = normalizeSearchEnhance(saved && saved.enhance)
    const focused = typeof document !== 'undefined' ? document.activeElement : null
    // 输入框聚焦期间保留本地草稿，避免保存回执覆盖正在编辑的规则与样式。
    if (blockRulesEl.value && focused === blockRulesEl.value) nextEnhance.blockRules = enhance.value.blockRules
    if (customCssEl.value && focused === customCssEl.value) nextEnhance.customCss = enhance.value.customCss
    enhance.value = nextEnhance
    if (!blockRulesEl.value || focused !== blockRulesEl.value) blockRulesText.value = nextEnhance.blockRules.join('\n')
    if (!customCssEl.value || focused !== customCssEl.value) customCssText.value = nextEnhance.customCss
  } catch {}
}
const saveHistory = () => emit('save', 'history', plain(history.value))
const addHistory = (keyword) => {
  if (!keyword) return
  history.value = [...new Set([keyword, ...history.value])].slice(0, MAX_HISTORY)
  saveHistory()
}
const loadHistory = () => {
  const saved = props.values.history
  history.value = Array.isArray(saved) ? saved.filter((item) => typeof item === 'string').slice(0, MAX_HISTORY) : []
}
const removeHistory = (index) => {
  history.value.splice(index, 1)
  historyIndex.value = -1
  saveHistory()
  if (!history.value.length) historyOpen.value = false
  scheduleSurfaces()
}
const clearHistory = () => {
  if (!history.value.length) return
  history.value = []
  historyIndex.value = -1
  historyOpen.value = false
  saveHistory()
  scheduleSurfaces()
}
const canSubmit = () => !composing.value && Date.now() - composedAt >= 30

function clearSearch() {
  clearTimeout(suggestionTimer)
  query.value = ''
  inputKeyword.value = ''
  historyIndex.value = -1
  historyOpen.value = false
  scheduleSurfaces()
}
const closeDropdowns = () => {
  engineOpen.value = false
  historyOpen.value = false
  historyIndex.value = -1
  scheduleSurfaces()
}
function openHistory() {
  if (engineOpen.value) engineOpen.value = false
  historyOpen.value = true
  historyIndex.value = -1
  scheduleSurfaces()
}
function inputSearch() {
  engineOpen.value = false
  inputKeyword.value = query.value.trim()
  historyIndex.value = -1
  clearTimeout(suggestionTimer)
  if (inputKeyword.value) {
    suggestionTimer = setTimeout(() => {
      historyOpen.value = false
      scheduleSurfaces()
    }, 100)
  } else {
    historyOpen.value = true
  }
  scheduleSurfaces()
}
function compositionStart() {
  composing.value = true
}
function compositionEnd() {
  composing.value = false
  composedAt = Date.now()
  inputSearch()
}
function onInput(event) {
  query.value = event.target.value
  inputSearch()
}
function selectHistory(direction) {
  const items = historyItems.value
  if (!items.length) return
  engineOpen.value = false
  historyOpen.value = true
  historyIndex.value += direction
  if (historyIndex.value >= items.length) historyIndex.value = -1
  else if (historyIndex.value < -1) historyIndex.value = items.length - 1
  query.value = historyIndex.value < 0 ? inputKeyword.value : items[historyIndex.value]
  scheduleSurfaces()
}
function pickHistory(keyword) {
  query.value = keyword
  inputKeyword.value = keyword
  historyIndex.value = -1
  submit()
}
function submit() {
  if (!canSubmit()) return
  const keyword = query.value.trim()
  const chosen = selectedEngines.value.filter((engine) => engine && engine.href)
  if (!keyword || !chosen.length) return
  const encoded = encodeURIComponent(keyword)
  const resolveUrl = (engine) => (engine.href.includes('%s') ? engine.href.replace(/%s/g, encoded) : engine.href + encoded)
  try {
    if (chosen.length > 1) {
      // 多选搜索：每个勾选引擎拼好结果地址后打开内置聚合页，每列一个 iframe。
      const target = aggregateSearchUrl(
        keyword,
        chosen.map((engine) => ({ key: engine.key, title: engineTitle(engine), url: resolveUrl(engine) })),
      )
      if (openInNewTab.value) window.open(target, '_blank', 'noopener,noreferrer')
      else window.location.assign(target)
    } else {
      const target = websiteUrl(resolveUrl(chosen[0]))
      if (openInNewTab.value) window.open(target, '_blank', 'noopener,noreferrer')
      else window.location.assign(target)
    }
  } catch (reason) {
    console.error(reason)
  }
  addHistory(keyword)
  engineOpen.value = false
  historyOpen.value = false
  historyIndex.value = -1
  clearTimeout(resetTimer)
  resetTimer = setTimeout(clearSearch, 500)
  scheduleSurfaces()
}
function searchKeydown(event) {
  if (event.isComposing || composing.value) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    selectHistory(event.key === 'ArrowDown' ? 1 : -1)
  } else if (event.key === 'Tab') {
    event.preventDefault()
    const index = engines.value.findIndex((item) => item.key === active.value)
    const next = engines.value[(index + 1) % engines.value.length]
    if (next) selectEngine(next.key)
  } else if (event.key === 'Enter') {
    event.preventDefault()
    submit()
  }
}

function openEngineMenu() {
  engineReady.value = true
  engineOpen.value = !engineOpen.value
  if (engineOpen.value) {
    historyOpen.value = false
    historyIndex.value = -1
  }
  scheduleSurfaces()
}
function selectEngine(key) {
  if (!engines.value.some((item) => item.key === key)) return
  active.value = key
  // 点击引擎图标本体仍是单选：只勾选当前引擎并关闭菜单。
  selected.value = [key]
  engineOpen.value = false
  saveSettings()
  scheduleSurfaces()
}
/** 判断引擎是否在同时搜索集合中。 */
const isEngineChecked = (key) => selected.value.includes(key)
/** 最后一个已勾选引擎不可取消，已满 4 个时其他引擎不可再勾选。 */
const isEngineCheckDisabled = (engine) => {
  const checked = selected.value.includes(engine.key)
  return checked ? selected.value.length <= 1 : selected.value.length >= MAX_SELECTED_ENGINES
}
/** 勾选框提示文案：说明当前操作与数量限制。 */
const engineCheckTitle = (engine) => {
  const checked = selected.value.includes(engine.key)
  if (checked) return selected.value.length <= 1 ? '至少保留一个搜索引擎' : '取消勾选同时搜索'
  return selected.value.length >= MAX_SELECTED_ENGINES ? '最多勾选 ' + MAX_SELECTED_ENGINES + ' 个搜索引擎' : '勾选后同时搜索'
}
/** 勾选/取消同时搜索的引擎；菜单保持展开并即时保存。 */
function toggleEngineCheck(key) {
  const engine = engines.value.find((item) => item.key === key)
  if (!engine || isEngineCheckDisabled(engine)) return
  selected.value = selected.value.includes(key)
    ? selected.value.filter((item) => item !== key)
    : [...selected.value, key]
  normalizeSelection()
  saveSettings()
  scheduleSurfaces()
}
function onEngineDragStart(index, event) {
  dragIndex.value = index
  dragOver.value = index
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(index))
  }
}
function onEngineDragOver(index, event) {
  if (dragIndex.value < 0) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  dragOver.value = index
}
function onEngineDrop(index, event) {
  event.preventDefault()
  const from = dragIndex.value
  dragIndex.value = -1
  dragOver.value = -1
  if (from < 0 || from === index) return
  const list = engines.value.slice()
  const [item] = list.splice(from, 1)
  list.splice(index, 0, item)
  engines.value = list
  saveSettings()
  scheduleSurfaces()
}
function onEngineDragEnd() {
  clearTimeout(dragEndTimer)
  dragEndTimer = setTimeout(() => {
    dragIndex.value = -1
    dragOver.value = -1
  }, 0)
}

function openSettings() {
  engineOpen.value = false
  historyOpen.value = false
  // 每次打开设置都回到浏览态，避免上次未完成的编辑残留。
  editingKey.value = ''
  adding.value = false
  draftTitle.value = ''
  draftHref.value = ''
  settingsError.value = ''
  scheduleSurfaces()
  settingsShown.value = true
}
function closeSettings() {
  flushEnhanceSave()
  settingsShown.value = false
  emit('close')
}
/** 校验新增/修改表单：名称必填，地址必须是 http(s) 链接，避免写入无法打开或危险的协议。 */
function readDraft() {
  const title = draftTitle.value.trim()
  const href = draftHref.value.trim()
  if (!title) {
    settingsError.value = '请输入搜索引擎名称'
    return null
  }
  if (!href) {
    settingsError.value = '请输入搜索地址'
    return null
  }
  if (!/^https?:\/\//i.test(href)) {
    settingsError.value = '搜索地址需以 http:// 或 https:// 开头'
    return null
  }
  return { title, href }
}
/** 进入某一引擎的行内编辑；同时收起新增表单。 */
function startEdit(engine) {
  adding.value = false
  editingKey.value = engine.key
  draftTitle.value = engine.title || engine.key
  draftHref.value = engine.href || ''
  settingsError.value = ''
  scheduleSurfaces()
}
function cancelEdit() {
  editingKey.value = ''
  settingsError.value = ''
  scheduleSurfaces()
}
/** 保存行内修改，直接覆盖对应引擎并保持其在列表与下拉中的顺序。 */
function saveEdit() {
  const draft = readDraft()
  if (!draft) return
  engines.value = engines.value.map((item) => (item.key === editingKey.value ? { ...item, title: draft.title, href: draft.href } : item))
  editingKey.value = ''
  settingsError.value = ''
  saveSettings()
  scheduleSurfaces()
}
function startAdd() {
  if (!canAdd.value) {
    settingsError.value = '最多添加 ' + MAX_ENGINES + ' 种搜索引擎'
    return
  }
  editingKey.value = ''
  adding.value = true
  draftTitle.value = ''
  draftHref.value = ''
  settingsError.value = ''
  scheduleSurfaces()
}
function cancelAdd() {
  adding.value = false
  settingsError.value = ''
  scheduleSurfaces()
}
/** 新增自定义引擎：生成唯一 key 后追加到列表末尾，保持当前选中的引擎不变。 */
function saveAdd() {
  if (!canAdd.value) {
    settingsError.value = '最多添加 ' + MAX_ENGINES + ' 种搜索引擎'
    return
  }
  const draft = readDraft()
  if (!draft) return
  engines.value = [...engines.value, { key: customKey(), title: draft.title, href: draft.href }]
  adding.value = false
  settingsError.value = ''
  saveSettings()
  scheduleSurfaces()
}
/** 一键加回未添加的预设引擎，名称与地址取预设默认值。 */
function addPreset(preset) {
  if (!canAdd.value) {
    settingsError.value = '最多添加 ' + MAX_ENGINES + ' 种搜索引擎'
    return
  }
  if (hasEngine(preset.key)) return
  engines.value = [...engines.value, { key: preset.key, title: preset.title, href: preset.href }]
  settingsError.value = ''
  saveSettings()
  scheduleSurfaces()
}
/** 删除引擎并至少保留一个；删除的是当前引擎时自动切到相邻项。 */
function removeEngine(engine) {
  if (engines.value.length <= 1) {
    settingsError.value = '至少保留一个搜索引擎'
    return
  }
  const index = engines.value.findIndex((item) => item.key === engine.key)
  if (index < 0) return
  const wasActive = engine.key === active.value
  engines.value = engines.value.filter((item) => item.key !== engine.key)
  if (wasActive) {
    const next = engines.value[index] || engines.value[index - 1] || engines.value[0]
    active.value = next ? next.key : 'baidu'
  }
  selected.value = selected.value.filter((key) => key !== engine.key)
  normalizeActive()
  if (editingKey.value === engine.key) editingKey.value = ''
  settingsError.value = ''
  saveSettings()
  scheduleSurfaces()
}
/** 设置面板滑块直接更新外观并即时保存；高度变化会移动下拉，需要重新声明浮层。 */
function updateAppearance(key, event) {
  const limits = APPEARANCE_LIMITS[key]
  if (!limits) return
  appearance.value[key] = clampNumber(event.target.value, limits, DEFAULT_APPEARANCE[key])
  saveSettings()
  scheduleSurfaces()
}
function toggleHistory() {
  historyEnabled.value = !historyEnabled.value
  if (!historyEnabled.value) {
    historyOpen.value = false
    historyIndex.value = -1
  }
  saveSettings()
  scheduleSurfaces()
}
/** 「新标签页打开」开关切换：只影响提交搜索时的跳转目标。 */
function toggleOpenInNewTab() {
  openInNewTab.value = !openInNewTab.value
  saveSettings()
}
/** 切换搜索设置面板顶部的分类标签。 */
function selectTab(key) {
  if (!SETTINGS_TABS.some((tab) => tab.key === key)) return
  settingsTab.value = key
  scheduleSurfaces()
}
/** 结果增强开关即时保存；updatedAt 供结果页内容脚本选取最新配置。 */
function toggleEnhance(key) {
  if (!SEARCH_ENHANCE_FLAGS.includes(key)) return
  enhance.value = { ...enhance.value, [key]: !enhance.value[key] }
  saveSettings()
  scheduleSurfaces()
}
function setEnhanceContentWidth(key, event) {
  if (key !== 'contentMinWidth' && key !== 'contentMaxWidth') return
  const raw = Number(event && event.target ? event.target.value : NaN)
  if (!Number.isFinite(raw)) return
  const spec = SEARCH_ENHANCE_WIDTH_LIMITS[key]
  const value = Math.round(Math.min(spec.max, Math.max(spec.min, raw)))
  const next = { ...enhance.value, [key]: value }
  if (key === 'contentMinWidth' && next.contentMaxWidth < value) next.contentMaxWidth = value
  if (key === 'contentMaxWidth' && value < next.contentMinWidth) next.contentMinWidth = value
  enhance.value = next
  saveSettings()
  scheduleSurfaces()
}
// 官方单选框直接返回选项值，保留原配置键与范围校验。
function setEnhanceColumns(selected) {
  const value = Number(selected)
  if (!SEARCH_ENHANCE_COLUMNS.includes(value)) return
  enhance.value = { ...enhance.value, columns: value }
  saveSettings()
  scheduleSurfaces()
}
function onBlockRulesInput(event) {
  const text = event && event.target ? event.target.value : ''
  blockRulesText.value = text
  enhance.value = { ...enhance.value, blockRules: normalizeBlockRules(text.split(/\r?\n/)) }
  scheduleEnhanceSave()
}
function onCustomCssInput(event) {
  const text = event && event.target ? event.target.value : ''
  customCssText.value = text
  enhance.value = { ...enhance.value, customCss: text.slice(0, MAX_ENHANCE_CSS) }
  scheduleEnhanceSave()
}
function scheduleEnhanceSave() {
  clearTimeout(enhanceSaveTimer)
  enhanceSaveTimer = setTimeout(() => {
    enhanceSaveTimer = 0
    saveSettings()
  }, 400)
}
function flushEnhanceSave() {
  if (!enhanceSaveTimer) return
  clearTimeout(enhanceSaveTimer)
  enhanceSaveTimer = 0
  saveSettings()
}

// 下拉菜单进入浏览器顶层，避免桌面卡片裁切；没有 iframe 和分块通信。
const rootEl = ref(null),
  dropdownEl = ref(null)
const dropdownStyle = ref({})
const dropdownVisible = computed(() => !showSettings.value && (engineOpen.value || (historyOpen.value && historyItems.value.length > 0)))
function syncSurfaces() {
  const popup = dropdownEl.value,
    box = rootEl.value?.querySelector('.app-search-box')
  if (!popup || !box) return
  if (!dropdownVisible.value) {
    popup.hidePopover?.()
    return
  }
  const rect = box.getBoundingClientRect(),
    form = box.querySelector('.se-form').getBoundingClientRect()
  dropdownStyle.value = {
    left: rect.left + 'px',
    top: form.bottom + 'px',
    width: rect.width + 'px',
    maxHeight: Math.max(0, window.innerHeight - form.bottom - 8) + 'px',
  }
  popup.showPopover?.()
}
function scheduleSurfaces() {
  clearTimeout(surfaceTimer)
  surfaceTimer = setTimeout(() => void nextTick().then(syncSurfaces), 0)
}
// 本地设置变化即时响应，不轮询云端；首帧直接使用已经随桌面加载的设置。
watch(() => props.values.engines, loadSettings, { immediate: true })
watch(() => props.values.history, loadHistory, { immediate: true })
watch([dropdownVisible, appearance, engines], scheduleSurfaces, { deep: true })
watch(showSettings, closeDropdowns)
watch(query, (value) => {
  if (!value.trim()) {
    inputKeyword.value = ''
    historyIndex.value = -1
  }
})
const onPointerDown = (event) => {
  if (!rootEl.value?.contains(event.target)) closeDropdowns()
}
const onKeydown = (event) => {
  if (event.key === 'Escape') closeDropdowns()
}
/** 页面滚动时收起浮层，但允许菜单自身在小窗口内滚动。 */
const onScroll = (event) => {
  if (event.target instanceof Node && dropdownEl.value?.contains(event.target)) return
  closeDropdowns()
}
let observer
onMounted(() => {
  document.addEventListener('pointerdown', onPointerDown, true)
  // 宿主拦截冒泡以隔离桌面快捷键；捕获阶段仍让输入框的 Escape 关闭下拉。
  document.addEventListener('keydown', onKeydown, true)
  window.addEventListener('blur', closeDropdowns)
  window.addEventListener('resize', scheduleSurfaces)
  window.addEventListener('scroll', onScroll, true)
  observer = new ResizeObserver(scheduleSurfaces)
  observer.observe(rootEl.value)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  dropdownEl.value?.hidePopover?.()
  document.removeEventListener('pointerdown', onPointerDown, true)
  document.removeEventListener('keydown', onKeydown, true)
  window.removeEventListener('blur', closeDropdowns)
  window.removeEventListener('resize', scheduleSurfaces)
  window.removeEventListener('scroll', onScroll, true)
  clearTimeout(suggestionTimer)
  clearTimeout(resetTimer)
  clearTimeout(surfaceTimer)
  clearTimeout(dragEndTimer)
  flushEnhanceSave()
  clearTimeout(enhanceSaveTimer)
})
</script>
<template>
  <div ref="rootEl" class="search-root" :style="rootStyle">
    <div v-show="showSearch" class="app-search-box" :class="{ 'is-page': view === 'page' }">
      <form class="se-form" :class="{ active: !!query }" @submit.prevent>
        <div
          class="se-engine-btn"
          :class="{ 'has-stack': isMultiSearch }"
          role="button"
          :aria-label="'搜索引擎：' + (isMultiSearch ? selectedEngines.map(engineTitle).join('、') : engineTitle(current))"
          @click="openEngineMenu"
        >
          <span v-if="isMultiSearch" class="se-icon-stack">
            <span
              v-for="(engine, index) in selectedEngines"
              :key="engine.key"
              class="se-icon-stack-item"
              :style="{ zIndex: selectedEngines.length - index }"
            >
              <img class="se-icon" :src="engineIcon(engine)" alt="" />
            </span>
          </span>
          <img v-else class="se-icon" :src="engineIcon(current)" alt="" />
          <i class="select-icon select-icon-arrow" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" stroke="none"><path :d="CARET_PATH"></path></svg>
          </i>
        </div>
        <input
          :value="query"
          class="se-input"
          type="text"
          maxlength="220"
          autocomplete="off"
          placeholder="输入搜索内容"
          aria-label="搜索内容"
          @input="onInput"
          @click="openHistory"
          @compositionstart="compositionStart"
          @compositionend="compositionEnd"
          @keydown="searchKeydown"
        />
        <div class="se-clear" :class="{ active: !!query }" aria-label="清空" @click="clearSearch">
          <i class="d-icon" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              width="24"
              height="24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path v-for="path in CLEAR_PATHS" :key="path" :d="path"></path>
            </svg>
          </i>
        </div>
        <button type="button" class="se-submit" aria-label="搜索" @click="submit">
          <i class="d-icon" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              width="24"
              height="24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path v-for="path in SEARCH_PATHS" :key="path" :d="path"></path>
            </svg>
          </i>
        </button>
      </form>
      <div ref="dropdownEl" class="se-dropdown" popover="manual" :style="dropdownStyle">
        <ul v-show="engineReady" class="se-engines" :class="{ 'is-active': engineOpen }" role="list">
          <li
            v-for="(engine, index) in engines"
            :key="engine.key"
            class="se-engine"
            :class="{
              'is-dragging': dragIndex === index,
              'is-over': dragOver === index && dragIndex !== index,
              'is-selected': isEngineChecked(engine.key),
            }"
            draggable="true"
            :title="engineTitle(engine)"
            @dragstart="onEngineDragStart(index, $event)"
            @dragover="onEngineDragOver(index, $event)"
            @drop="onEngineDrop(index, $event)"
            @dragend="onEngineDragEnd"
            @click="selectEngine(engine.key)"
          >
            <span class="se-engine-icon"><img class="se-icon" :src="engineIcon(engine)" alt="" loading="lazy" /></span>
            <p class="se-engine-title">{{ engineTitle(engine) }}</p>
            <span
              class="se-engine-check"
              :class="{ 'is-checked': isEngineChecked(engine.key), 'is-disabled': isEngineCheckDisabled(engine) }"
              role="checkbox"
              :aria-checked="isEngineChecked(engine.key)"
              :aria-disabled="isEngineCheckDisabled(engine)"
              :tabindex="isEngineCheckDisabled(engine) ? -1 : 0"
              :aria-label="'同时搜索 ' + engineTitle(engine)"
              :title="engineCheckTitle(engine)"
              draggable="false"
              @click.stop="toggleEngineCheck(engine.key)"
              @mousedown.stop
              @dragstart.stop.prevent
              @keydown.enter.stop.prevent="toggleEngineCheck(engine.key)"
              @keydown.space.stop.prevent="toggleEngineCheck(engine.key)"
            >
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M5 12l4 4l10 -10"></path>
              </svg>
            </span>
          </li>
          <li class="se-engine is-settings" title="搜索设置" aria-label="搜索设置" role="button" @click="openSettings">
            <span class="se-engine-icon">
              <i class="d-icon" aria-hidden="true">
                <svg
                  viewBox="0 0 24 24"
                  width="24"
                  height="24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path :d="SETTINGS_PATH"></path>
                  <circle cx="12" cy="12" r="3"></circle>
                </svg>
              </i>
            </span>
          </li>
        </ul>
        <ul v-show="historyOpen && historyItems.length" class="se-suggest" :style="{ '--row-count': historyItems.length }">
          <li
            v-for="(item, index) in historyItems"
            :key="item + index"
            class="se-suggest-item"
            :class="{ focus: historyIndex === index }"
            @mousedown.prevent
            @click="pickHistory(item)"
          >
            <i class="se-suggest-icon" aria-hidden="true">
              <svg
                viewBox="0 0 24 24"
                width="24"
                height="24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path v-for="path in CLOCK_PATHS" :key="path" :d="path"></path>
              </svg>
            </i>
            <span class="d-cell">{{ item }}</span>
            <i class="se-suggest-del" role="button" aria-label="删除历史" @mousedown.stop @click.stop="removeHistory(index)">
              <svg
                viewBox="0 0 24 24"
                width="24"
                height="24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path v-for="path in TRASH_PATHS" :key="path" :d="path"></path>
              </svg>
            </i>
          </li>
        </ul>
      </div>
    </div>
    <NativeWidgetDialog v-if="showSettings" title="搜索设置" :width="740" :height="680" @close="closeSettings"
      ><section class="engine-picker" :style="rootStyle">
        <header class="picker-header">
          <div class="picker-title">搜索设置</div>
          <p class="picker-sub">搜索引擎、外观、结果增强与历史；设置即时保存</p>
        </header>
        <nav class="picker-tabs" role="tablist" aria-label="搜索设置分类">
          <button
            v-for="tab in SETTINGS_TABS"
            :key="tab.key"
            type="button"
            class="picker-tab"
            :class="{ 'is-active': settingsTab === tab.key }"
            role="tab"
            :aria-selected="settingsTab === tab.key"
            :data-tab="tab.key"
            @click="selectTab(tab.key)"
          >
            {{ tab.label }}
          </button>
        </nav>
        <div class="picker-body">
          <template v-if="settingsTab === 'engines'">
          <h3 class="custom-title is-first"
            >搜索引擎<span class="title-count">已添加 {{ engines.length }} / {{ MAX_ENGINES }}</span></h3
          >
          <div class="engine-list">
            <div
              v-for="engine in engines"
              :key="engine.key"
              class="engine-row"
              :class="{ 'is-active': engine.key === active, 'is-editing': editingKey === engine.key }"
            >
              <template v-if="editingKey !== engine.key">
                <span class="search-icon-list"><img :src="pickerIcon(engine)" alt="" /></span>
                <div class="search-item-text">
                  <h2>{{ engineTitle(engine) }}<em v-if="engine.key === active" class="engine-badge">使用中</em></h2>
                  <span>{{ engine.href }}</span>
                </div>
                <div class="engine-actions">
                  <button type="button" class="engine-action" title="修改" aria-label="修改搜索引擎" @click="startEdit(engine)">
                    <svg
                      viewBox="0 0 24 24"
                      width="24"
                      height="24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    >
                      <path v-for="path in EDIT_PATHS" :key="path" :d="path"></path>
                    </svg>
                  </button>
                  <button
                    type="button"
                    class="engine-action is-delete"
                    title="删除"
                    aria-label="删除搜索引擎"
                    @click="removeEngine(engine)"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      width="24"
                      height="24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    >
                      <path v-for="path in TRASH_PATHS" :key="path" :d="path"></path>
                    </svg>
                  </button>
                </div>
              </template>
              <div v-else class="engine-form">
                <label class="engine-field"
                  ><span>名称</span>
                  <input
                    v-model="draftTitle"
                    class="custom-input"
                    type="text"
                    maxlength="20"
                    autocomplete="off"
                    placeholder="搜索引擎名称"
                  />
                </label>
                <label class="engine-field"
                  ><span>地址</span>
                  <input
                    v-model="draftHref"
                    class="custom-input"
                    type="text"
                    autocomplete="off"
                    placeholder="用%s代替关键词，例：https://www.baidu.com/s?wd=%s"
                  />
                </label>
                <div class="engine-form-actions">
                  <button type="button" class="engine-btn" @click="cancelEdit">取消</button>
                  <button type="button" class="engine-btn is-primary" @click="saveEdit">保存</button>
                </div>
              </div>
            </div>
          </div>
          <div v-if="adding" class="engine-list" style="margin-top: 10px">
            <div class="engine-row is-editing">
              <div class="engine-form">
                <label class="engine-field"
                  ><span>名称</span>
                  <input v-model="draftTitle" class="custom-input" type="text" maxlength="20" autocomplete="off" placeholder="例如：知乎" />
                </label>
                <label class="engine-field"
                  ><span>地址</span>
                  <input
                    v-model="draftHref"
                    class="custom-input"
                    type="text"
                    autocomplete="off"
                    placeholder="用%s代替关键词，例：https://www.zhihu.com/search?type=content&amp;q=%s"
                  />
                </label>
                <div class="engine-form-actions">
                  <button type="button" class="engine-btn" @click="cancelAdd">取消</button>
                  <button type="button" class="engine-btn is-primary" @click="saveAdd">添加</button>
                </div>
              </div>
            </div>
          </div>
          <div class="engine-add">
            <button type="button" class="engine-add-btn" :class="{ 'is-disabled': !canAdd }" :disabled="!canAdd" @click="startAdd">
              <svg
                viewBox="0 0 24 24"
                width="24"
                height="24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path v-for="path in PLUS_PATHS" :key="path" :d="path"></path>
              </svg>
              <span>添加搜索引擎</span>
            </button>
            <div v-if="catalog.length && canAdd" class="engine-presets">
              <span class="engine-presets-label">常用</span>
              <button v-for="preset in catalog" :key="preset.key" type="button" class="engine-preset" @click="addPreset(preset)">
                <img :src="pickerIcon(preset)" alt="" /><span>{{ engineTitle(preset) }}</span>
              </button>
            </div>
          </div>
          <p v-if="settingsError" class="picker-error" role="alert">{{ settingsError }}</p>
          </template>
          <template v-else-if="settingsTab === 'appearance'">
          <h3 class="custom-title is-first">搜索栏外观</h3>
          <label class="appearance-row">
            <span class="appearance-label">宽度</span>
            <input
              class="appearance-range"
              type="range"
              min="30"
              max="100"
              step="1"
              :value="appearance.width"
              aria-label="搜索栏宽度"
              @input="updateAppearance('width', $event)"
            />
            <span class="appearance-value">{{ appearance.width }}%</span>
          </label>
          <label class="appearance-row">
            <span class="appearance-label">高度</span>
            <input
              class="appearance-range"
              type="range"
              min="36"
              max="60"
              step="1"
              :value="appearance.height"
              aria-label="搜索栏高度"
              @input="updateAppearance('height', $event)"
            />
            <span class="appearance-value">{{ appearance.height }} px</span>
          </label>
          <label class="appearance-row">
            <span class="appearance-label">圆角</span>
            <input
              class="appearance-range"
              type="range"
              min="0"
              max="50"
              step="1"
              :value="appearance.radius"
              aria-label="搜索栏圆角"
              @input="updateAppearance('radius', $event)"
            />
            <span class="appearance-value">{{ appearance.radius }} px</span>
          </label>
          <label class="appearance-row">
            <span class="appearance-label">透明</span>
            <input
              class="appearance-range"
              type="range"
              min="0.1"
              max="1"
              step="0.01"
              :value="appearance.alpha"
              aria-label="搜索栏透明"
              @input="updateAppearance('alpha', $event)"
            />
            <span class="appearance-value">{{ appearance.alpha.toFixed(2) }}</span>
          </label>
          </template>
          <template v-else-if="settingsTab === 'enhance'">
            <h3 class="custom-title is-first">搜索结果增强</h3>
            <p class="enhance-note">
              作用于百度、必应、Google、360、搜狗、DuckDuckGo、多吉等搜索结果页；开启后刷新已打开的搜索页生效，仅浏览器扩展可用。
            </p>
            <div class="enhance-group">
              <div class="enhance-row">
                <span>重定向优化<small>把跳转链接替换为原始网址，链接可直接复制与右键打开</small></span>
                <button
                  type="button"
                  class="switch"
                  :class="{ 'is-on': enhance.redirect }"
                  role="switch"
                  :aria-checked="enhance.redirect"
                  aria-label="重定向优化"
                  @click="toggleEnhance('redirect')"
                ></button>
              </div>
              <div class="enhance-row">
                <span>去除广告<small>隐藏带广告标记的搜索结果（实验性）</small></span>
                <button
                  type="button"
                  class="switch"
                  :class="{ 'is-on': enhance.removeAds }"
                  role="switch"
                  :aria-checked="enhance.removeAds"
                  aria-label="去除广告"
                  @click="toggleEnhance('removeAds')"
                ></button>
              </div>
              <div class="enhance-row">
                <span>显示网站图标<small>在结果标题前显示来源站点图标</small></span>
                <button
                  type="button"
                  class="switch"
                  :class="{ 'is-on': enhance.favicon }"
                  role="switch"
                  :aria-checked="enhance.favicon"
                  aria-label="显示网站图标"
                  @click="toggleEnhance('favicon')"
                ></button>
              </div>
              <div class="enhance-row">
                <span>每行列数<small>双列及以上为卡片式布局，宽屏生效</small></span>
                <XSelect class="enhance-select" :model-value="enhance.columns" :options="ENHANCE_COLUMNS" label="每行列数" @change="setEnhanceColumns" />
              </div>
              <div class="enhance-row">
                <span>内容区最小宽度<small>多列布局下结果内容区最小宽度（默认 960px），单列保持原站点布局</small></span>
                <label class="enhance-number">
                  <input type="number" min="320" max="2400" step="10" :value="enhance.contentMinWidth" aria-label="内容区最小宽度" @change="setEnhanceContentWidth('contentMinWidth', $event)" />
                  <em>px</em>
                </label>
              </div>
              <div class="enhance-row">
                <span>内容区最大宽度<small>多列布局下结果内容区的最大宽度（默认 1600px），超出时居中显示</small></span>
                <label class="enhance-number">
                  <input type="number" min="480" max="2400" step="10" :value="enhance.contentMaxWidth" aria-label="内容区最大宽度" @change="setEnhanceContentWidth('contentMaxWidth', $event)" />
                  <em>px</em>
                </label>
              </div>
              <div class="enhance-row">
                <span>自动翻页<small>滚动到页面底部自动加载下一页结果</small></span>
                <button
                  type="button"
                  class="switch"
                  :class="{ 'is-on': enhance.autoPage }"
                  role="switch"
                  :aria-checked="enhance.autoPage"
                  aria-label="自动翻页"
                  @click="toggleEnhance('autoPage')"
                ></button>
              </div>
              <div class="enhance-row">
                <span>结果计数<small>在结果顶部显示当前结果数量</small></span>
                <button
                  type="button"
                  class="switch"
                  :class="{ 'is-on': enhance.counter }"
                  role="switch"
                  :aria-checked="enhance.counter"
                  aria-label="结果计数"
                  @click="toggleEnhance('counter')"
                ></button>
              </div>
              <div class="enhance-row">
                <span>暗黑模式<small>为结果页启用反转配色（实验性）</small></span>
                <button
                  type="button"
                  class="switch"
                  :class="{ 'is-on': enhance.darkMode }"
                  role="switch"
                  :aria-checked="enhance.darkMode"
                  aria-label="暗黑模式"
                  @click="toggleEnhance('darkMode')"
                ></button>
              </div>
              <div class="enhance-row">
                <span>去除下划线<small>取消搜索结果标题与链接下划线</small></span>
                <button
                  type="button"
                  class="switch"
                  :class="{ 'is-on': enhance.noUnderline }"
                  role="switch"
                  :aria-checked="enhance.noUnderline"
                  aria-label="去除下划线"
                  @click="toggleEnhance('noUnderline')"
                ></button>
              </div>
            </div>
            <div class="enhance-group">
              <h3 class="custom-title">网站屏蔽</h3>
              <div class="enhance-row">
                <span>启用网站屏蔽<small>隐藏或标记命中规则的搜索结果</small></span>
                <button
                  type="button"
                  class="switch"
                  :class="{ 'is-on': enhance.blockEnabled }"
                  role="switch"
                  :aria-checked="enhance.blockEnabled"
                  aria-label="启用网站屏蔽"
                  @click="toggleEnhance('blockEnabled')"
                ></button>
              </div>
              <div class="enhance-row">
                <span>隐藏被屏蔽的结果<small>关闭后保留结果并显示「已屏蔽」标记</small></span>
                <button
                  type="button"
                  class="switch"
                  :class="{ 'is-on': enhance.blockHide }"
                  role="switch"
                  :aria-checked="enhance.blockHide"
                  aria-label="隐藏被屏蔽的结果"
                  @click="toggleEnhance('blockHide')"
                ></button>
              </div>
              <div class="enhance-field">
                <label for="xtab-native-enhance-rules">屏蔽规则</label>
                <textarea
                  id="xtab-native-enhance-rules"
                  ref="blockRulesEl"
                  class="enhance-textarea"
                  :value="blockRulesText"
                  rows="4"
                  spellcheck="false"
                  autocomplete="off"
                  placeholder="例如：&#10;zhihu.com&#10;tieba.baidu.com&#10;*.example.com"
                  aria-label="屏蔽网站规则"
                  @input="onBlockRulesInput"
                ></textarea>
                <small>每行一条，支持域名、*.example.com 与站点路径（如 mp.weixin.qq.com/s）；# 或 ! 开头为注释，最多 {{ MAX_ENHANCE_RULES }} 条。</small>
              </div>
            </div>
            <div class="enhance-group">
              <h3 class="custom-title">自定义样式</h3>
              <div class="enhance-field">
                <label for="xtab-native-enhance-css">结果页 CSS</label>
                <textarea
                  id="xtab-native-enhance-css"
                  ref="customCssEl"
                  class="enhance-textarea"
                  :value="customCssText"
                  rows="4"
                  :maxlength="MAX_ENHANCE_CSS"
                  spellcheck="false"
                  autocomplete="off"
                  placeholder="例如：&#10;#content_left{max-width:960px}"
                  aria-label="自定义样式 CSS"
                  @input="onCustomCssInput"
                ></textarea>
                <small>仅注入搜索结果页，保存为纯 CSS（不支持 less），最多 {{ MAX_ENHANCE_CSS }} 字符。</small>
              </div>
            </div>
          </template>
          <template v-else>
          <h3 class="custom-title is-first">搜索历史与打开方式</h3>
          <div class="history-option">
            <span>搜索历史<small>在本机保留最近 10 条搜索记录</small></span>
            <button
              type="button"
              class="switch"
              :class="{ 'is-on': historyEnabled }"
              role="switch"
              :aria-checked="historyEnabled"
              :aria-label="historyEnabled ? '关闭搜索历史' : '开启搜索历史'"
              @click="toggleHistory"
            ></button>
          </div>
          <div class="history-option">
            <span>清空搜索历史<small>{{ history.length ? '删除本机保存的全部搜索记录（共 ' + history.length + ' 条）' : '暂无搜索记录' }}</small></span>
            <button type="button" class="history-clear" :disabled="!history.length" aria-label="清空搜索历史" @click="clearHistory">清空</button>
          </div>
          <div class="history-option">
            <span>在新标签页打开<small>关闭时在当前标签页打开搜索结果</small></span>
            <button
              type="button"
              class="switch"
              :class="{ 'is-on': openInNewTab }"
              role="switch"
              :aria-checked="openInNewTab"
              aria-label="在新标签页打开搜索结果"
              @click="toggleOpenInNewTab"
            ></button>
          </div>
          </template>
        </div> </section
    ></NativeWidgetDialog>
  </div>
</template>
<style scoped>
.search-root {
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  --search-width: 100%;
  --search-height: 46px;
  --search-radius: 23px;
  --search-bgColor: rgba(var(--alpha-bg), 0.5);
  color: var(--d-main);
}
textarea,
input {
  font-family: inherit;
}
button {
  -webkit-appearance: none;
  appearance: none;
  font-family: inherit;
}
.app-search-box {
  position: relative;
  width: var(--search-width);
  height: 100%;
  display: flex;
  align-items: center;
  box-sizing: border-box;
  padding: 0 4px;
  margin: 0 auto;
  max-width: none;
  color: var(--d-main);
}
.app-search-box.is-page {
  height: auto;
  max-width: 600px;
  margin: 3vh auto 20px;
  padding: 0;
}
.se-form {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  overflow: hidden;
  flex: 1 1 auto;
  min-width: 0;
  height: var(--search-height);
  border-radius: var(--search-radius);
  background-color: var(--search-bgColor);
  border: 1.2px solid rgba(var(--alpha-color), 0.15);
  color: var(--d-main);
  transition: background 0.2s;
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
}
.se-form:hover,
.se-form.active {
  background-color: rgba(var(--alpha-bg), 0.7);
}
.se-input {
  flex: 1;
  min-width: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--d-main);
  font-size: 14px;
  line-height: 20px;
}
.se-input::-webkit-input-placeholder {
  color: rgba(var(--alpha-color), 0.56) !important;
}
.se-input::-moz-placeholder {
  color: rgba(var(--alpha-color), 0.56) !important;
}
.se-input:-ms-input-placeholder {
  color: rgba(var(--alpha-color), 0.6) !important;
}
.se-input::placeholder {
  color: rgba(var(--alpha-color), 0.56) !important;
}
.se-engine-btn,
.se-submit {
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  height: 100%;
  min-width: 50px;
  max-width: 50px;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  transition: 0.2s;
}
.se-engine-btn:hover,
.se-submit:hover {
  background-color: rgba(var(--alpha-bg), 0.4);
}
.se-icon {
  width: 20px;
  height: 20px;
  display: inline-block;
  vertical-align: middle;
}
/* 多选时按钮略加宽，为层叠图标和右侧箭头同时留出空间。 */
.se-engine-btn.has-stack {
  min-width: 60px;
  max-width: 60px;
  padding: 0 16px 0 2px;
  box-sizing: border-box;
}
.se-icon-stack {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
}
/* 多个搜索引擎图标以圆形底片向左层叠，当前引擎在最上层。 */
.se-icon-stack-item {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 16px;
  height: 16px;
  box-sizing: border-box;
  border-radius: 50%;
  border: 1px solid var(--d-card-border-color);
  background: var(--d-bg-panel);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
  overflow: hidden;
}
.se-icon-stack-item + .se-icon-stack-item {
  margin-left: -8px;
}
.se-icon-stack .se-icon {
  width: 11px;
  height: 11px;
}
.select-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: rgba(var(--alpha-color), 0.52);
}
.select-icon-arrow {
  position: absolute;
  top: 50%;
  right: 2px;
  margin-top: -5px;
  width: 12px;
  height: 12px;
  font-size: 12px;
}
.select-icon-arrow svg {
  width: 12px;
  height: 12px;
}
.se-clear {
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  color: var(--d-main);
  transform: scale(0);
  transition: transform 0.2s;
}
.se-clear.active {
  transform: scale(1);
}
.d-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  font-size: 20px;
}
.d-icon svg {
  width: 1em;
  height: 1em;
}
.se-submit .d-icon {
  width: 20px;
  height: 20px;
  font-size: 20px;
}
.se-dropdown {
  position: absolute;
  top: calc(50% + var(--search-height) / 2);
  left: 0;
  width: 100%;
  box-sizing: border-box;
  padding: 0 4px;
  z-index: 10;
}
.app-search-box.is-page .se-dropdown {
  top: 100%;
}
/* 收起状态（height:0）不参与绘制：底色、阴影与毛玻璃只在展开时生效，否则会在搜索框下沿留下一条阴影。 */
.se-engines {
  display: flex;
  align-items: flex-start;
  width: 100%;
  height: 0;
  margin: 0;
  padding: 0 10px;
  list-style: none;
  overflow: hidden;
  border-radius: var(--search-radius);
}
.se-engines.is-active {
  height: auto;
  margin: 6px 0;
  padding: 10px;
  background-color: rgba(var(--alpha-bg), 0.98);
  box-shadow: 0 0 10px 3px #00000029;
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
}
.se-engine {
  position: relative;
  display: inline-block;
  width: 64px;
  flex: 0 1 64px;
  margin: 0;
  padding: 6px 0;
  border-radius: 8px;
  cursor: pointer;
  transition: background 0.2s;
  text-align: center;
}
.se-engine.is-dragging {
  opacity: 0.45;
}
.se-engine.is-over {
  background-color: rgba(var(--alpha-color), 0.06);
}
.se-engine-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 36px;
  width: 36px;
  margin: 0 auto;
  border-radius: 12px;
  border: 1px solid var(--d-card-border-color);
  background-color: var(--d-bg-panel);
  color: rgba(var(--alpha-bg), 0.8);
  line-height: 30px;
}
.se-engine:hover .se-engine-icon {
  box-shadow: 0 0 10px 3px #0000000d;
}
.se-engine-title {
  margin: 0;
  font-size: 12px;
  line-height: 22px;
  color: var(--d-main);
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 已勾选引擎保留选中描边，勾选框在已勾选时持续显示，其余悬停或聚焦时出现。 */
.se-engine.is-selected .se-engine-icon {
  border-color: rgba(43, 127, 255, 0.55);
  box-shadow: 0 0 0 2px rgba(43, 127, 255, 0.12);
}
.se-engine-check {
  position: absolute;
  top: 2px;
  right: 2px;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  box-sizing: border-box;
  border: 1.5px solid rgba(var(--alpha-color), 0.28);
  border-radius: 50%;
  background: rgba(var(--alpha-bg), 0.94);
  color: #fff;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transform: scale(0.85);
  transition:
    opacity 0.15s,
    transform 0.15s,
    background 0.15s,
    border-color 0.15s;
}
.se-engine:hover .se-engine-check,
.se-engine:focus-within .se-engine-check,
.se-engine.is-selected .se-engine-check {
  opacity: 1;
  pointer-events: auto;
  transform: scale(1);
}
.se-engine-check:hover {
  border-color: #2b7fff;
}
.se-engine-check:focus-visible {
  outline: 2px solid rgba(43, 127, 255, 0.55);
  outline-offset: 1px;
}
.se-engine-check svg {
  width: 10px;
  height: 10px;
  opacity: 0;
  transition: opacity 0.15s;
}
.se-engine-check.is-checked {
  border-color: #2b7fff;
  background: #2b7fff;
}
.se-engine-check.is-checked svg {
  opacity: 1;
}
.se-engine-check.is-disabled {
  cursor: not-allowed;
}
.se-engine-check.is-disabled:not(.is-checked) {
  border-style: dashed;
  color: rgba(var(--alpha-color), 0.35);
}
/* 设置齿轮固定在下拉最右侧，点击打开「搜索设置」。 */
.se-engine.is-settings {
  margin-left: auto;
  flex: 0 0 36px;
  width: 36px;
  padding: 0;
  align-self: center;
  border-radius: 50%;
}
.se-engine.is-settings .se-engine-icon {
  width: 36px;
  height: 36px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: rgba(var(--alpha-color), 0.55);
}
.se-engine.is-settings:hover .se-engine-icon {
  box-shadow: none;
  background-color: rgba(var(--alpha-color), 0.08);
  color: var(--d-main);
}
/* 历史浮层与引擎菜单一致：独立圆角卡片；悬停增强底色与左侧标记，文字不位移。 */
.se-suggest {
  --row-count: 0;
  --row-height: 36px;
  height: calc(var(--row-count) * var(--row-height));
  margin: 6px 0;
  padding: 0;
  overflow: hidden;
  list-style: none;
  border-radius: var(--search-radius);
  background-color: rgba(var(--alpha-bg), 0.98);
  box-shadow: 0 0 10px 3px #00000029;
  transition: height 0.2s;
  text-align: left;
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
}
.se-suggest-item {
  display: flex;
  align-items: center;
  height: var(--row-height);
  padding: 0 22px;
  color: rgba(var(--alpha-color), 0.8);
  font-size: 14px;
  line-height: var(--row-height);
  cursor: pointer;
  transition:
    background-color 0.2s,
    box-shadow 0.2s;
}
.se-suggest-item.focus,
.se-suggest-item:hover {
  background-color: rgba(var(--alpha-color), 0.06);
  box-shadow: inset 3px 0 0 rgba(43, 127, 255, 0.55);
}
.se-suggest-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 16px;
  height: 16px;
  margin-right: 10px;
  color: rgba(var(--alpha-color), 0.52);
  font-size: 16px;
  transition: color 0.2s;
}
.se-suggest-icon svg {
  width: 1em;
  height: 1em;
}
.se-suggest-item.focus .se-suggest-icon,
.se-suggest-item:hover .se-suggest-icon {
  color: var(--primary-color);
}
.se-suggest-del {
  display: none;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 18px;
  height: 18px;
  margin-left: 6px;
  color: rgba(var(--alpha-color), 0.38);
  font-size: 16px;
  cursor: pointer;
}
.se-suggest-item:hover .se-suggest-del {
  display: inline-flex;
}
.se-suggest-del:hover {
  color: var(--primary-color);
}
.se-suggest-del svg {
  width: 1em;
  height: 1em;
}
.d-cell {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.engine-picker {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--d-bg-page);
  color: var(--d-main);
}
.picker-header {
  position: relative;
  flex: none;
  padding: 20px 52px 14px 22px;
}
.picker-title {
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
}
.picker-sub {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 18px;
  color: rgba(var(--alpha-color), 0.55);
}
.picker-close {
  position: absolute;
  top: 8px;
  right: 8px;
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: rgba(var(--alpha-color), 0.55);
  cursor: pointer;
}
.picker-close:hover {
  color: var(--primary-color);
}
.picker-close svg {
  width: 16px;
  height: 16px;
}
.picker-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 22px 22px;
}
/* 设置面板顶部标签：窄视口时横向滚动，不换行挤压关闭按钮。 */
.picker-tabs {
  display: flex;
  flex: none;
  gap: 4px;
  padding: 0 22px 10px;
  overflow-x: auto;
  scrollbar-width: none;
}
.picker-tabs::-webkit-scrollbar {
  display: none;
}
.picker-tab {
  flex: none;
  height: 32px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: transparent;
  color: rgba(var(--alpha-color), 0.62);
  font-size: 13px;
  line-height: 30px;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background 0.2s,
    color 0.2s,
    border-color 0.2s;
}
.picker-tab:hover {
  background: rgba(var(--alpha-color), 0.06);
  color: var(--d-main);
}
.picker-tab.is-active {
  border-color: rgba(43, 127, 255, 0.28);
  background: rgba(43, 127, 255, 0.1);
  color: #2b7fff;
  font-weight: 600;
}
/* 鼠标或自动聚焦不显示浏览器默认焦点环；键盘 Tab 聚焦时使用统一蓝色轮廓。 */
.picker-tab:focus {
  outline: none;
}
.picker-tab:focus-visible {
  outline: 2px solid rgba(43, 127, 255, 0.55);
  outline-offset: 1px;
}
.enhance-note {
  margin: 0 0 12px;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(43, 127, 255, 0.07);
  color: rgba(var(--alpha-color), 0.66);
  font-size: 12px;
  line-height: 18px;
}
.enhance-group {
  margin-top: 18px;
}
.enhance-group:first-of-type {
  margin-top: 0;
}
.enhance-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 8px;
  padding: 11px 16px;
  border-radius: 12px;
  border: 1px solid rgba(var(--alpha-color), 0.035);
  background-color: var(--d-bg-panel);
  font-size: 13px;
}
.enhance-row > span {
  min-width: 0;
}
.enhance-row small {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  font-weight: 400;
  line-height: 17px;
  color: rgba(var(--alpha-color), 0.5);
}
.enhance-field {
  margin-top: 8px;
  padding: 12px 16px;
  border-radius: 12px;
  border: 1px solid rgba(var(--alpha-color), 0.035);
  background-color: var(--d-bg-panel);
}
.enhance-field > label {
  display: block;
  margin-bottom: 8px;
  font-size: 13px;
  color: var(--d-main);
}
.enhance-field small {
  display: block;
  margin-top: 6px;
  font-size: 12px;
  line-height: 17px;
  color: rgba(var(--alpha-color), 0.5);
}
.enhance-number {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: rgba(var(--alpha-color), 0.55);
}
.enhance-number input {
  width: 84px;
  height: 32px;
  padding: 0 8px;
  box-sizing: border-box;
  border: 1px solid rgba(var(--alpha-color), 0.14);
  border-radius: 8px;
  background: var(--d-bg-page);
  color: var(--d-main);
  font-size: 13px;
  text-align: right;
  outline: 0;
  transition: border-color 0.2s;
}
.enhance-number input:focus {
  border-color: #2b7fff;
}
.enhance-number em {
  font-style: normal;
}
.enhance-select {
  flex: 0 1 96px;
  width: 96px;
  min-width: 0;
}
.enhance-select::part(control) {
  height: 32px;
}
.enhance-textarea {
  display: block;
  width: 100%;
  min-height: 96px;
  padding: 8px 10px;
  box-sizing: border-box;
  border: 1px solid rgba(var(--alpha-color), 0.12);
  border-radius: 8px;
  background: var(--d-bg-page);
  color: var(--d-main);
  font: 12px/18px ui-monospace, SFMono-Regular, Consolas, monospace;
  resize: vertical;
  outline: 0;
  transition: border-color 0.2s;
}
.enhance-textarea:focus {
  border-color: #2b7fff;
}
.enhance-textarea::placeholder {
  color: rgba(var(--alpha-color), 0.4);
}
.search-icon-list {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 44px;
  height: 44px;
  padding: 6px;
  box-sizing: border-box;
  margin-right: 16px;
  border-radius: 10px;
  border: 1px solid var(--d-card-border-color);
  background-color: var(--d-bg-inset);
  transition: transform 0.3s;
}
.search-icon-list img {
  display: block;
  width: 100%;
  height: 100%;
}
.search-item-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  line-height: 18px;
}
.search-item-text h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 700;
  line-height: 18px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.search-item-text span {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  line-height: 16px;
  color: rgba(var(--alpha-color), 0.55);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.custom-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 18px 0 8px;
  font-size: 14px;
  font-weight: 500;
  line-height: 20px;
}
.custom-title.is-first {
  margin-top: 0;
}
.title-count {
  font-size: 12px;
  font-weight: 400;
  color: rgba(var(--alpha-color), 0.45);
}
.engine-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.engine-row {
  display: flex;
  align-items: center;
  margin: 0;
  padding: 14px 16px;
  border-radius: 16px;
  border: 1px solid rgba(var(--alpha-color), 0.035);
  background-color: var(--d-bg-panel);
  transition:
    background 0.2s,
    box-shadow 0.2s;
}
.engine-row:hover {
  background-color: rgba(var(--alpha-color), 0.05);
  border-color: rgba(var(--alpha-color), 0.08);
}
.engine-row.is-active {
  box-shadow: 0 0 0 1px #2b7fff;
}
.engine-row.is-editing {
  display: block;
  background-color: rgba(var(--alpha-color), 0.03);
}
.engine-row:hover .search-icon-list {
  transform: scale(1.06);
}
.engine-badge {
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 6px;
  background: rgba(43, 127, 255, 0.12);
  color: #2b7fff;
  font-size: 11px;
  font-style: normal;
  font-weight: 500;
  vertical-align: 1px;
}
.engine-actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
  margin-left: 8px;
  opacity: 0.7;
  transition: opacity 0.2s;
}
.engine-row:hover .engine-actions,
.engine-row:focus-within .engine-actions {
  opacity: 1;
}
.engine-action {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: rgba(var(--alpha-color), 0.5);
  cursor: pointer;
  transition: 0.2s;
}
.engine-action:hover {
  background: rgba(var(--alpha-color), 0.08);
  color: var(--d-main);
}
.engine-action.is-delete:hover {
  background: rgba(229, 72, 77, 0.08);
  color: #e5484d;
}
.engine-action svg {
  width: 16px;
  height: 16px;
}
.engine-form {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.engine-field {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: rgba(var(--alpha-color), 0.7);
}
.engine-field > span {
  flex: none;
  width: 32px;
}
.engine-form-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.engine-btn {
  height: 30px;
  padding: 0 14px;
  border: 1px solid rgba(var(--alpha-color), 0.12);
  border-radius: 8px;
  background: transparent;
  color: var(--d-main);
  font-size: 12px;
  cursor: pointer;
  transition: 0.2s;
}
.engine-btn:hover {
  background: rgba(var(--alpha-color), 0.06);
}
.engine-btn.is-primary {
  border-color: #2b7fff;
  background: #2b7fff;
  color: #fff;
}
.engine-btn.is-primary:hover {
  background: #1f6fe5;
}
.custom-input {
  width: 100%;
  height: 32px;
  box-sizing: border-box;
  padding: 4px 8px;
  border: 1px solid rgba(var(--alpha-color), 0.12);
  border-radius: 8px;
  background: var(--d-bg-panel);
  color: var(--d-main);
  font-size: 12px;
  outline: 0;
  transition: border-color 0.2s;
}
.custom-input:focus {
  border-color: #2b7fff;
}
.custom-input::placeholder {
  color: rgba(var(--alpha-color), 0.45);
}
.engine-add {
  margin-top: 10px;
}
.engine-add-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  height: 44px;
  padding: 0;
  border: 1px dashed rgba(var(--alpha-color), 0.18);
  border-radius: 14px;
  background: transparent;
  color: rgba(var(--alpha-color), 0.65);
  font-size: 13px;
  cursor: pointer;
  transition: 0.2s;
}
.engine-add-btn:hover {
  color: #2b7fff;
  border-color: #2b7fff;
  background: rgba(43, 127, 255, 0.04);
}
.engine-add-btn.is-disabled {
  cursor: not-allowed;
  opacity: 0.45;
}
.engine-add-btn.is-disabled:hover {
  color: rgba(var(--alpha-color), 0.65);
  border-color: rgba(var(--alpha-color), 0.18);
  background: transparent;
}
.engine-add-btn svg {
  width: 16px;
  height: 16px;
}
.engine-presets {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}
.engine-presets-label {
  font-size: 12px;
  color: rgba(var(--alpha-color), 0.45);
}
.engine-preset {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px 0 6px;
  border: 1px solid rgba(var(--alpha-color), 0.1);
  border-radius: 14px;
  background: var(--d-bg-panel);
  color: var(--d-main);
  font-size: 12px;
  cursor: pointer;
  transition: 0.2s;
}
.engine-preset:hover {
  border-color: #2b7fff;
  color: #2b7fff;
}
.engine-preset img {
  width: 18px;
  height: 18px;
  border-radius: 5px;
}
.picker-error {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 18px;
  color: #c0392b;
}
.appearance-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 8px;
  padding: 12px 16px;
  border-radius: 12px;
  border: 1px solid rgba(var(--alpha-color), 0.035);
  background-color: var(--d-bg-panel);
  font-size: 12px;
}
.appearance-label {
  flex: none;
  width: 48px;
  color: rgba(var(--alpha-color), 0.7);
}
.appearance-range {
  flex: 1;
  min-width: 0;
  height: 16px;
  margin: 0;
  background: transparent;
  -webkit-appearance: none;
  appearance: none;
  accent-color: var(--primary-color);
  cursor: pointer;
}
.appearance-range::-webkit-slider-runnable-track {
  height: 4px;
  border-radius: 2px;
  background: rgba(var(--alpha-color), 0.12);
}
.appearance-range::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 14px;
  height: 14px;
  margin-top: -5px;
  border: 0;
  border-radius: 50%;
  background: var(--primary-color);
  box-shadow: 0 1px 3px #0002;
}
.appearance-range::-moz-range-track {
  height: 4px;
  border-radius: 2px;
  background: rgba(var(--alpha-color), 0.12);
}
.appearance-range::-moz-range-thumb {
  width: 14px;
  height: 14px;
  border: 0;
  border-radius: 50%;
  background: var(--primary-color);
  box-shadow: 0 1px 3px #0002;
}
.appearance-value {
  flex: none;
  width: 56px;
  text-align: right;
  color: rgba(var(--alpha-color), 0.55);
  font-variant-numeric: tabular-nums;
}
.history-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 18px;
  padding: 14px 16px;
  border-radius: 12px;
  background-color: rgba(var(--alpha-color), 0.04);
  font-size: 13px;
}
.history-option small {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  color: rgba(var(--alpha-color), 0.5);
}
.history-clear {
  flex: none;
  height: 30px;
  padding: 0 14px;
  border: 1px solid rgba(229, 72, 77, 0.3);
  border-radius: 8px;
  background: transparent;
  color: #e5484d;
  font-size: 12px;
  cursor: pointer;
  transition: 0.2s;
}
.history-clear:hover:not(:disabled) {
  background: rgba(229, 72, 77, 0.08);
  border-color: rgba(229, 72, 77, 0.45);
}
.history-clear:disabled {
  border-color: rgba(var(--alpha-color), 0.12);
  color: rgba(var(--alpha-color), 0.35);
  cursor: not-allowed;
}
.switch {
  position: relative;
  flex: none;
  width: 42px;
  height: 24px;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: rgba(var(--alpha-color), 0.2);
  cursor: pointer;
  transition: background 0.2s;
}
.switch::after {
  content: '';
  position: absolute;
  top: 3px;
  left: 3px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 3px #0003;
  transition: left 0.2s;
}
.switch.is-on {
  background: var(--primary-color);
}
.switch.is-on::after {
  left: 21px;
}

.se-dropdown {
  position: fixed;
  inset: auto;
  margin: 0;
  border: 0;
  background: transparent;
  overflow: auto;
  color: var(--d-main);
}
</style>
