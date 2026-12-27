import { nativeLedger } from '../ledger/android-bridge'

export async function saveDocument(filename: string, data: string, mime: string) {
  if (nativeLedger.available) {
    await nativeLedger.exportFile(filename, data, mime)
    return
  }
  const url = URL.createObjectURL(new Blob([data], { type: mime + ';charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
