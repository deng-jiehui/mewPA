import { fresh, type Vault } from './state'
export type DeviceVault = Awaited<ReturnType<typeof openVault>>
export async function openVault(name = 'mewpa-vault') {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('local')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(Error('其他窗口正在使用资料库'))
  })
  db.onversionchange = () => db.close()
  function run(mutate?: (value: Vault) => void, erase = false): Promise<Vault> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('local', mutate || erase ? 'readwrite' : 'readonly')
      const store = tx.objectStore('local')
      const read = store.get('device')
      let value: Vault
      let error: unknown
      read.onsuccess = () => {
        try {
          value = read.result ?? fresh()
          if (value.version !== 1) throw Error('资料库版本不兼容，请更新应用')
          if (erase) {
            const rev = value.revision
            value = fresh()
            value.revision = rev
          }
          if (mutate) {
            const ret: unknown = mutate(value)
            if (ret instanceof Promise) throw Error('资料库事务不能跨异步操作')
          }
          if (mutate || erase) {
            value.revision++
            store.put(value, 'device')
          }
        } catch (e) {
          error = e
          tx.abort()
        }
      }
      tx.oncomplete = () => resolve(value)
      tx.onabort = () => reject(error ?? tx.error ?? Error('写入已取消'))
    })
  }
  return {
    load: () => run(),
    change: (fn: (v: Vault) => void) => run(fn),
    reset: () => run(undefined, true),
    close: () => db.close(),
  }
}
