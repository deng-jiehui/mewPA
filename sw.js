const FILES=["MODEL-NOTICE.txt","THIRD-PARTY.txt","assets/FileCards-Bo1ikRwH.js","assets/LedgerPage-DwTIBTyB.js","assets/LedgerPage-faVnOgLy.css","assets/Personal-4huEF58g.js","assets/Toolkit-BxqgqBD9.js","assets/Voice-DnnB-IxS.js","assets/attachments-9ZMEcF3R.js","assets/browser-nyiMVByh.js","assets/dist-BJJ2bh8x.js","assets/file-spreadsheet-qVDUQyMK.js","assets/file-text-DNsdduED.js","assets/index-CGmd8amj.js","assets/index-DJcgEDhA.css","assets/jsQR-h-svXzOB.js","assets/multimodal-IsyZypCl.js","assets/officeText-BRNfdpkj.js","assets/pdf-pPdmvgLj.js","assets/pdf.worker.min-B5Yc7dP4.mjs","assets/pdf.worker.min-KjUCs6t_.js","assets/pdfText-bIWeZoHF.js","assets/phoneWire-DASuUDHh.js","assets/receipt-text-CvvING4k.js","assets/remember-BzKWYjHS.js","assets/workbook-CDoKOvwa.js","icons/friend.svg","icons/icon-180.png","icons/icon-192.png","icons/icon-512.png","icons/mark.svg","index.html","manifest.webmanifest","pdf-cmaps.bin","words.bin"], VERSION="31521fc8ec62c53098";
// 只缓存清单内的应用静态文件，不缓存对话、模型或账本请求。
const root = self.registration.scope
const prefix = 'mewpa:' + root + ':'
const key = prefix + VERSION
const assets = FILES.map((p) => new URL(p, root).href)
const previousModules = 'mewpa-modules:' + root
function modulePath(url) {
  return (
    url.startsWith(root) &&
    /^assets\/[a-zA-Z0-9][\w.-]*-[\w-]{8}\.(?:m?js|css)$/.test(url.slice(root.length))
  )
}

// 已打开的旧页面可能尚未加载加号菜单。保留上一版带内容哈希的代码和样式，切换版本时不刷新草稿。
async function keepModules(version) {
  const old = await caches.open(version)
  const requests = (await old.keys()).filter((r) => modulePath(r.url) && !assets.includes(r.url))
  if (!requests.length) return
  const target = await caches.open(previousModules)
  for (const request of requests) {
    const response = await old.match(request)
    if (response) await target.put(request, response)
  }
}
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(key)
      .then((cache) => cache.addAll(assets.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  )
})
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      const old = keys.filter((k) => k.startsWith(prefix) && k !== key)
      if (keys.includes(previousModules)) await caches.delete(previousModules)
      if (old.length) {
        const opened = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
        if (opened.some((tab) => tab.url.startsWith(root))) {
          try {
            await keepModules(old[old.length - 1])
          } catch {
            /* 存储空间不足时优先保留已安装的新版本。 */
          }
        }
      }
      await Promise.all(old.map((k) => caches.delete(k)))
      await self.clients.claim()
      if (!old.length) return
      // 旧版首页不能识别配对链接。仅更新该页面，避免刷新其他标签中的草稿。
      const tabs = await self.clients.matchAll({ type: 'window' })
      for (const tab of tabs) {
        if (!tab.url.startsWith(root + '#')) continue
        const hash = new URL(tab.url).hash
        if (
          !/^#(?:connect|pair)=[a-z0-9-]+\.(?:tunnelmole\.net|trycloudflare\.com)\.mew_i1_[\w-]{43}$/.test(
            hash,
          )
        )
          continue
        void tab.navigate(root + 'index.html' + hash).catch(() => {})
      }
    })(),
  )
})
self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET' || !request.url.startsWith(root)) return
  const url = request.mode === 'navigate' ? new URL('index.html', root).href : request.url
  const current = assets.includes(url)
  if (!current && !modulePath(url)) return
  event.respondWith(
    caches
      .open(current ? key : previousModules)
      .then((cache) => cache.match(url))
      .then((r) => r || fetch(request)),
  )
})
