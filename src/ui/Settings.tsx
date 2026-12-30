import { feedList } from '../core/feeds'
import { useEffect, useState } from 'react'
import { Check, Cpu, Radio, LockKeyhole, Trash2 } from 'lucide-react'
import { trustedEndpoint } from '../core/http'
import { testModel, validateModel } from '../core/model'
import { Toggle, Header, Sheet, errorMessage, type Screen } from './kit'

import { Transfer } from './Transfer'
import { ComputerPanel } from './Pairing'
import type { RelaySession } from '../core/relay'
import type { AppUpdate } from './useUpdate'

export interface Keys {
  boundTo?: string
  modelKey: string
  searchKey: string
}
interface Props extends Screen {
  update: AppUpdate
  deferUpdate: boolean
  beforeApply: () => void
  relay?: RelaySession
  pairingState: import('./useConnection').PairedDevice
  openPair: () => void
  disconnect: () => void
  keys: Keys
  saveKeys: (s: Keys) => void
  close: () => void
  clearSession: () => void
  reset: () => Promise<void>
}
export function Settings({
  update,
  deferUpdate,
  beforeApply,
  v,
  change,
  toast,
  keys,
  saveKeys,
  close,
  clearSession,
  reset,
  relay,
  pairingState,
  openPair,
  disconnect,
}: Props) {
  useEffect(() => {
    const background = document.querySelectorAll<HTMLElement>(
      '.shell > :not(.subscreen, dialog, .toast, [inert])',
    )
    background.forEach((node) => (node.inert = true))
    return () => background.forEach((node) => (node.inert = false))
  }, [])
  const [form, setForm] = useState({ ...v.settings })
  const [feeds, setFeeds] = useState((v.settings.newsFeeds || []).join('\n'))
  const [secret, setSecret] = useState({ ...keys })
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState('')
  const [confirm, setConfirm] = useState<'all' | 'history'>()
  const dirty =
    JSON.stringify(form) !== JSON.stringify(v.settings) ||
    feeds !== (v.settings.newsFeeds || []).join('\n') ||
    secret.modelKey !== keys.modelKey ||
    secret.searchKey !== keys.searchKey
  const later = update.phase === 'ready' && (deferUpdate || dirty)
  const release = (update.version || '1.9.1').replace(/\.0-preview\.1$/, ' 预览版')
  const set = (patch: Partial<typeof form>) => {
    setForm((v) => ({ ...v, ...patch }))
    setResult('')
  }
  async function save() {
    try {
      const clean = {
        ...form,
        nickname: form.nickname.trim().slice(0, 16),
        model: form.model.trim(),
        endpoint: form.endpoint.trim(),
        indexUrl: form.indexUrl.trim(),
        newsFeeds: feedList(feeds),
      }
      if (clean.useModel) validateModel(clean)
      if (clean.endpoint) clean.endpoint = trustedEndpoint(clean.endpoint)
      if (clean.indexUrl || clean.search === 'searxng') clean.indexUrl = trustedEndpoint(clean.indexUrl)
      if (!relay && clean.search === 'tavily' && !secret.searchKey.trim())
        throw Error('请提供本次使用的 Tavily 密钥')
      if (
        await change((s) => {
          s.settings = clean
        })
      ) {
        if (!relay)
          saveKeys({
            boundTo: clean.endpoint,
            modelKey: clean.useModel ? secret.modelKey.trim() : '',
            searchKey: clean.search === 'tavily' ? secret.searchKey.trim() : '',
          })
        if (clean.history !== v.settings.history) clearSession()
        toast('已更新设置')
        close()
      }
    } catch (e) {
      toast(errorMessage(e))
      setResult(errorMessage(e))
    }
  }
  async function test() {
    setResult('')
    setTesting(true)
    try {
      await testModel(form, secret)
      setResult('模型可以正常回答')
    } catch (e) {
      setResult('连接失败')
    } finally {
      setTesting(false)
    }
  }
  return (
    <div className="subscreen">
      <Header close={close} title="设置">
        <button className="text-btn" onClick={save} disabled={testing}>
          <Check size={18} />
          保存
        </button>
      </Header>
      <div className="page body-pad">
        <div className="panel">
          <label className="form-line">
            我的称呼
            <input
              autoComplete="off"
              value={form.nickname}
              placeholder="昵称"
              maxLength={16}
              onChange={(e) => set({ nickname: e.target.value })}
            />
          </label>
        </div>
        <h3 className="section-title">
          <Cpu size={17} />
          对话模型
        </h3>
        <ComputerPanel state={pairingState} relay={relay} open={openPair} disconnect={disconnect} />
        {!relay && !pairingState.remembered && (
          <div className="panel">
            <Toggle
              label="连接语言模型"
              checked={form.useModel}
              onChange={(useModel) => set({ useModel })}
            />
            {form.useModel && (
              <>
                <label className="form-line">
                  兼容接口地址
                  <input
                    autoCapitalize="none"
                    placeholder="https://你的服务/v1"
                    autoComplete="off"
                    inputMode="url"
                    value={form.endpoint}
                    onChange={(e) => {
                      set({ endpoint: e.target.value })
                      setSecret((s) => ({ ...s, modelKey: '' }))
                    }}
                  />
                </label>
                <label className="form-line">
                  模型名
                  <input
                    autoComplete="off"
                    autoCapitalize="none"
                    placeholder="模型名称"
                    value={form.model}
                    onChange={(e) => set({ model: e.target.value })}
                  />
                </label>
                <label className="form-line">
                  API 密钥 · 仅本次会话
                  <input
                    type="password"
                    name="session-model"
                    autoComplete="new-password"
                    placeholder="密钥"
                    value={secret.modelKey}
                    onChange={(e) => {
                      setResult('')
                      setSecret((s) => ({ ...s, modelKey: e.target.value }))
                    }}
                  />
                </label>
                <Toggle
                  label="附件使用 Responses 工具调用"
                  checked={!!form.fileTools}
                  onChange={(fileTools) => set({ fileTools })}
                />
                <Toggle
                  label="允许模型使用相关记忆"
                  checked={form.allowRecallToModel}
                  onChange={(allowRecallToModel) => set({ allowRecallToModel })}
                />
                <button className="soft-btn" disabled={testing} onClick={test}>
                  {testing ? '连接中…' : '测试连接'}
                </button>
              </>
            )}
          </div>
        )}
        {result && (
          <p role="status" className="notice">
            {result}
          </p>
        )}
        <h3 className="section-title">
          <Radio size={17} />
          联网搜索
        </h3>
        <div className="panel">
          <Toggle label="自动联网" checked={form.autoWeb} onChange={(autoWeb) => set({ autoWeb })} />
          {!relay && (
            <>
              <label className="form-line">
                网页索引
                <select
                  value={form.search}
                  onChange={(e) => set({ search: e.target.value as typeof form.search })}
                >
                  <option value="public">公开索引 · Mwmbl</option>
                  <option value="searxng">自建 SearXNG</option>
                  <option value="tavily">Tavily</option>
                </select>
              </label>
              {form.search === 'searxng' && (
                <label className="form-line">
                  索引根地址
                  <input
                    placeholder="https://你的搜索站点"
                    inputMode="url"
                    autoCapitalize="none"
                    autoComplete="off"
                    value={form.indexUrl}
                    onChange={(e) => set({ indexUrl: e.target.value })}
                  />
                </label>
              )}
              {form.search === 'tavily' && (
                <label className="form-line">
                  Tavily 密钥 · 仅本次会话
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={secret.searchKey}
                    onChange={(e) => setSecret((s) => ({ ...s, searchKey: e.target.value }))}
                  />
                </label>
              )}
              <details className="extra">
                <summary>自选新闻订阅</summary>
                <label className="form-line">
                  RSS / Atom · 最多 3 个
                  <textarea
                    value={feeds}
                    onChange={(e) => setFeeds(e.target.value)}
                    placeholder="https://example.org/feed.xml"
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                </label>
              </details>
            </>
          )}
        </div>
        <h3 className="section-title">
          <LockKeyhole size={17} />
          本机隐私
        </h3>
        <div className="panel">
          <Toggle label="保留对话记录" checked={form.history} onChange={(history) => set({ history })} />
          <p className="fine">开启后，附件随对话保存在本机。临时对话不保存。</p>
          <Transfer v={v} change={change} toast={toast} />
          <button className="line-link red" onClick={() => setConfirm('history')}>
            清空对话记录
            <Trash2 size={17} />
          </button>
          <button className="line-link red" onClick={() => setConfirm('all')}>
            抹除所有本机数据
            <Trash2 size={17} />
          </button>
        </div>
        <div className="app-version">
          <small>
            mewPA · {release}
            {update.offered && ' → ' + update.offered.replace(/-preview\./, ' p')}
          </small>
          <button
            type="button"
            className="text-btn"
            disabled={
              testing ||
              later ||
              update.phase === 'checking' ||
              update.phase === 'applying' ||
              update.phase === 'unavailable'
            }
            onClick={() => {
              if (update.phase === 'ready') beforeApply()
              void update.activate()
            }}
          >
            {later ? '下次打开生效' : update.label}
          </button>
        </div>

        <button className="primary" onClick={save} disabled={testing}>
          保存设置
        </button>
      </div>
      {confirm && (
        <Sheet title="确认清除？" onClose={() => setConfirm(undefined)}>
          <p>{confirm === 'all' ? '账本、记忆、对话和附件将永久删除。' : '将清空对话、附件和归档。'}</p>
          <button
            className="primary danger"
            onClick={async () => {
              if (confirm === 'all') {
                await reset()
              } else if (
                await change((s) => {
                  s.chats = []
                })
              ) {
                clearSession()
                toast('对话已清空')
                close()
              }
              setConfirm(undefined)
            }}
          >
            确认删除
          </button>
        </Sheet>
      )}
    </div>
  )
}
