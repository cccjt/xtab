/** 图片仅存设备 IndexedDB，与账号桌面分区绑定，不写进云快照。 */
async function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('xtab-wallpapers', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('images')
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
/** 按当前账号分区读取已上传图片。 */
export async function getWallpaper(key: string): Promise<Blob | undefined> {
  const db = await database()
  try {
    return await new Promise((resolve, reject) => {
      const req = db.transaction('images').objectStore('images').get(key)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  } finally {
    db.close()
  }
}
/** 完成事务后才认为上传已持久化；只接受可解码的常见图片。 */
export async function setWallpaper(key: string, file?: File): Promise<void> {
  if (file) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024)
      throw Error('请选择不超过 8 MB 的 JPG、PNG 或 WebP 图片')
    const bitmap = await createImageBitmap(file)
    bitmap.close()
  }
  const db = await database()
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('images', 'readwrite')
      if (file) tx.objectStore('images').put(file, key)
      else tx.objectStore('images').delete(key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}
