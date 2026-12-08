import type { UpdateState } from '../../src/component-updates/types'
import type { StateTransaction, TransactionAdapter } from '../../src/component-updates/store'
import { emptyCheckState } from '../../src/component-updates/policy'

/** 模拟事务串行边界；原生 IndexedDB 跨页面竞争另由浏览器验证。 */
export function memoryTransactions(initial: Partial<UpdateState> = {}): TransactionAdapter {
  let state: UpdateState = { ...emptyCheckState(), revision: 0, ...initial }
  let queue: Promise<unknown> = Promise.resolve()
  return <T>(change: StateTransaction<T>): Promise<T> => {
    const operation = queue.then(() => {
      const result = change(structuredClone(state))
      if (result.state) state = structuredClone(result.state)
      return result.value
    })
    queue = operation.catch(() => undefined)
    return operation
  }
}
