<script setup lang="ts">
import { ref, watch } from 'vue'

/** 通用编辑弹窗：图标编辑与分组重命名共用，字段由调用方声明。 */
export interface DialogField {
  key: string
  label: string
  value: string
  placeholder?: string
}

/** nameOptional 供文件夹重命名使用，允许保存空白名称。 */
const props = defineProps<{ title: string; fields: DialogField[]; deletable?: boolean; nameOptional?: boolean }>()
const emit = defineEmits<{
  save: [values: Record<string, string>]
  remove: []
  cancel: []
}>()

const values = ref<Record<string, string>>({})

/** 每次打开都按传入值重置，避免残留上一次编辑的内容。 */
watch(
  () => props.fields,
  (fields) => {
    values.value = Object.fromEntries(fields.map((field) => [field.key, field.value]))
  },
  { immediate: true, deep: true },
)

/** 默认名称必填；nameOptional 时允许空白名称（文件夹）。 */
function submit() {
  if (!props.nameOptional && !values.value.name?.trim()) return
  emit('save', { ...values.value })
}
</script>
<template>
  <div class="own-dialog-mask" @click.self="emit('cancel')">
    <form class="own-dialog" role="dialog" aria-modal="true" :aria-label="title" @submit.prevent="submit">
      <header>{{ title }}</header>
      <label v-for="field in fields" :key="field.key" class="own-dialog-field">
        <span>{{ field.label }}</span>
        <input v-model="values[field.key]" :placeholder="field.placeholder" maxlength="200" autocomplete="off" />
      </label>
      <footer>
        <button v-if="deletable" type="button" class="own-dialog-delete" @click="emit('remove')">删除</button>
        <span class="grow" />
        <button type="button" class="own-dialog-cancel" @click="emit('cancel')">取消</button>
        <button type="submit" class="own-dialog-save">保存</button>
      </footer>
    </form>
  </div>
</template>
