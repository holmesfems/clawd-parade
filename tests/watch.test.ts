// 見回りが止まらないこと：仲間のターン、読み損ね、途中で壊れた store、進んでいた時計のあと

import { expect, test } from 'claude-code/testing'

import { writeBackup } from '../hooks/backup'
import { isDue } from '../hooks/game'
import { BACKUP_DIR, STORE_FILE, boot, completeTurn, endSession, mountBand, mountTouchBand, petLeader, spawnFriend, startSession, textOf, veteran } from './helpers'

const NOW = Date.UTC(2027, 0, 1, 12, 0)
const HOUR = 3_600_000

type Saved = { hearts: number; earned: number }
const heartsOf = (held: Map<string, unknown>) => Math.floor((held.get('game') as Saved).hearts)

test('仲間（サブエージェント）のターンが始まっても、主のターンの時間と仲間の数はそのまま', async ($, on) => {
  const { clock } = boot(on, { now: NOW, store: veteran() })
  await startSession($, 'desktop')
  await $.turn.start({ text: 'x', turnId: 't1' })
  await clock.advance(90_000)
  await spawnFriend($)
  await $.turn.start({ text: 'p', turnId: 't2', agentId: 'agent-1' })
  await clock.advance(1_000)
  expect(await textOf(await mountBand($, 'desktop'), /⏱ 1:31/)).toBeDefined()
  await completeTurn($, { turnId: 't2', agentId: 'agent-1' })
  await completeTurn($, { turnId: 't1', durationMs: 91_000 })
  await clock.advance(1_000)
  expect(await textOf(await mountBand($, 'desktop'), /1:31 でおわり · なかま 1匹がてつだったよ/)).toBeDefined()
})

test('主のターンが終わったあとに裏の仲間が働いても、お仕事中・許可待ちのままにならない', async ($, on) => {
  on('tool.call', async () => ({ result: {} }))
  const { clock, held } = boot(on, { now: NOW, store: veteran({ hearts: 1_000, earned: 1_000 }) })
  await startSession($, 'desktop')
  await $.turn.start({ text: 'x', turnId: 't1' })
  await spawnFriend($)
  await completeTurn($, { turnId: 't1' })
  await $.turn.start({ text: 'p', turnId: 't2', agentId: 'agent-1' })
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: {} })
  await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'agent-1' })
  await completeTurn($, { turnId: 't2', agentId: 'agent-1' })
  await clock.advance(60_000)
  expect(await textOf(await mountBand($, 'desktop'), /やってもいい？|おしごと中|カタカタ/)).toBeUndefined()
  // お仕事中のお給料（♡ 1/秒）も入らない
  await endSession($)
  expect(heartsOf(held)).toBe(1_000)
})

for (const key of ['game', 'pets', 'weatherRegion']) {
  test(`セッションの始めに ${key} を読み損ねても、次の見回りで読み直して、保存も続く`, async ($, on) => {
    let reads = 0
    on('store.get', { key }, async (_$, e, next) => (reads++ === 0 ? { deny: 'store is locked' } : next(e)))
    const { clock, held } = boot(on, { now: NOW, store: veteran({ hearts: 5_000, earned: 5_000 }, { pets: 10 }) })
    await startSession($, 'desktop')
    await clock.advance(1_200)
    const ui = await mountTouchBand($)
    expect(await textOf(ui, /♡ 5,000 /)).toBeDefined()
    await petLeader(ui, clock, 2)
    await clock.advance(6_000)
    expect(heartsOf(held)).toBe(5_002)
    expect(held.get('pets')).toBe(12)
  })
}

test('開いている途中で store が壊れたら、バックアップから直して知らせ、そのあとのぶんも保存する', async ($, on) => {
  const saved = veteran({ hearts: 5_000, earned: 5_000 }, { pets: 10 })
  const files = { [`${BACKUP_DIR}/2.json`]: writeBackup(1, NOW - 60_000, saved) }
  const { clock, held, toasts, disk } = boot(on, { now: NOW, store: saved, files })
  await startSession($, 'desktop')
  const ui = await mountTouchBand($)
  await petLeader(ui, clock, 2)
  disk.files.set(STORE_FILE, '\0'.repeat(400))
  held.clear()
  await clock.advance(10_000)
  await petLeader(ui, clock, 1)
  await endSession($)
  expect(toasts.filter(t => t.includes('バックアップから戻したよ'))).toHaveLength(1)
  expect(heartsOf(held)).toBe(5_003)
  expect(held.get('pets')).toBe(13)
})

test('放置収入：最後に払った時刻がずっと先でも（PC の時計が進んでいた）、追いつくまで待たずに払う', async ($, on) => {
  const { clock, held } = boot(on, { now: NOW, store: veteran({ levels: { stardust: 1 } }, { idlePaidAt: NOW + 9 * HOUR }) })
  await startSession($, 'desktop')
  await clock.advance(11_000)
  await endSession($)
  // 星のかけら Lv1 で 2/秒。はじめの 1 秒は時刻を直すだけ
  expect(heartsOf(held)).toBe(20)
})

test('isDue：時計が前にもどったら、追いつくまで待たない', () => {
  expect(isDue(1_000, 5_000, 5_999)).toBe(false)
  expect(isDue(1_000, 5_000, 6_000)).toBe(true)
  expect(isDue(9 * HOUR, 5_000, 1_000)).toBe(true)
})
