import type { Ref } from 'vue'
import type { Json } from '../native-model'
export function installDesktopSelection(options: {
  nav: Readonly<Ref<any[]>>
  active: Ref<string>
  save: (groupId: string, items: Json[]) => void
}): () => void
