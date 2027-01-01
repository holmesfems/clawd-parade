// 使い捨て：$.state が初期値のまま（/clear のあとと同じ）で、なでたり終わったりすると、store はどうなるか
import { expect, test } from 'claude-code/testing'
import { ALL_ACHIEVEMENTS, boot, endSession, mountTouchBand, petLeader, textOf } from './helpers'

test('probe: /clear のあとになでた ♡ は保存されない', async ($, on) => {
  const { clock, held, toasts } = boot(on, { now: 1_000_000, store: { game: { hearts: 5_000, earned: 5_000, achievements: ALL_ACHIEVEMENTS }, pets: 77 } })
  on('classic.SessionStart', async () => ({}))
  await $.classic.SessionStart({ source: 'clear' })
  const ui = await mountTouchBand($)
  expect(await textOf(ui, /♡ 0 ·/)).toBeDefined()
  await petLeader(ui, clock, 12)
  // 手元では増えている：なでた回数も、もう取ったはずの実績も、1 から
  expect(await textOf(ui, /なでなで 12 回目/)).toBeDefined()
  expect(await textOf(ui, /♡ [1-9][\d,]* ·/)).toBeDefined()
  expect(toasts.filter(t => t.includes('はじめてのなでなで'))).toHaveLength(1)
  await clock.advance(60_000)
  await endSession($)
  expect((held.get('game') as { hearts: number }).hearts).toBe(5_000)
  expect(held.get('pets')).toBe(77)
})
