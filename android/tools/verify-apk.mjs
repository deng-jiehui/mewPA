import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { unzipSync } from 'fflate'

const apk = process.env.MEWPA_APK || 'android/release/mewPA-1.8.1-debug.apk'
const aapt = process.env.AAPT2
test('已签名的 Android 安装包包含实际应用全部静态资源，仅申请预期权限', () => {
  assert.ok(existsSync(apk), '请先构建 APK')
  const items = unzipSync(new Uint8Array(readFileSync(apk)))
  assert.equal(Buffer.from(items['classes.dex'].slice(0, 4)).toString(), 'dex\n')
  assert.ok(items['META-INF/MEWPA.RSA'])
  const files = readdirSync('dist', { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  for (const item of files) {
    const name = join(item.parentPath, item.name).replaceAll('\\', '/')
    assert.deepEqual(Buffer.from(items['assets/' + name.slice(5)] || []), readFileSync(name), name)
  }
  assert.ok(aapt, '需要 AAPT2')
  const badge = spawnSync(aapt, ['dump', 'badging', apk], { encoding: 'utf8' })
  assert.equal(badge.status, 0, badge.stderr)
  assert.match(badge.stdout, /package: name='cn\.mewpa\.mobile'/)
  assert.match(badge.stdout, /versionCode='10' versionName='1\.8\.1'/)
  assert.match(badge.stdout, /launchable-activity: name='cn\.mewpa\.mobile\.MainActivity'/)
  assert.match(badge.stdout, /uses-permission.*android\.permission\.INTERNET/)
  assert.match(badge.stdout, /uses-permission.*android\.permission\.CAMERA/)
  assert.doesNotMatch(
    badge.stdout,
    /uses-feature: name='android\.hardware\.camera(?:\.autofocus|\.any)?'/,
  )
  assert.doesNotMatch(
    badge.stdout,
    /uses-permission.*(?:READ_SMS|READ_CONTACTS|MANAGE_EXTERNAL_STORAGE|READ_MEDIA_IMAGES|READ_EXTERNAL_STORAGE|SEND_SMS|WRITE_CALENDAR|READ_CALENDAR|ACCESS_FINE_LOCATION|CALL_PHONE|READ_MEDIA_AUDIO)/,
  )
  assert.match(badge.stdout, /uses-permission.*android\.permission\.RECORD_AUDIO/)
  assert.doesNotMatch(badge.stdout, /uses-feature: name='android\.hardware\.microphone'/)
  const manifest = spawnSync(aapt, ['dump', 'xmltree', '--file', 'AndroidManifest.xml', apk], {
    encoding: 'utf8',
  })
  assert.equal(manifest.status, 0)
  assert.match(manifest.stdout, /android\.permission\.BIND_NOTIFICATION_LISTENER_SERVICE/)
  assert.match(manifest.stdout, /android:allowBackup\(.*?\)=false/)
  assert.match(manifest.stdout, /android:usesCleartextTraffic\(.*?\)=false/)
  assert.ok(items['assets/index.html'] && files.length > 3)
  assert.deepEqual(
    Buffer.from(items['res/raw/mewpa_update_key.txt']),
    readFileSync('android/app/src/main/res/raw/mewpa_update_key.txt'),
  )
  assert.ok(items['assets/release.txt']?.length > 0)
  assert.match(
    Buffer.from(items['assets/index.html']).toString('utf8'),
    /name="mewpa-build" content="[0-9a-f]{18}"/,
  )
  assert.ok(items['assets/synsets.txt']?.length > 0)
  assert.ok(items['assets/pdf-cmaps.bin']?.length > 0)
  assert.ok(Object.keys(items).some((n) => /^assets\/assets\/pdf\.worker\.min-[\w-]+\.mjs$/.test(n)))
  console.log('包内文件', files.length)
})
