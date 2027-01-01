// 2 つ以上のセッションの保存と放置収入が、ちょうど重なったとき（#80）。
// mod が store を読んでから書くまでのすきまに、別のセッションが書く

import type { EngineInterface } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { changeSaved } from '../hooks/backup'
import { boot, endSession, mountTouchBand, petLeader, startSession, textOf, veteran } from './helpers'

const NOW = Date.UTC(2027, 0, 1, 12, 0)

type Saved = { hearts: number; earned: number; diary: Record<string, number>; owned: string[] }
const gameOf = (held: Map<string, unknown>) => held.get('game') as Saved
// 連続でなでると ♡ に端数がつくので、切り捨てて見る
const heartsOf = (held: Map<string, unknown>) => Math.floor(gameOf(held).hearts)

// 別のセッションが ♡ を n 稼いで保存した
const earnElsewhere = (held: Map<string, unknown>, n: number) => {
  const game = gameOf(held)
  held.set('game', { ...game, hearts: game.hearts + n, earned: (game.earned ?? 0) + n })
}

test('放置収入：同じ時刻を読んだ別のセッションが先に書いたら、こちらは払わない', async ($, on) => {
  // 星のかけら Lv1 で、放置の ♡ は 2/秒
  const { clock, held, beforeSet } = boot(on, { now: NOW, store: veteran({ levels: { stardust: 1 } }, { idlePaidAt: NOW }) })
  await startSession($, 'desktop')
  let races = 0
  beforeSet.run = key => {
    if (key !== 'idlePaidAt') return
    races++
    // 見回りの時刻までぴったり同じ
    held.set('idlePaidAt', NOW + races * 1_000)
  }
  await clock.advance(10_000)
  await endSession($)
  expect(races).toBe(10)
  expect(gameOf(held).hearts).toBe(0)
})

test('放置収入：先を越されなければ、かならず 1 つぶん払う', async ($, on) => {
  const { clock, held } = boot(on, { now: NOW, store: veteran({ levels: { stardust: 1 } }, { idlePaidAt: NOW }) })
  await startSession($, 'desktop')
  await clock.advance(10_000)
  await endSession($)
  expect(Math.round(gameOf(held).hearts)).toBe(20)
})

test('保存：読んでから書くまでに別のセッションが書いても、どちらの ♡・なでた回数・日記・買い物も残る', async ($, on) => {
  const { clock, held, beforeSet } = boot(on, { now: NOW, store: veteran({ hearts: 5_000, earned: 5_000 }, { pets: 10 }) })
  await startSession($, 'desktop')
  const ui = await mountTouchBand($)
  await petLeader(ui, clock, 3)
  const raced = new Set<string>()
  beforeSet.run = key => {
    if (raced.has(key)) return
    raced.add(key)
    if (key === 'game') {
      earnElsewhere(held, 100)
      held.set('game', { ...gameOf(held), owned: ['crown'] })
    }
    if (key === 'pets') held.set('pets', (held.get('pets') as number) + 7)
  }
  await clock.advance(6_000)
  expect([...raced]).toEqual(['game', 'pets'])
  expect(heartsOf(held)).toBe(5_103)
  expect(held.get('pets')).toBe(20)
  expect(gameOf(held).owned).toEqual(['crown'])
  expect(Object.entries(gameOf(held).diary).filter(([k]) => k.endsWith('.pets')).map(([, n]) => n)).toEqual([3])
  // 別のセッションのぶんが、こちらの帯にも映る
  expect(await textOf(ui, /♡ 5,103 /)).toBeDefined()

  // 次の保存で、二重に足したりしない
  await clock.advance(6_000)
  await endSession($)
  expect(heartsOf(held)).toBe(5_103)
  expect(held.get('pets')).toBe(20)
})

test('保存：毎回先を越されても止まらず、あとの保存で 1 回だけ足す', async ($, on) => {
  const { clock, held, beforeSet } = boot(on, { now: NOW, store: veteran({ hearts: 5_000, earned: 5_000 }, { pets: 10 }) })
  await startSession($, 'desktop')
  const ui = await mountTouchBand($)
  await petLeader(ui, clock, 3)
  let tries = 0
  beforeSet.run = key => {
    if (key !== 'game') return
    tries++
    earnElsewhere(held, 1)
  }
  await clock.advance(5_000)
  // 1 回の保存で書き直すのは 10 回まで。ゲームは書けなくても、なでた回数は書ける
  expect(tries).toBe(10)
  expect(heartsOf(held)).toBe(5_010)
  expect(held.get('pets')).toBe(13)
  // 手元の ♡ は減らず、そのまま遊べる
  expect(await textOf(ui, /♡ 5,003 /)).toBeDefined()

  beforeSet.run = undefined
  await petLeader(ui, clock, 1)
  await clock.advance(6_000)
  await endSession($)
  expect(heartsOf(held)).toBe(5_014)
  expect(held.get('pets')).toBe(14)
})

test('保存：全部のセッションを同時に閉じても、最後のぶんが残る', async ($, on) => {
  const { clock, held, beforeSet } = boot(on, { now: NOW, store: veteran({ hearts: 5_000, earned: 5_000 }, { pets: 10 }) })
  await startSession($, 'desktop')
  await petLeader(await mountTouchBand($), clock, 2)
  let isRaced = false
  beforeSet.run = key => {
    if (key !== 'game' || isRaced) return
    isRaced = true
    earnElsewhere(held, 100)
  }
  await endSession($)
  expect(isRaced).toBe(true)
  expect(heartsOf(held)).toBe(5_102)
  expect(held.get('pets')).toBe(12)
})

test('はじめて遊ぶときに重なっても、先に保存したほうを消さない', async ($, on) => {
  const { clock, held, beforeSet } = boot(on, { now: NOW })
  await startSession($, 'desktop')
  const mine: string[] = []
  beforeSet.run = key => {
    if (mine.includes(key)) return
    mine.push(key)
    if (key === 'game') held.set('game', veteran({ hearts: 50, earned: 50 }).game)
    if (key === 'pets') held.set('pets', 50)
  }
  await petLeader(await mountTouchBand($), clock, 1)
  await clock.advance(6_000)
  expect(heartsOf(held)).toBe(51)
  expect(held.get('pets')).toBe(51)
})

// 2.1.332 までの Claude Code の store。版の指定（isVersioned・ifVersion）を無視して、ふつうに読み書きする（2.1.332 で確かめたもの）。
// いまの Claude Code のテストでは版の無い答えを返せないので、$ ごとにせものを渡す
function oldStore(entries: Record<string, unknown>) {
  const held = new Map(Object.entries(entries))
  const afterSet: { run?: () => void } = {}
  const $ = {
    store: {
      get: async (key: string) => held.get(key),
      set: async (key: string, value: unknown) => {
        held.set(key, value)
        afterSet.run?.()
      },
    },
  } as unknown as EngineInterface
  return { $, held, afterSet }
}

test('store に版が無い古い Claude Code では、そのまま書いて、書いたあとの値を返す', async () => {
  const { $, held, afterSet } = oldStore({ idlePaidAt: 1_000, game: { hearts: 5 } })
  expect(await changeSaved($, 'idlePaidAt', was => (was as number) + 1_000)).toEqual({ value: 2_000 })
  expect(await changeSaved($, 'pets', was => (Number(was) || 0) + 3)).toEqual({ value: 3 })
  expect(await changeSaved($, 'game', was => ({ hearts: (was as Saved).hearts + 1 }), 10)).toEqual({ value: { hearts: 6 } })
  // 書かなくてよいとき
  expect(await changeSaved($, 'pets', () => undefined)).toBe(null)
  expect(held.get('pets')).toBe(3)

  // 書いた直後に別のセッションが書いていたら、その値（放置収入は、これで払うのをやめる）
  afterSet.run = () => void held.set('idlePaidAt', 9_999)
  expect(await changeSaved($, 'idlePaidAt', () => 3_000)).toEqual({ value: 9_999 })
})
