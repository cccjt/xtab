<script setup lang="ts">
import { ref, computed, onBeforeUnmount, watch } from 'vue'
import { Cloud as CloudCheck, RefreshCw, LogOut, ArrowRight, Download, HardDrive, Camera } from 'lucide-vue-next'
import { request } from '../bridge'
import { validateLogin, validatePhone } from '../auth'
import { avatarPresets, findPreset } from '../avatar-presets'
import { shrinkAvatar } from '../avatar-image'
import type { ViewState, Message } from '../coordinator'
const props = defineProps<{ state: ViewState; prepare?: () => Promise<void> }>()
const emit = defineEmits<{ busy: [value: boolean]; state: [state: ViewState]; export: [] }>()
const mode = ref<'password' | 'sms'>('password')
const account = ref('')
const secret = ref('')
const busy = ref(false)
const error = ref('')
const forceLogout = ref(false)
const sent = ref(false),
  remaining = ref(0)
let countdown: ReturnType<typeof setInterval> | undefined,
  active = true
const editingAvatar = ref(false),
  fileInput = ref<HTMLInputElement>()
const needsLogin = computed(() => !props.state.profile || props.state.document.authExpired)
// 切换分类或关闭设置时清空敏感输入并释放计时器，忽略已卸载页面的异步结果。
watch(mode, () => {
  secret.value = ''
  error.value = ''
})
onBeforeUnmount(() => {
  active = false
  clearInterval(countdown)
  secret.value = ''
  emit('busy', false)
})
/** 发码成功后按实际时间倒计时，后台标签页节流不会延长提示。 */
function startCountdown() {
  sent.value = true
  const until = Date.now() + 60000
  remaining.value = 60
  clearInterval(countdown)
  countdown = setInterval(() => {
    remaining.value = Math.max(0, Math.ceil((until - Date.now()) / 1000))
    if (!remaining.value) clearInterval(countdown)
  }, 250)
}
const username = computed(() => props.state.profile?.nickname || props.state.profile?.phone || 'xTab 用户')
// 头像只取昵称首字符，避免在设置页额外请求或缓存用户头像。
const initial = computed(() => username.value.trim().slice(0, 1).toUpperCase() || 'X')
// 手机号按国内号码习惯脱敏，只作身份提示；非手机号字段不展示。
const maskedPhone = computed(() => {
  const phone = props.state.profile?.phone || ''
  return /^\d{11}$/.test(phone) ? phone.slice(0, 3) + '****' + phone.slice(7) : ''
})
// 头像三种来源：上传的图片、内置预设、昵称首字母占位。
const avatarSrc = computed(() => {
  const value = props.state.profile?.avatar
  return value && value.startsWith('data:image/') ? value : ''
})
const avatarPreset = computed(() => findPreset(props.state.profile?.avatar))
/** 保存头像后收起选择面板；失败保留面板并显示原因，用户可重新选择。 */
async function saveAvatar(value: string) {
  if (busy.value) return
  busy.value = true
  emit('busy', true)
  error.value = ''
  try {
    await props.prepare?.()
    if (!active) return
    const next = await request({ type: 'avatar', key: props.state.key, avatar: value })
    if (!active) return
    emit('state', next)
    editingAvatar.value = false
  } catch (e) {
    error.value = e instanceof Error ? e.message : '头像保存失败'
  } finally {
    busy.value = false
    emit('busy', false)
  }
}
/** 本地图片先在浏览器内裁切压缩，原图不上传也不落盘。 */
async function onFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    await saveAvatar(await shrinkAvatar(file))
  } catch (e) {
    error.value = e instanceof Error ? e.message : '图片处理失败'
  }
}
/** 触发系统文件选择，仅接受位图。 */
function pickFile() {
  fileInput.value?.click()
}
// 云端状态与最近同步时间合并为一行说明，减少重复的两段式文案。
const syncTitle = computed(() => {
  const d = props.state.document
  return d.conflict ? '需要处理同步冲突' : d.error ? '暂未同步' : d.dirty ? '已保存，等待自动同步' : '已同步到云端'
})
const syncDetail = computed(() => {
  const d = props.state.document
  return d.error || (d.lastSynced ? '最近同步 ' + new Date(d.lastSynced).toLocaleString('zh-CN') : '设置修改后会自动同步到云端')
})
// 本机保存行只说明唯一一份配置的落盘情况与最近保存时间。
const localDetail = computed(() => {
  const saved = props.state.document.localSavedAt
  return '本机配置' + (saved ? ' · 最近保存 ' + new Date(saved).toLocaleString('zh-CN') : ' · 设置修改后自动保存在此浏览器')
})
/** 账号操作完成后由父级刷新桌面，失败时保持输入和当前数据。 */
async function run(message: Message) {
  if (busy.value) return
  busy.value = true
  emit('busy', true)
  error.value = ''
  forceLogout.value = false
  try {
    await props.prepare?.()
    if (!active) return
    const state = await request({ ...message, key: props.state.key, version: props.state.document.version })
    if (!active) return
    emit('state', state)
    if (message.type === 'login') secret.value = ''
    if (message.type === 'sendSms') startCountdown()
  } catch (e) {
    error.value = e instanceof Error ? e.message : '请求失败'
    if (message.type === 'logout') forceLogout.value = true
  } finally {
    busy.value = false
    emit('busy', false)
  }
}
/** 根据用户选择的登录方式提交表单。 */
function submit() {
  try {
    validateLogin(mode.value, account.value, secret.value)
    void run({ type: 'login', mode: mode.value, account: account.value, secret: secret.value })
  } catch (e) {
    error.value = (e as Error).message
  }
}
/** 发码由服务器统一限流，客户端不自行生成验证码。 */
function sendSms() {
  if (remaining.value) return
  try {
    validatePhone(account.value)
    void run({ type: 'sendSms', account: account.value })
  } catch (e) {
    error.value = (e as Error).message
  }
}
/** 冲突处理前显式保留用户选中的一端。 */
function resolve(choice: 'local' | 'cloud') {
  void run({ type: 'resolve', key: props.state.key, choice })
}
</script>
<template>
  <div class="account-inline" aria-label="账号与同步">
    <!-- 账号资料及登录退出独立成区，同步与存储操作统一下移。 -->
    <section class="account-group" aria-label="账号">
      <h3>账号</h3>
      <div class="account-card">
        <!-- 已连接状态用头像、昵称与连接信息一行呈现，操作按钮与设置页其它行保持同一尺寸。 -->
        <template v-if="!needsLogin">
          <div class="identity-row">
            <!-- 头像可点击更换：图片优先，其次内置预设，都没有时回退昵称首字母。 -->
            <button
              type="button"
              class="identity-avatar"
              :disabled="busy"
              :title="editingAvatar ? '收起头像设置' : '更换头像'"
              :aria-expanded="editingAvatar"
              @click="editingAvatar = !editingAvatar"
            >
              <img v-if="avatarSrc" :src="avatarSrc" alt="账号头像" />
              <svg v-else-if="avatarPreset" viewBox="0 0 48 48" role="img" aria-label="预设头像">
                <defs>
                  <linearGradient :id="'av-' + avatarPreset.key" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" :stop-color="avatarPreset.from" />
                    <stop offset="1" :stop-color="avatarPreset.to" />
                  </linearGradient>
                </defs>
                <rect width="48" height="48" :fill="'url(#av-' + avatarPreset.key + ')'" />
                <g fill="#fff" opacity=".92"><path v-for="(shape, index) in avatarPreset.paths" :key="index" :d="shape" /></g>
              </svg>
              <span v-else class="avatar-initial">{{ initial }}</span>
              <span class="avatar-mask" aria-hidden="true"><Camera :size="14" /></span>
            </button>
            <div class="identity-text">
              <strong>{{ username }}</strong>
              <p>已连接{{ maskedPhone ? ' · ' + maskedPhone : '' }}</p>
            </div>
            <button type="button" class="row-action ghost" :disabled="busy" @click="run({ type: 'logout' })"
              ><LogOut :size="14" />退出登录</button
            >
          </div>
          <!-- 头像选择在卡片内展开，不叠浮层，避免设置页滚动区域裁剪。 -->
          <div v-if="editingAvatar" class="avatar-picker">
            <div class="preset-grid" role="group" aria-label="预设头像">
              <button
                v-for="preset in avatarPresets"
                :key="preset.id"
                type="button"
                class="preset-item"
                :class="{ active: state.profile?.avatar === preset.id }"
                :disabled="busy"
                :title="'使用预设头像 ' + preset.key.slice(1)"
                @click="saveAvatar(preset.id)"
              >
                <svg viewBox="0 0 48 48" aria-hidden="true">
                  <defs>
                    <linearGradient :id="'avp-' + preset.key" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0" :stop-color="preset.from" />
                      <stop offset="1" :stop-color="preset.to" />
                    </linearGradient>
                  </defs>
                  <rect width="48" height="48" :fill="'url(#avp-' + preset.key + ')'" />
                  <g fill="#fff" opacity=".92"><path v-for="(shape, index) in preset.paths" :key="index" :d="shape" /></g>
                </svg>
              </button>
            </div>
            <div class="picker-actions">
              <button type="button" class="row-action" :disabled="busy" @click="pickFile">{{ busy ? '处理中…' : '上传图片' }}</button>
              <button type="button" class="row-action ghost" :disabled="busy || !state.profile?.avatar" @click="saveAvatar('')"
                >恢复默认</button
              >
              <button type="button" class="text-button" @click="editingAvatar = false">收起</button>
            </div>
            <p class="card-note">支持 JPG、PNG、WebP，选图后自动裁成正方形并压缩，保存到账号后多设备一致。</p>
            <input ref="fileInput" type="file" accept="image/png,image/jpeg,image/webp" hidden @change="onFile" />
          </div>
          <p class="card-note">退出后会清空本机配置并恢复默认桌面；未同步的修改会先尝试上传。</p>
          <!-- 同步失败时保留登录状态，二次确认后才丢弃未上传编辑并强制退出。 -->
          <div v-if="forceLogout" class="notice">
            <p>仍有未上传的修改。强制退出会丢弃这些本机修改。</p>
            <div class="button-row"
              ><button type="button" :disabled="busy" @click="run({ type: 'logout', force: true })">强制退出</button></div
            >
            <button type="button" class="text-button" :disabled="busy" @click="forceLogout = false">取消</button>
          </div>
        </template>
        <!-- 普通用户登录复用现有密码及短信接口，不模拟成功。 -->
        <template v-else>
          <p v-if="state.document.authExpired" class="notice">登录已过期，请重新验证账号。</p>
          <div class="segmented"
            ><button :class="{ active: mode === 'password' }" :disabled="busy" @click="mode = 'password'">密码登录</button
            ><button :class="{ active: mode === 'sms' }" :disabled="busy" @click="mode = 'sms'">短信注册 / 登录</button></div
          >
          <form class="login-form" @submit.prevent="submit">
            <label
              >{{ mode === 'password' ? '手机号 / 管理员账号' : '手机号'
              }}<input
                v-model="account"
                name="username"
                :type="mode === 'password' ? 'text' : 'tel'"
                autocomplete="username"
                :placeholder="mode === 'password' ? '手机号或管理员账号' : '请输入手机号'"
                :disabled="busy"
                required
                :maxlength="mode === 'password' ? 32 : 11"
                :inputmode="mode === 'password' ? 'text' : 'tel'"
            /></label>
            <label
              >{{ mode === 'password' ? '密码' : '验证码'
              }}<div class="input-with-button"
                ><input
                  v-model="secret"
                  :type="mode === 'password' ? 'password' : 'text'"
                  :autocomplete="mode === 'password' ? 'current-password' : 'one-time-code'"
                  :placeholder="mode === 'password' ? '请输入密码' : '6 位验证码'"
                  :disabled="busy"
                  :inputmode="mode === 'sms' ? 'numeric' : 'text'"
                  required
                  :maxlength="mode === 'password' ? 100 : 6"
                /><button
                  v-if="mode === 'sms'"
                  type="button"
                  :disabled="busy || remaining > 0 || !/^1[3-9]\d{9}$/.test(account.trim())"
                  @click="sendSms"
                  >{{ remaining ? remaining + ' 秒后重发' : sent ? '重新发送' : '发送验证码' }}</button
                ></div
              ></label
            >
            <button class="primary" :disabled="busy"
              >{{ busy ? '正在连接…' : mode === 'sms' ? '注册 / 登录并同步' : '登录并同步' }}<ArrowRight :size="16"
            /></button>
          </form>
          <p v-if="mode === 'sms'" class="card-note">首次短信验证将自动注册账号。</p>
          <p v-else-if="account.trim() && !/^1[3-9]\d{9}$/.test(account.trim())" class="card-note"
            >管理员账号登录后，保存的桌面将作为新用户的默认配置（便签、待办等个人内容不会下发）。</p
          >
          <button v-if="state.document.authExpired" class="text-button" :disabled="busy" @click="run({ type: 'logout' })"
            >退出账号，恢复默认桌面</button
          >
        </template>
      </div>
    </section>
    <section class="account-group" aria-label="同步与存储">
      <h3>同步与存储</h3>
      <div class="account-card row-list">
        <!-- 云端同步是主操作，按钮与下方备份入口统一为行右侧小尺寸按钮。 -->
        <div v-if="!needsLogin" class="setting-row">
          <span class="row-icon" aria-hidden="true"><CloudCheck :size="18" /></span>
          <div class="row-text"
            ><strong>{{ syncTitle }}</strong
            ><p>{{ syncDetail }}</p></div
          >
          <button type="button" class="row-action" :disabled="busy" @click="run({ type: 'sync' })"
            ><RefreshCw :size="14" :class="{ spin: busy }" />{{ busy ? '同步中' : '立即同步' }}</button
          >
        </div>
        <!-- 本机只保留一份配置，登录状态只决定是否与云端同步。 -->
        <div class="setting-row">
          <span class="row-icon" aria-hidden="true"><HardDrive :size="18" /></span>
          <div class="row-text"
            ><strong>本机保存</strong><p>{{ localDetail }}</p></div
          >
        </div>
      </div>
      <!-- 冲突处理沿用独立区块，替换前自动保留本地恢复副本。 -->
      <div v-if="!needsLogin && state.document.conflict" class="conflict-box">
        <h3>两端都有更新</h3>
        <p>选择保留哪一份桌面。替换前自动保留一份本地恢复副本，也可以先导出备份。</p>
        <div class="button-row"
          ><button :disabled="busy" @click="resolve('local')">使用本机</button
          ><button :disabled="busy || !state.document.conflict.snapshot" @click="resolve('cloud')">使用云端</button></div
        >
        <button class="text-button" @click="emit('export')"><Download :size="14" />先导出本机备份</button>
      </div>
      <p v-if="needsLogin" class="group-note">{{
        state.document.authExpired ? '重新登录后可继续同步账号桌面。' : '未登录时配置只保存在本机，登录后与云端同步。'
      }}</p>
    </section>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
  </div>
</template>
