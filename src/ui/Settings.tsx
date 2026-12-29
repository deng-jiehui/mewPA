import { feedList } from '../core/feeds'
import { useEffect, useState } from 'react'
import {
  ShieldCheck,
  Check,
  CircleHelp,
  Cpu,
  Radio,
  LockKeyhole,
  Trash2,
  ChevronDown,
} from 'lucide-react'
import { trustedEndpoint } from '../core/http'
import { testModel, validateModel } from '../core/model'
import { nativeLedger } from '../ledger/android-bridge'
import { Toggle, Header, Sheet, errorMessage, type Screen } from './kit'

import { Transfer } from './Transfer'
import { ComputerPanel } from './Pairing'
import type { RelaySession } from '../core/relay'

export interface Keys {
  boundTo?: string
  modelKey: string
  searchKey: string
}
interface Props extends Screen {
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
      setResult('连接未成功。请检查接口、跨域权限、模型名和密钥。')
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
              placeholder="只在本机问候时显示"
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
              hint="不连接也可使用记忆、网页检索和月簿"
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
                    placeholder="填写服务提供的模型标识"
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
                    placeholder="免密接口可留空"
                    value={secret.modelKey}
                    onChange={(e) => {
                      setResult('')
                      setSecret((s) => ({ ...s, modelKey: e.target.value }))
                    }}
                  />
                </label>
                <Toggle
                  label="允许模型使用相关记忆"
                  hint="仅非联网对话会发送检索到的记忆。关闭后仍可本机查阅。"
                  checked={form.allowRecallToModel}
                  onChange={(allowRecallToModel) => set({ allowRecallToModel })}
                />
                <p className="fine">
                  开启后，当前问题及本会话的近期问答、早期摘要和相关片段会发给模型。联网回答会附上本轮网页摘录。请使用可信的
                  HTTPS 接口。服务商可能计费。
                </p>
                <button className="soft-btn" disabled={testing} onClick={test}>
                  {testing ? '连接中…' : '发送一条测试消息'}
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
          <Toggle
            label="自动判断是否联网"
            hint="公开事实和时效问题可向搜索源提交关键词，个人问题可在输入框选「仅本机」。"
            checked={form.autoWeb}
            onChange={(autoWeb) => set({ autoWeb })}
          />
          {relay ? (
            <p className="fine">电脑检索公开资料。手机可直接补查词典或城市天气，不附带对话和密钥。</p>
          ) : (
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
                  RSS 或 Atom · 每行一个，最多 3 个
                  <textarea
                    value={feeds}
                    onChange={(e) => setFeeds(e.target.value)}
                    placeholder="https://example.org/feed.xml"
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                </label>
                <small>仅在查新闻时读取允许跨域的公开 HTTPS 源。订阅站点不会收到你的搜索词。</small>
              </details>
              <p className="fine">
                按主题还会并发查询中英文百科、维基新闻、中新网、NASA、Spaceflight News、Crossref 或
                DataCite。深搜会拆分问题，最多 8
                次请求。索引可用性取决于网络和跨域设置。付费源可能按请求收费。
              </p>
            </>
          )}
        </div>
        <h3 className="section-title">
          <LockKeyhole size={17} />
          本机隐私
        </h3>
        <div className="panel">
          <Toggle
            label="保留对话记录"
            hint="每个会话显示最近 120 轮。更早的内容在手机上分层压缩，容量有限。清空会话会删除相应归档，关闭记录后只在当前页面衔接。"
            checked={form.history}
            onChange={(history) => set({ history })}
          />
          <p className="fine">
            本机数据保存在此应用的存储空间，未提供云同步或额外的数据库加密。清除网站数据或卸载可能导致丢失，请先在月簿备份。
          </p>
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
        <div className="panel guide">
          <h3>
            <ShieldCheck size={17} />
            mewPA · 1.7 预览版
          </h3>
          <p>
            {nativeLedger.available
              ? '安卓安装版可在月簿内开启支付通知识别。'
              : '在安卓 Chrome 中选择「安装应用」，或在 iPhone Safari 的分享菜单中选择「添加到主屏幕」。需要 HTTPS 站点。'}
          </p>
          <details>
            <summary>
              <CircleHelp size={15} />
              数据与能力边界
              <ChevronDown size={15} />
            </summary>
            <p>
              月簿修改需要手动确认。所选图片会交给模型，已有账目不会随图发送。账户密钥不会写入资料库，刷新后需重填。搜索摘录来自外部网页，关键事实请打开原文核对。对话可生成账目草稿，确认后才保存。日程与消息在系统应用完成，mewPA
              不会自动发送或付款。
            </p>
          </details>
        </div>

        <button className="primary" onClick={save} disabled={testing}>
          保存设置
        </button>
      </div>
      {confirm && (
        <Sheet title="确认清除？" onClose={() => setConfirm(undefined)}>
          <p>
            {confirm === 'all'
              ? '将永久删除这个设备中的账本、通知缓冲、记忆、对话、习惯和设置。不会删除导出文件。通知授权需另在系统设置中关闭。'
              : '删除所有本机对话。已确认的个人记忆、习惯和账本仍会保留。'}
          </p>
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
