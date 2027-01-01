// セーブの自動バックアップと自動復元（hooks/backup.ts）

import { expect, test } from 'claude-code/testing'

import { BACKUP_EVERY_MS, BACKUP_RETRY_MS, BACKUP_SLOTS, backupDir, readBackup, storePathOf, whenOf, writeBackup } from '../hooks/backup'
import { BACKUP_DIR, STORE_FILE, boot, endSession, mountBand, mountTouchBand, petLeader, startSession, textOf, veteran } from './helpers'

const NOW = Date.UTC(2027, 0, 1, 12, 0)
const MINUTE = 60_000
// 停電のあとのファイル：サイズはそのままで、中身が全部 NUL
const NUL = '\0'.repeat(400)

// n 回目のバックアップ。♡ は hearts、書いたのは ago ミリ秒前
const kept = (n: number, hearts: number, ago: number, rest: Record<string, unknown> = {}) =>
  writeBackup(n, NOW - ago, veteran({ hearts, earned: hearts }, { pets: 100, ...rest }))
// 世代のファイルの名前。n 回目は (n % 世代数) + 1 番
const slot = (n: number) => `${BACKUP_DIR}/${(n % BACKUP_SLOTS) + 1}.json`

type Saved = { hearts: number; earned: number }
const gameOf = (held: Map<string, unknown>) => held.get('game') as Saved
const backupsOf = (files: Map<string, string>) => [...files.keys()].filter(f => f.startsWith(BACKUP_DIR))

// ---- $ に触らない部分 ----

test('バックアップの置き場所：設定フォルダの中で、入れ方ごとに分かれる', () => {
  const cache = '/home/me/.claude/plugins/cache/clawd-parade/clawd-parade/1.22.0'
  expect(backupDir({ home: '/home/me' }, cache)).toBe('/home/me/.claude/plugins/clawd-parade-backup/clawd-parade')
  expect(backupDir({ home: '/home/me', config: '/tmp/cfg' }, '/src/clawd-parade')).toBe('/tmp/cfg/plugins/clawd-parade-backup/dev')
  // Windows：HOME が Git Bash の書き方でも、USERPROFILE を使う
  expect(backupDir({ home: '/c/Users/me', profile: 'C:\\Users\\me' }, 'C:\\Users\\me\\.claude\\plugins\\cache\\mine\\clawd-parade\\1.22.0')).toBe(
    'C:\\Users\\me/.claude/plugins/clawd-parade-backup/mine',
  )
  expect(backupDir({}, cache)).toBeNull()
})

test('store のエラーの文から、ファイルの場所を読む（空白の入ったフォルダ名でも）', () => {
  const path = 'C:\\Users\\John Doe\\.claude\\plugins\\store\\clawd-parade_clawd-parade-0123456789ab.json'
  expect(storePathOf(`clawd-parade@clawd-parade: store file ${path} is malformed (JSON Parse error: Unexpected EOF)`)).toBe(path)
  expect(storePathOf('the store is busy')).toBeNull()
})

test('正常なバックアップだけを読む：NUL・空・途中まで・♡ の無いものは捨てる', () => {
  const text = kept(7, 1_000, 0)
  expect(readBackup(text)?.n).toBe(7)
  for (const bad of ['', NUL, text.slice(0, 200), '[]', text.replace('"end":7', '"end":6'), writeBackup(7, NOW, { pets: 3 })]) {
    expect(readBackup(bad)).toBeNull()
  }
})

// ---- 復元 ----

test('セーブが壊れていたら、いちばん新しいバックアップから全部のキーを戻し、いつの時点かを知らせる', async ($, on) => {
  const { clock, held, toasts, disk } = boot(on, {
    now: NOW,
    files: {
      [STORE_FILE]: NUL,
      [slot(3)]: kept(3, 1_000, 50 * MINUTE),
      [slot(4)]: kept(4, 2_000, 20 * MINUTE, { character: 'neko', theme: false, weatherRegion: { name: '東京', label: '東京', lat: 35.69, lon: 139.69 } }),
    },
  })
  await startSession($, 'desktop')
  expect(held.get('game')).toMatchObject({ hearts: 2_000 })
  expect(held.get('pets')).toBe(100)
  expect(held.get('character')).toBe('neko')
  expect(held.get('weatherRegion')).toMatchObject({ name: '東京' })
  // 壊れたファイルは名前を変えて残す
  expect(disk.files.has(STORE_FILE)).toBe(false)
  expect(disk.files.get(`${STORE_FILE}.broken`)).toBe(NUL)

  await clock.advance(1_200)
  const told = toasts.filter(t => t.includes('バックアップ'))
  expect(told).toHaveLength(1)
  expect(told[0]).toContain(whenOf(NOW - 20 * MINUTE))
  const ui = await mountTouchBand($)
  expect(await textOf(ui, /♡ 2,000 /)).toBeDefined()

  // 戻したあとは、ふつうに遊べて保存もされる
  await petLeader(ui, clock, 3)
  await clock.advance(6_000)
  expect(gameOf(held).hearts).toBeGreaterThan(2_000)
  expect(held.get('pets')).toBe(103)
})

test('セーブが無くなっていても、いちばん新しいバックアップから戻す', async ($, on) => {
  const { held } = boot(on, { now: NOW, files: { [slot(1)]: kept(1, 1_000, 40 * MINUTE), [slot(2)]: kept(2, 2_000, 10 * MINUTE) } })
  await startSession($, 'terminal')
  expect(gameOf(held).hearts).toBe(2_000)
  expect(held.get('pets')).toBe(100)
})

test('いちばん新しいバックアップも壊れていたら、1 つ前の世代から戻す', async ($, on) => {
  const { clock, held, toasts } = boot(on, {
    now: NOW,
    files: { [STORE_FILE]: NUL, [slot(6)]: kept(6, 1_000, 70 * MINUTE), [slot(7)]: kept(7, 2_000, 40 * MINUTE), [slot(8)]: NUL },
  })
  await startSession($, 'desktop')
  expect(gameOf(held).hearts).toBe(2_000)
  await clock.advance(1_200)
  expect(toasts.join()).toContain(whenOf(NOW - 40 * MINUTE))
})

test('バックアップも全部だめなら、新しいゲームで始まり、止まらずに保存できる', async ($, on) => {
  const { clock, held, toasts, disk } = boot(on, {
    now: NOW,
    files: { [STORE_FILE]: NUL, [slot(1)]: NUL, [slot(2)]: '' },
  })
  await startSession($, 'desktop')
  const ui = await mountTouchBand($)
  await petLeader(ui, clock, 2)
  await clock.advance(6_000)
  expect(toasts.some(t => t.includes('新しいゲームではじめる'))).toBe(true)
  expect(gameOf(held).hearts).toBeGreaterThan(0)
  expect(gameOf(held).hearts).toBeLessThan(1_000)
  expect(disk.files.get(`${STORE_FILE}.broken`)).toBe(NUL)
})

test('正常なセーブがあれば、バックアップのほうが進んでいても使わない', async ($, on) => {
  const { clock, held, toasts } = boot(on, {
    now: NOW,
    store: veteran({ hearts: 500, earned: 500 }, { pets: 5 }),
    files: { [slot(1)]: kept(1, 90_000, 10 * MINUTE) },
  })
  await startSession($, 'desktop')
  await clock.advance(1_200)
  const ui = await mountBand($, 'desktop')
  expect(await textOf(ui, /♡ 500 /)).toBeDefined()
  expect(held.get('pets')).toBe(5)
  expect(toasts).toEqual([])
})

test('はじめて遊ぶ人は今までどおり ♡ 0 から始まり、知らせも出ない', async ($, on) => {
  const { clock, held, toasts } = boot(on, { now: NOW })
  await startSession($, 'desktop')
  await clock.advance(6_000)
  expect(gameOf(held).hearts).toBe(0)
  expect(toasts).toEqual([])
})

test('壊れたファイルの名前を変えられなくても（古い Claude Code）、バックアップのぶんで遊べて、正常なバックアップは変えない', async ($, on) => {
  const backup = kept(1, 2_000, 40 * MINUTE)
  const { clock, held, toasts, disk } = boot(on, { now: NOW, files: { [STORE_FILE]: NUL, [slot(1)]: backup } })
  disk.hasNoRename = true
  await startSession($, 'desktop')
  await clock.advance(1_200)
  expect(toasts.join()).toContain('このセッションのぶんは残らない')
  const ui = await mountTouchBand($)
  expect(await textOf(ui, /♡ 2,000 /)).toBeDefined()
  await petLeader(ui, clock, 1)
  expect(await textOf(ui, /なでなで 101 回目/)).toBeDefined()
  await clock.advance(6_000)
  await endSession($)
  expect(held.size).toBe(0)
  expect(disk.files.get(STORE_FILE)).toBe(NUL)
  expect(backupsOf(disk.files)).toEqual([slot(1)])
  expect(disk.files.get(slot(1))).toBe(backup)
})

test('2 つのセッションが同時に戻しても、♡ は二重に増えず、先に戻したほうの続きを消さない', async ($, on) => {
  const { clock, held, afterSet, disk } = boot(on, {
    now: NOW,
    files: { [STORE_FILE]: NUL, [slot(1)]: kept(1, 2_000, 40 * MINUTE) },
  })
  // こちらが書き戻している途中で、別のセッションが先に戻し終えて、なでて ♡ を 50 足し、保存した
  let raced = false
  afterSet.run = key => {
    if (key !== 'pets' || raced) return
    raced = true
    held.set('game', veteran({ hearts: 2_050, earned: 2_050 }).game)
  }
  await startSession($, 'desktop')
  expect(raced).toBe(true)
  expect(gameOf(held).hearts).toBe(2_050)

  await clock.advance(6_000)
  const first = gameOf(held).hearts
  expect(first).toBeGreaterThan(2_049)
  expect(first).toBeLessThan(2_100)
  await clock.advance(6_000)
  expect(gameOf(held).hearts - first).toBeLessThan(1)
  // バックアップも、二重になっていない今の ♡ で 1 つだけ増える
  expect(backupsOf(disk.files)).toHaveLength(2)
  expect((readBackup(disk.files.get(slot(2))!)!.keys.game as Saved).hearts).toBeLessThan(2_100)
})

// ---- バックアップ ----

test('バックアップには全部のキーが入り、30 分たつまで次を書かない', async ($, on) => {
  const { clock, held, disk } = boot(on, { now: NOW, store: veteran({ hearts: 1_000, earned: 1_000 }, { pets: 3, character: 'neko', themeSide: 'left' }) })
  await startSession($, 'desktop')
  await clock.advance(1_200)
  expect(backupsOf(disk.files)).toEqual([slot(1)])
  const first = readBackup(disk.files.get(slot(1))!)!
  expect(first.keys).toMatchObject({ pets: 3, character: 'neko', themeSide: 'left', game: { hearts: 1_000 } })
  expect(Object.keys(first.keys).sort()).toEqual([...held.keys()].sort())
  await clock.advance(20_000)
  expect(backupsOf(disk.files)).toHaveLength(1)
})

test('別のセッションが 30 分以内に書いていたら書かない。たっていれば、いちばん古い世代に上書きし、数は増えない', async ($, on) => {
  const files = Object.fromEntries([5, 6, 7, 8, 9, 10].map(n => [slot(n), kept(n, n * 100, (11 - n) * BACKUP_EVERY_MS - 2_500)]))
  const { clock, disk } = boot(on, { now: NOW, store: veteran({ hearts: 5_000, earned: 5_000 }), files })
  await startSession($, 'desktop')
  // 前のバックアップから 30 分たつまで、あと 2.5 秒
  await clock.advance(2_000)
  expect(readBackup(disk.files.get(slot(5))!)!.n).toBe(5)
  await clock.advance(2_000)
  expect(readBackup(disk.files.get(slot(5))!)!.n).toBe(11)
  expect(readBackup(disk.files.get(slot(6))!)!.n).toBe(6)
  expect(backupsOf(disk.files)).toHaveLength(BACKUP_SLOTS)
})

test('バックアップより手前のゲーム（読めずに始めた新しいゲームなど）では、正常なバックアップを上書きしない', async ($, on) => {
  const backup = kept(1, 90_000, 2 * BACKUP_EVERY_MS)
  const { clock, disk } = boot(on, { now: NOW, store: veteran({ hearts: 10, earned: 10 }), files: { [slot(1)]: backup } })
  await startSession($, 'desktop')
  await clock.advance(6_000)
  expect(backupsOf(disk.files)).toEqual([slot(1)])
  expect(disk.files.get(slot(1))).toBe(backup)
})

test('バックアップの書き込みが失敗しても、なでなでと通常の保存は続く', async ($, on) => {
  const { clock, held, toasts, disk } = boot(on, { now: NOW, store: veteran({ hearts: 1_000, earned: 1_000 }) })
  disk.isReadOnly = true
  await startSession($, 'desktop')
  const ui = await mountTouchBand($)
  await petLeader(ui, clock, 3)
  await clock.advance(6_000)
  expect(backupsOf(disk.files)).toEqual([])
  expect(held.get('pets')).toBe(3)
  const first = gameOf(held).hearts
  expect(first).toBeGreaterThan(1_000)
  await petLeader(ui, clock, 3)
  await clock.advance(6_000)
  expect(gameOf(held).hearts).toBeGreaterThan(first)
  expect(toasts).toEqual([])
})

test('間隔の約束：最新の世代がいっしょに壊れても、失うのは 1 時間ぶんまで', () => {
  expect(BACKUP_EVERY_MS * 2).toBeLessThanOrEqual(60 * MINUTE)
  expect(BACKUP_RETRY_MS).toBeLessThan(BACKUP_EVERY_MS)
})
