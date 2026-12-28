const FILES=["MODEL-NOTICE.txt","THIRD-PARTY.txt","assets/LedgerPage-CyN-wDpd.css","assets/LedgerPage-DWyKTwIw.js","assets/Toolkit-FBDHTuOR.js","assets/Voice-CooWyTL-.js","assets/attachments-CTc3xSLN.js","assets/dist-BJJ2bh8x.js","assets/index-B_zW2fSJ.css","assets/index-Co3NYurF.js","assets/jsQR-Bv8ppxDh.js","assets/multimodal-lMnz19G0.js","assets/phoneWire-Dyl7X7pa.js","assets/receipt-text-BNqyWlmX.js","assets/workbook-B__j6d7D.js","icons/friend.svg","icons/icon-180.png","icons/icon-192.png","icons/icon-512.png","icons/mark.svg","index.html","manifest.webmanifest","words.bin"], VERSION="008083f9e2f911abc4";
// 只缓存清单内的应用静态文件，不缓存对话、模型或账本请求。
const root = self.registration.scope
const prefix = 'mewpa:' + root + ':'
const key = prefix + VERSION
const assets = FILES.map((p) => new URL(p, root).href)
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
      const old = (await caches.keys()).filter((k) => k.startsWith(prefix) && k !== key)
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
  if (!assets.includes(url)) return
  event.respondWith(
    caches
      .open(key)
      .then((cache) => cache.match(url))
      .then((r) => r || fetch(request)),
  )
})
