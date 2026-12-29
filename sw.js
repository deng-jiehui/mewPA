const FILES=["MODEL-NOTICE.txt","THIRD-PARTY.txt","assets/LedgerPage-DKtLLZu3.js","assets/LedgerPage-faVnOgLy.css","assets/Personal-BIksX1gs.js","assets/Toolkit-vBhQRZ7N.js","assets/Voice-COmJej3f.js","assets/attachments-Cy_iU7Jj.js","assets/dist-BJJ2bh8x.js","assets/index-Bqzc6g8p.css","assets/index-CPkZ8UCC.js","assets/jsQR-CADZmBfT.js","assets/multimodal-DsN0UXhO.js","assets/phoneWire-DrXh2-cg.js","assets/receipt-text-CZyf42Xd.js","assets/remember-C4xqNC4u.js","assets/workbook-B__j6d7D.js","icons/friend.svg","icons/icon-180.png","icons/icon-192.png","icons/icon-512.png","icons/mark.svg","index.html","manifest.webmanifest","words.bin"], VERSION="55e1360ddde7eeada2";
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
