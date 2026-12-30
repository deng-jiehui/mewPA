const FILES=["MODEL-NOTICE.txt","THIRD-PARTY.txt","assets/contextPlan-BCoqx0-B.js","assets/dist-BJJ2bh8x.js","assets/fileAgent-Sa161H8z.js","assets/index-CGRxVlsD.css","assets/index-DzPDvmb7.js","assets/jsQR-DwXaMNpD.js","assets/officeText-BUsrU7MK.js","assets/pdf-pPdmvgLj.js","assets/pdf.worker.min-B5Yc7dP4.mjs","assets/pdf.worker.min-KjUCs6t_.js","assets/pdfText-CYM9eFDJ.js","assets/phoneWire-oFwiHbnM.js","assets/preload-helper-Tajvzt7p.js","assets/react-D4j8zQAA.js","assets/remember-Cv92wfZ0.js","assets/rolldown-runtime-Dl_DZoUm.js","assets/workbook-DR-DSQrJ.js","icons/friend.svg","icons/icon-180.png","icons/icon-192.png","icons/icon-512.png","icons/mark.svg","index.html","manifest.webmanifest","pdf-cmaps.bin","synsets.txt","words.bin","release.txt"], VERSION="bc47fcfb596685a421", RELEASE="1.9.1", INTEGRITY={"MODEL-NOTICE.txt":"sha256-W7U655VHI03KQG+4cB6lD1ga+U3jwVdPzljrcBczhuw=","THIRD-PARTY.txt":"sha256-grD3t3sv2iLupxa8n0mo7iP++Ye5byeRZTMVbei+YOg=","assets/contextPlan-BCoqx0-B.js":"sha256-sIATaPAPPKYNSndZs2fhuKhOAMjDMp9WSdyXGDkXvtU=","assets/dist-BJJ2bh8x.js":"sha256-a/Uur9z+L18eo1wkfGGRRKuG1ETgWhI9U9CxsUEyhZ4=","assets/fileAgent-Sa161H8z.js":"sha256-23a6AzCbNqy1t0+b24ed9OCPUgDLb/CewIe1Dh/IYJs=","assets/index-CGRxVlsD.css":"sha256-qmlshYcaDx05UUZt/0JaxF1SrGIYvGVyL/zK49yBPP4=","assets/index-DzPDvmb7.js":"sha256-UOFjk4EP0MVKUlIygEHfx8tCtapyP9nhsmetmw37RsM=","assets/jsQR-DwXaMNpD.js":"sha256-ZhrHy9vrFC8g8tzDdce6/dDHojQgxZw9X7aq7SQGdnw=","assets/officeText-BUsrU7MK.js":"sha256-y6NnRgTCHGvTwadnkGtb2oGyWdCMWAIHTHX2GJ7f0zc=","assets/pdf-pPdmvgLj.js":"sha256-eA4+oOQcnYfepz02n1cXR4auxVCsDjqdlr2vTlsOJr0=","assets/pdf.worker.min-B5Yc7dP4.mjs":"sha256-tMg1Pe0NiNLiAJV0op604MP/fpQuzfUe9fcVZqlmfzE=","assets/pdf.worker.min-KjUCs6t_.js":"sha256-iE3Tjko6vAwBxu/SSV/Rd/bPOmhlA+aa6JwkguZDDrE=","assets/pdfText-CYM9eFDJ.js":"sha256-/53zkRrVOYtqk2cNsyPfB2Arb5xck3PTwC+Bnn4n3RY=","assets/phoneWire-oFwiHbnM.js":"sha256-uD1wWYO6FkpUIh5eTLBpD1Bbch+kqStZIYdcP+onMFM=","assets/preload-helper-Tajvzt7p.js":"sha256-iYBujGHf/ZRgfOUS9IG/Ldmwp4LJXUPBbEg4IXeUdo0=","assets/react-D4j8zQAA.js":"sha256-sEgNF17GHRhlDi56vvS+L39I6R4jwSlgEl4f9INlJfU=","assets/remember-Cv92wfZ0.js":"sha256-0VYS9OM2sfyiSLNqnLbHtoII70QNTUdl7rWCHQieOds=","assets/rolldown-runtime-Dl_DZoUm.js":"sha256-ehwDRrEUI8ONy8gJydWOj+Tslym1SFpoukO4O8v/Cok=","assets/workbook-DR-DSQrJ.js":"sha256-YR8rhYfWmy5HhqqS7Iw0PGOdMu8LU1ePB/4Lcfi6VfE=","icons/friend.svg":"sha256-BTcEHw5RcQs2FZ9E0zMyGm2jE7C/lzXDLkHdQ2LcqME=","icons/icon-180.png":"sha256-vl02J9rPiABOFkpya1+5F2zrhflUNEgvXQKx7/SgB7w=","icons/icon-192.png":"sha256-xgWmgwy4wkfgLBBKRPQRhg+oF0JkBijJZe1M8FMI7w4=","icons/icon-512.png":"sha256-yse6PiFdbN0AFtLVuYQvOhVsxVfFZfCR3XOmSqoWFN8=","icons/mark.svg":"sha256-zN8qP0ZpYrYgHOQDKS5TXl95Qz+Qk3D5VpCfBd/C0BU=","index.html":"sha256-A24snH2J4gPeQ+uD02ANfgBGYeX0xPhMYn5TOTYLSro=","manifest.webmanifest":"sha256-Af0XuZbBfkaqJaepKOC/WTYSr+FTH+eMPRlWt4kyUyE=","pdf-cmaps.bin":"sha256-Tehzd7+Bux20nqYJ06eQsybunVPxXGj2KctynkmS5UQ=","synsets.txt":"sha256-ZhxQUKh3b+eZqcg1a14D3bABDe1Sp4os7mAPG0k1W58=","words.bin":"sha256-poYWS9WjJZeRxbvzDEdIv4p4fxA9OEIGeggUDit5GCs=","release.txt":"sha256-Y9CiDiPvYt+XmnWIIhoThWVU04z+VjOGlHPLM2mYX2E="};
// 只缓存清单内的应用静态文件，不缓存对话、模型或账本请求。
const root = self.registration.scope
const prefix = 'mewpa:' + root + ':'
const key = prefix + VERSION
const assets = FILES.map((p) => new URL(p, root).href)
const previousModules = 'mewpa-modules:' + root
function reportVersion(client) {
  if (client?.url?.startsWith(root) && typeof client.postMessage === 'function')
    client.postMessage({
      type: 'mew-version',
      build: VERSION,
      version: typeof RELEASE === 'string' ? RELEASE : '',
    })
}
self.addEventListener('message', (event) => {
  if (event.data?.type === 'mew-version') reportVersion(event.source)
})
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
      .then((cache) =>
        cache.addAll(
          assets.map(
            (url) =>
              new Request(url, {
                cache: 'reload',
                integrity: typeof INTEGRITY === 'undefined' ? '' : INTEGRITY[url.slice(root.length)],
              }),
          ),
        ),
      )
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
      for (const page of await self.clients.matchAll({ type: 'window' })) reportVersion(page)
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
