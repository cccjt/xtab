<script setup lang="ts">
import { ref, computed, onBeforeUnmount, watch } from 'vue'
import { Cloud as CloudCheck, RefreshCw, LogOut, ArrowRight, HardDrive, Camera } from 'lucide-vue-next'
import { request } from '../bridge'
import { validateLogin, validateEmail, validateRegister } from '../auth'
import { avatarPresets, findPreset } from '../avatar-presets'
import { shrinkAvatar } from '../avatar-image'
import type { ViewState, Message } from '../coordinator'
const props = defineProps<{ state: ViewState; prepare?: () => Promise<void> }>()
const emit = defineEmits<{
  busy: [value: boolean]
  state: [state: ViewState, action?: Message['type']]
  error: [message: string]
}>()
const mode = ref<'password' | 'email'>('password')
// 邮箱 Tab 内二级切换：默认验证码登录，可切到显式注册表单。
const emailMode = ref<'login' | 'register'>('login')
const account = ref('')
const secret = ref('')
const nickname = ref('')
const password = ref('')
const busy = ref(false)
const forceLogout = ref(false)
const sent = ref(false),
  remaining = ref(0)
let countdown: ReturnType<typeof setInterval> | undefined,
  active = true
const editingAvatar = ref(false),
  fileInput = ref<HTMLInputElement>()
const needsLogin = computed(() => !props.state.profile || props.state.document.authExpired)
// 发码按钮仅在邮箱格式有效时可用，与后端校验口径一致。
const emailValid = computed(() => /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(account.value.trim()))
// 切换分类或关闭设置时清空敏感输入并释放计时器，忽略已卸载页面的异步结果。
watch(mode, () => {
  secret.value = ''
  password.value = ''
  emit('error', '')
})
watch(emailMode, () => {
  secret.value = ''
  password.value = ''
  emit('error', '')
})
onBeforeUnmount(() => {
  active = false
  clearInterval(countdown)
  secret.value = ''
  password.value = ''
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
const username = computed(() => props.state.profile?.nickname || props.state.profile?.email || props.state.profile?.phone || 'xTab 用户')
// 头像只取昵称首字符，避免在设置页额外请求或缓存用户头像。
const initial = computed(() => username.value.trim().slice(0, 1).toUpperCase() || 'X')
// 邮箱按本地部分脱敏、手机号按国内号码习惯脱敏，只作身份提示。
const maskedAccount = computed(() => {
  const email = props.state.profile?.email || ''
  if (email.includes('@')) {
    const [local, domain] = email.split('@')
    return local.slice(0, Math.min(2, local.length)) + '***@' + domain
  }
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
  emit('error', '')
  try {
    await props.prepare?.()
    if (!active) return
    const next = await request({ type: 'avatar', key: props.state.key, avatar: value })
    if (!active) return
    emit('state', next)
    editingAvatar.value = false
  } catch (e) {
    emit('error', e instanceof Error ? e.message : '头像保存失败')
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
    emit('error', e instanceof Error ? e.message : '图片处理失败')
  }
}
/** 触发系统文件选择，仅接受位图。 */
function pickFile() {
  fileInput.value?.click()
}
// 云端状态与最近同步时间合并为一行说明，减少重复的两段式文案。
const syncTitle = computed(() => {
  const d = props.state.document
  if (d.conflict) return '需要处理同步冲突'
  if (d.error) return '暂未同步'
  if (d.dirty) return '已保存，等待自动同步'
  // 没有成功回执时不显示"已同步"，偶发失败保持中性文案等待下次重试。
  return d.lastSynced ? '已同步到云端' : '等待下次自动同步'
})
const syncDetail = computed(() => {
  const d = props.state.document
  if (d.error) return d.error
  if (d.lastSynced) return '最近同步 ' + new Date(d.lastSynced).toLocaleString('zh-CN')
  return '设置修改后会自动同步到云端，偶发失败会自动重试'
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
  emit('error', '')
  forceLogout.value = false
  try {
    await props.prepare?.()
    if (!active) return
    const state = await request({ ...message, key: props.state.key, version: props.state.document.version })
    if (!active) return
    // 带上已成功完成的操作类型，宿主只在登录或注册成功时关闭设置。
    emit('state', state, message.type)
    if (message.type === 'login' || message.type === 'register') {
      secret.value = ''
      password.value = ''
    }
    if (message.type === 'sendEmail') startCountdown()
  } catch (e) {
    emit('error', e instanceof Error ? e.message : '请求失败')
    if (message.type === 'logout') forceLogout.value = true
  } finally {
    busy.value = false
    emit('busy', false)
  }
}
/** 根据当前模式提交密码登录、邮箱验证码登录或邮箱注册。 */
function submit() {
  try {
    if (mode.value === 'password') {
      validateLogin('password', account.value, secret.value)
      void run({ type: 'login', mode: 'password', account: account.value, secret: secret.value })
    } else if (emailMode.value === 'register') {
      validateRegister(account.value, secret.value, nickname.value, password.value)
      void run({
        type: 'register',
        account: account.value,
        secret: secret.value,
        nickname: nickname.value,
        password: password.value,
      })
    } else {
      validateLogin('email', account.value, secret.value)
      void run({ type: 'login', mode: 'email', account: account.value, secret: secret.value })
    }
  } catch (e) {
    emit('error', (e as Error).message)
  }
}
/** 邮箱验证码由服务器统一限流，客户端不自行生成验证码。 */
function sendEmail() {
  if (remaining.value) return
  try {
    validateEmail(account.value)
    void run({ type: 'sendEmail', account: account.value })
  } catch (e) {
    emit('error', (e as Error).message)
  }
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
              <p>已连接{{ maskedAccount ? ' · ' + maskedAccount : '' }}</p>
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
        <!-- 普通用户登录使用密码或邮箱验证码接口，不模拟成功。 -->
        <template v-else>
          <p v-if="state.document.authExpired" class="notice">登录已过期，请重新验证账号。</p>
          <div class="segmented"
            ><button type="button" :class="{ active: mode === 'password' }" :disabled="busy" @click="mode = 'password'">密码登录</button
            ><button type="button" :class="{ active: mode === 'email' }" :disabled="busy" @click="mode = 'email'">邮箱登录</button></div
          >
          <form class="login-form" @submit.prevent="submit">
            <template v-if="mode === 'password'">
              <label
                >邮箱 / 手机号<input
                  v-model="account"
                  name="username"
                  type="text"
                  autocomplete="username"
                  placeholder="请输入邮箱或手机号"
                  :disabled="busy"
                  required
                  :maxlength="100"
              /></label>
              <label
                >密码<input
                  v-model="secret"
                  type="password"
                  autocomplete="current-password"
                  placeholder="请输入密码"
                  :disabled="busy"
                  required
                  :maxlength="100"
              /></label>
            </template>
            <template v-else>
              <label
                >邮箱<input
                  v-model="account"
                  name="email"
                  type="email"
                  autocomplete="email"
                  placeholder="请输入邮箱"
                  :disabled="busy"
                  required
                  :maxlength="100"
              /></label>
              <label
                >{{ emailMode === 'register' ? '邮箱验证码' : '验证码'
                }}<div class="input-with-button"
                  ><input
                    v-model="secret"
                    type="text"
                    autocomplete="one-time-code"
                    placeholder="6 位验证码"
                    :disabled="busy"
                    inputmode="numeric"
                    required
                    :maxlength="6"
                  /><button type="button" :disabled="busy || remaining > 0 || !emailValid" @click="sendEmail"
                    >{{ remaining ? remaining + ' 秒后重发' : sent ? '重新发送' : '发送验证码' }}</button
                  ></div
                ></label
              >
              <template v-if="emailMode === 'register'">
                <label
                  >昵称<input
                    v-model="nickname"
                    type="text"
                    autocomplete="nickname"
                    placeholder="2-20 个字符"
                    :disabled="busy"
                    required
                    :maxlength="20"
                /></label>
                <label
                  >密码<input
                    v-model="password"
                    type="password"
                    autocomplete="new-password"
                    placeholder="6-64 位密码"
                    :disabled="busy"
                    required
                    :maxlength="64"
                /></label>
              </template>
            </template>
            <button class="primary" :disabled="busy"
              >{{ busy ? '正在连接…' : mode === 'email' && emailMode === 'register' ? '注册并登录' : '登录并同步'
              }}<ArrowRight :size="16"
            /></button>
          </form>
          <template v-if="mode === 'email'">
            <p class="card-note">{{ emailMode === 'register' ? '注册后可用邮箱验证码或邮箱密码登录。' : '首次使用请先注册账号。' }}</p>
            <button
              type="button"
              class="text-button"
              :disabled="busy"
              @click="emailMode = emailMode === 'register' ? 'login' : 'register'"
              >{{ emailMode === 'register' ? '已有账号？返回登录' : '还没有账号？立即注册' }}</button
            >
          </template>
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
      <!-- 冲突统一由宿主的阻塞弹窗处理，设置页只保留同步状态说明。 -->
      <p v-if="needsLogin" class="group-note">{{
        state.document.authExpired ? '重新登录后可继续同步账号桌面。' : '未登录时配置只保存在本机，登录后与云端同步。'
      }}</p>
    </section>
  </div>
</template>
