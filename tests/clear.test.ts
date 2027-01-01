// /clear・/resume・/branch のあと（#78）。$.state は初期値に戻るのに session.start は来ないので、セーブを読み込み直す

import { expect, test } from 'claude-code/testing'

import { writeBackup } from '../hooks/backup'
import { BACKUP_DIR, STORE_FILE, boot, endSession, mountTouchBand, ownState, petLeader, runParade, startSession, swapSession, textOf, veteran } from './helpers'
import type { Engine } from 'claude-code/testing'

const NOW = Date.UTC(2027, 0, 1, 12, 0)
const NUL = '\0'.repeat(400)

type Saved = { hearts: number; earned: number }
// 連続でなでると ♡ に端数がつくので、切り捨てて見る
const heartsOf = (held: Map<string, unknown>) => Math.floor((held.get('game') as Saved).hearts)
// 帯の ♡ の行
const heartsLine = async ($: Engine) => textOf(await mountTouchBand($), /♡ [\d,.万]+ ·/)

for (const source of ['clear', 'resume', 'fork'] as const) {
  test(`${source}：♡・なでた回数が戻り、そのあとなでたぶんも保存される`, async ($, on) => {
    const state = ownState(on)
    const { clock, held, toasts } = boot(on, { now: NOW, store: veteran({ hearts: 5_000, earned: 9_000 }, { pets: 77, character: 'neko' }) })
    await startSession($, 'desktop')
    await clock.advance(1_000)

    await swapSession($, state, source)
    expect(await heartsLine($)).toContain('♡ 5,000 ')
    await petLeader(await mountTouchBand($), clock, 3)
    await clock.advance(6_000)
    expect(heartsOf(held)).toBe(5_003)
    expect(held.get('pets')).toBe(80)
    expect(held.get('character')).toBe('neko')
    // もう取った実績は、もう一度出ない
    expect(toasts).toEqual([])

    await endSession($)
    expect(heartsOf(held)).toBe(5_003)
  })
}

test('/clear を続けても、ほかのセッションの ♡ が増えていても、二重に足さない', async ($, on) => {
  const state = ownState(on)
  const { clock, held } = boot(on, { now: NOW, store: veteran({ hearts: 5_000, earned: 5_000 }, { pets: 10 }) })
  await startSession($, 'desktop')
  for (let i = 1; i <= 3; i++) {
    await petLeader(await mountTouchBand($), clock, 1)
    // 別のセッションが 100 ♡ 稼いだ
    const game = held.get('game') as Saved
    held.set('game', { ...game, hearts: game.hearts + 100, earned: game.earned + 100 })
    await swapSession($, state)
    await clock.advance(6_000)
  }
  expect(heartsOf(held)).toBe(5_303)
  expect(held.get('pets')).toBe(13)
  expect(await heartsLine($)).toContain('♡ 5,303 ')
})

test('classic.SessionStart が来なくても、1 秒の見回りで読み込み直す', async ($, on) => {
  const state = ownState(on)
  const { clock, held } = boot(on, { now: NOW, store: veteran({ hearts: 5_000, earned: 5_000 }, { pets: 10 }) })
  await startSession($, 'desktop')
  await clock.advance(1_000)
  state.reset()
  expect(await heartsLine($)).toContain('♡ 0 ')
  await clock.advance(1_200)
  expect(await heartsLine($)).toContain('♡ 5,000 ')
  await petLeader(await mountTouchBand($), clock, 2)
  await clock.advance(6_000)
  expect(heartsOf(held)).toBe(5_002)
  expect(held.get('pets')).toBe(12)
})

test('$.state が戻っていないとき（起動したときの --resume）は、セッションのぶんをそのまま使う', async ($, on) => {
  ownState(on)
  const { clock, held } = boot(on, { now: NOW, store: veteran({ hearts: 5_000, earned: 5_000 }, { pets: 10 }) })
  await startSession($, 'desktop')
  await petLeader(await mountTouchBand($), clock, 2)
  await $.classic.SessionStart({ source: 'resume' })
  expect(await heartsLine($)).toContain('♡ 5,002 ')
  await clock.advance(6_000)
  expect(heartsOf(held)).toBe(5_002)
  expect(held.get('pets')).toBe(12)
})

test('保存の途中で $.state が戻っても、♡ は二重にならず、消えもしない', async ($, on) => {
  const state = ownState(on)
  const { clock, held, afterSet } = boot(on, { now: NOW, store: veteran({ hearts: 5_000, earned: 5_000 }, { pets: 10 }) })
  await startSession($, 'desktop')

  // 保存が、ゲームは読み、前回の保存（synced）はまだ読んでいないところ
  let resets = 0
  let isReading = false
  state.beforeGet.run = key => {
    if (key === 'synced' && isReading && resets === 0) {
      resets++
      state.reset()
    }
    isReading = key === 'pets'
  }
  await clock.advance(6_000)
  expect(resets).toBe(1)
  await clock.advance(6_000)
  expect(heartsOf(held)).toBe(5_000)
  expect(held.get('pets')).toBe(10)

  // ゲームを書いたところ
  state.beforeGet.run = undefined
  await petLeader(await mountTouchBand($), clock, 1)
  afterSet.run = key => {
    if (key !== 'game' || resets !== 1) return
    resets++
    state.reset()
  }
  await clock.advance(12_000)
  expect(resets).toBe(2)
  expect(heartsOf(held)).toBe(5_001)
  expect(held.get('pets')).toBe(11)
  expect(await heartsLine($)).toContain('♡ 5,001 ')
})

test('/clear のときにセーブが壊れていたら、バックアップから戻して知らせる', async ($, on) => {
  const state = ownState(on)
  const { clock, held, toasts, disk } = boot(on, {
    now: NOW,
    store: veteran({ hearts: 5_000, earned: 5_000 }, { pets: 10 }),
    files: { [`${BACKUP_DIR}/2.json`]: writeBackup(1, NOW - 60_000, veteran({ hearts: 4_900, earned: 4_900 }, { pets: 9 })) },
  })
  await startSession($, 'desktop')
  await clock.advance(1_000)
  disk.files.set(STORE_FILE, NUL)
  held.clear()
  state.reset()
  await $.classic.SessionStart({ source: 'clear' })
  await clock.advance(1_200)
  expect(await heartsLine($)).toContain('♡ 4,900 ')
  expect(toasts.filter(t => t.includes('バックアップから戻したよ'))).toHaveLength(1)
  expect(heartsOf(held)).toBe(4_900)
})

test('壊れたセーブを直せず、このセッションだけで遊んでいるときも、/clear で遊んだぶんは消えない', async ($, on) => {
  const state = ownState(on)
  const { clock, disk } = boot(on, {
    now: NOW,
    files: { [STORE_FILE]: NUL, [`${BACKUP_DIR}/2.json`]: writeBackup(1, NOW - 60_000, veteran({ hearts: 4_900, earned: 4_900 }, { pets: 9 })) },
  })
  disk.hasNoRename = true
  await startSession($, 'desktop')
  await petLeader(await mountTouchBand($), clock, 3)
  await swapSession($, state)
  expect(await heartsLine($)).toContain('♡ 4,903 ')
  expect(disk.files.get(STORE_FILE)).toBe(NUL)
})

test('/clear のあとも、背景のおへやを描き直し、出していることを覚えている', async ($, on) => {
  const state = ownState(on)
  let drawn = 0
  on('theme.set', async () => {
    drawn++
    return { value: { isDrawn: true as const, requestId: 'backdrop' } }
  })
  on('theme.clear', async () => ({ value: { isDrawn: false as const, reason: 'cleared' } }))
  const { clock, held } = boot(on, { now: NOW, store: veteran({ hearts: 5_000 }, { theme: true, themeSide: 'left' }) })
  await startSession($, 'desktop')
  await clock.advance(1_000)
  const before = drawn
  await swapSession($, state)
  expect(drawn).toBe(before + 1)
  // 出したままなので、次の /parade theme はしまうほう
  await runParade($, 'theme')
  expect(held.get('theme')).toBe(false)
})
