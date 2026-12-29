import { createRoot } from 'react-dom/client'
import { App } from './App'
import { loadSynsets } from './core/synsets'
import { loadEncoder } from './core/semantic'
import { openVault } from './core/vault'
import { nativeLedger } from './ledger/android-bridge'

if (nativeLedger.available) document.documentElement.dataset.shell = 'android'
const anchor = document.getElementById('root')!
async function boot() {
  const viewport = window.visualViewport
  const fit = () => {
    if (viewport && viewport.scale === 1)
      document.documentElement.style.setProperty('--phone-height', viewport.height + 'px')
  }
  fit()
  viewport?.addEventListener('resize', fit)
  const db = await openVault()
  for (const load of [loadEncoder, loadSynsets]) {
    void load()
      .then(() => window.dispatchEvent(new Event('mew-vectors')))
      .catch(() => {})
  }
  const initial = await db.load()
  createRoot(anchor).render(<App db={db} initial={initial} />)
  if (import.meta.env.PROD && !nativeLedger.available && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {})
  }
}
boot().catch(() => {
  anchor.textContent = '无法打开本机资料库，请确认允许使用浏览器网站存储，然后刷新。'
})
