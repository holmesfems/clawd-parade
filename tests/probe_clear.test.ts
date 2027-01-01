// 使い捨て：$.state が初期値のまま（/clear のあとと同じ）で、なでたり終わったりすると、store はどうなるか
import { expect, test } from 'claude-code/testing'
import { ALL_ACHIEVEMENTS, boot, endSession, mountTouchBand, petLeader, textOf } from './helpers'

test('probe: /clear のあとになでた ♡ は保存されない', async ($, on) => {
  const { clock, held } = boot(on, { now: 1_000_000, store: { game: { hearts: 5_000, earned: 5_000, achievements: ALL_ACHIEVEMENTS }, pets: 77 } })
  on('classic.SessionStart', async () => ({}))
  await $.classic.SessionStart({ source: 'clear' })
  const ui = await mountTouchBand($)
  console.log('帯', await textOf(ui, /♡ [\d,]+ ·/))
  await petLeader(ui, clock, 12)
  await clock.advance(60_000)
  console.log('なでたあとの帯', await textOf(ui, /♡ [\d,]+ ·/))
  await endSession($)
  console.log('store', JSON.stringify([(held.get('game') as { hearts: number }).hearts, held.get('pets')]))
  expect((held.get('game') as { hearts: number }).hearts).toBe(5_000)
  expect(held.get('pets')).toBe(77)
})
