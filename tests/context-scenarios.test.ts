import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fresh, type Chat } from '../src/core/state'
import { contextCase } from './context-cases'
import { installEncoder } from '../src/core/semantic'
import { runAgent, commitResult, type Session } from '../src/core/agent'
import { rememberInChat } from '../src/core/context'

test('长对话回归只验证模型实际收到的证据、边界和压缩，不冒充模型答题分数', async (t) => {
  await installEncoder(new Uint8Array(readFileSync('public/words.bin')))
  for (let i = 0; i < 4; i++)
    await t.test(
      ['早期多项约束', '120 轮以外的助手决定', '新旧值与缺失字段', '临时会话中的图片描述'][i],
      async () => {
        const { rounds, question, expected } = contextCase(i)
        const v = fresh(),
          temporary = i === 3,
          start = 1798400000000
        Object.assign(v.settings, {
          useModel: true,
          model: 'demo',
          endpoint: 'https://demo.invalid/v1',
          autoWeb: false,
        })
        const liveChat: Chat = { id: 'only', turns: [], at: start }
        let request: any,
          index = 0
        const session: Session = {
          chat: liveChat.id,
          ledger: async () => null,
          liveChat,
          temporary,
          fetcher: async (url, init) => {
            assert.equal(url, 'https://demo.invalid/v1/chat/completions')
            const data = JSON.parse(String(init?.body))
            assert.ok(data.messages.length <= 10)
            assert.ok(
              data.messages.every(
                (m: { content: unknown }) => typeof m.content !== 'string' || m.content.length <= 16000,
              ),
            )
            assert.ok(Buffer.byteLength(String(init?.body)) <= 65536)
            request = data
            return Response.json({
              choices: [{ message: { content: rounds[index]?.a || '未提供|未提供|未提供' } }],
            })
          },
        }
        const picture =
          'data:image/jpeg;base64,' +
          Buffer.from([255, 216, 255, 224, ...new Uint8Array(1000), 255, 217]).toString('base64')
        for (const row of rounds) {
          const r = await runAgent(v, row.q, {
            ...session,
            now: start + index * 1000,
            ...(temporary && index === 0 ? { pictures: [picture] } : {}),
          })
          assert.equal(r.turn.trace.method, 'model')
          commitResult(v, liveChat.id, r)
          rememberInChat(liveChat, r.turn, temporary)
          index++
        }
        const final = await runAgent(structuredClone(v), question, {
          ...session,
          now: start + index * 1000,
        })
        const raw = JSON.stringify(request).replaceAll(' ', '')
        assert.ok(final.turn.trace.context?.summarized)
        assert.doesNotMatch(raw, /data:image|base64|mew_[is]1_/)
        for (const accepted of expected.filter((value) => value !== '未提供'))
          assert.ok(raw.includes(accepted), accepted)
        if (i === 1) assert.ok(final.turn.trace.context.archived > 0)
        if (i === 3) {
          assert.equal(v.chats.length, 0)
          assert.equal(final.turn.trace.method, 'recall')
          assert.match(request.messages.at(-1).content, /WAVE-602/)
          for (const token of expected) assert.ok(final.turn.answer.includes(token))
        }
      },
    )
})
