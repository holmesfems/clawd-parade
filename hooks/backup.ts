// セーブの自動バックアップと自動復元。
// $.store の中身は 1 つの JSON ファイルで、停電などで壊れると読むのも書くのも断られる。
// そこで、ときどき全部のキーを別のファイルに写しておき（backUp）、壊れたり消えたりしていたら書き戻す（recover）。
// 決まりごと：正常なセーブとバックアップは、壊れたものや始めたばかりのゲームで上書きしない

import type { EngineInterface } from 'claude-code'

// 世代数と間隔。停電ではセーブと、書いたばかりの最新のバックアップがいっしょに壊れることがある。
// そのときも 1 つ前の世代から、長くても 1 時間ぶんの損で戻れるよう、30 分おきにする。6 世代で遊んだ 3 時間ぶん
export const BACKUP_SLOTS = 6
export const BACKUP_EVERY_MS = 30 * 60 * 1000
// うまく書けなかったときに、もう一度ためすまで
export const BACKUP_RETRY_MS = 5 * 60 * 1000

const GAME_KEY = 'game'
const TOAST_MS = 12_000

type Keys = Record<string, unknown>
// n は何回目のバックアップか（大きいほど新しい。PC の時計がずれても順番が変わらない）。
// end は n と同じ数で、ファイルの最後に入る（途中までしか書けなかったものを見分ける）
export type Backup = { v: 1; n: number; at: number; keys: Keys; end: number }

// ---- $ に触らない部分 ------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

// JSON の object として読めなければ null（NUL だらけ・空・途中で切れたものも）
function recordOf(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return isRecord(value) ? value : null
  } catch {
    return null
  }
}

// ♡ が数で入っていれば、遊んだあとのあるゲームとみなす（ほかの項目の壊れは game.ts の restore が直す）
const isPlayed = (game: unknown): game is Record<string, unknown> => isRecord(game) && isFiniteNumber(game.hearts)
// これまでに稼いだ ♡。買い物をしても減らないので、どちらが先まで進んだゲームかを比べられる
const earnedOf = (game: unknown) => (isRecord(game) && isFiniteNumber(game.earned) ? game.earned : 0)

export const writeBackup = (n: number, at: number, keys: Keys) => JSON.stringify({ v: 1, n, at, keys, end: n } satisfies Backup)

// 正常なバックアップでなければ null
export function readBackup(text: string): Backup | null {
  const b = recordOf(text)
  if (b === null || b.v !== 1 || !Number.isSafeInteger(b.n) || b.end !== b.n || !isFiniteNumber(b.at)) return null
  return isRecord(b.keys) && isPlayed(b.keys[GAME_KEY]) ? (b as Backup) : null
}

// 利用者の設定フォルダの中の、バックアップの置き場所。Windows では HOME が無い（あっても別の書き方の）ことがあるので USERPROFILE を先に見る。
// store はマーケットプレイスごとに別のファイルなので、開発中のフォルダから読み込んだ mod（dev）とまざらないよう、置き場所も分ける。
// plugins/store の中には置かない（Claude Code が片付けるフォルダなので）
export function backupDir(env: { config?: string; profile?: string; home?: string }, root: string): string | null {
  const home = env.profile && /^([A-Za-z]:|\\\\)/.test(env.profile) ? env.profile : env.home
  const config = env.config || (home ? `${home}/.claude` : null)
  if (config === null) return null
  const market = /[\\/]plugins[\\/]cache[\\/]([^\\/]+)[\\/]/.exec(root)?.[1] ?? 'dev'
  return `${config}/plugins/clawd-parade-backup/${market}`
}

// store のエラーの文に入っている、store のファイルの場所
export const storePathOf = (message: string) => /store file (.+?[\\/]plugins[\\/]store[\\/][^\\/]+\.json)/.exec(message)?.[1] ?? null

// 「1/1 21:05」（PC のタイムゾーン）
export function whenOf(at: number): string {
  const d = new Date(at)
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
}

// ---- store の読み書き -------------------------------------------------------

// 壊れた store を直せなかったときだけ使う、このセッションだけの入れもの。null なら、ふつうに $.store を使う。
// これがあるあいだは保存もバックアップもせず、次に直せたとき、最後の正常なバックアップから戻れるようにしておく
let spare: Map<string, unknown> | null = null

export async function getSaved($: EngineInterface, key: string): Promise<unknown> {
  return spare ? spare.get(key) : $.store.get(key)
}

export async function setSaved($: EngineInterface, key: string, value: unknown) {
  if (spare) spare.set(key, value)
  else await $.store.set(key, value)
}

// 読んだものから新しい値を作って書く。読んでから書くまでに別のセッションが書いていたら、読み直して作り直す（書けるまで、tries 回まで）。
// 書けたら、書いたあとに store にある値を返す。make が undefined を返したとき（書かなくてよい）と、tries 回とも先を越されたときは null。
// 版（isVersioned・ifVersion）は Claude Code 2.1.333 から。それより古い版は版を無視してそのまま書くので、書いたあとに読み直した値を返す
// （すぐあとに別のセッションが書いていたら、その値になる。ちょうど重なった書き込みは、古い版では防げない）
export async function changeSaved($: EngineInterface, key: string, make: (now: unknown) => unknown, tries = 1): Promise<{ value: unknown } | null> {
  for (let i = 0; i < tries; i++) {
    const held: unknown = spare ? spare.get(key) : await $.store.get(key, { isVersioned: true })
    const version = spare === null && isRecord(held) && isFiniteNumber(held.version) ? held.version : null
    const value = make(version === null ? held : (held as { value?: unknown }).value)
    if (value === undefined) return null
    if (version === null) {
      await setSaved($, key, value)
      return { value: await getSaved($, key) }
    }
    if ((await $.store.set(key, value, { ifVersion: version })).isSet) return { value }
  }
  return null
}

export async function deleteSaved($: EngineInterface, key: string) {
  if (spare) spare.delete(key)
  else await $.store.delete(key)
}

// ---- バックアップを読む ------------------------------------------------------

// 世代ひとつ。none はまだ無い、broken は壊れている、unknown は読めなかった（中身は正常かもしれない）
type Slot = Backup | 'none' | 'broken' | 'unknown'

async function dirOf($: EngineInterface) {
  const [config, profile, home] = await Promise.all([$.env.get('CLAUDE_CONFIG_DIR'), $.env.get('USERPROFILE'), $.env.get('HOME')])
  return backupDir({ config, profile, home }, $.plugin.root)
}

const slotPath = (dir: string, n: number) => `${dir}/${(n % BACKUP_SLOTS) + 1}.json`

async function readSlot($: EngineInterface, path: string): Promise<Slot> {
  try {
    if (!(await $.fs.exists(path))) return 'none'
    return readBackup(await $.fs.read(path)) ?? 'broken'
  } catch {
    return 'unknown'
  }
}

async function readSlots($: EngineInterface, dir: string): Promise<Slot[]> {
  const slots: Slot[] = []
  for (let i = 0; i < BACKUP_SLOTS; i++) slots.push(await readSlot($, slotPath(dir, i)))
  return slots
}

const newestOf = (slots: Slot[]) =>
  slots.reduce<Backup | null>((best, s) => (typeof s === 'string' || (best !== null && best.n >= s.n) ? best : s), null)

// ---- 復元 ----------------------------------------------------------------

// 読めて、しかも中身が壊れているか（読めないだけのときは、壊れているとは言わない）
async function isBroken($: EngineInterface, path: string) {
  const text = await $.fs.read(path).catch(() => null)
  return text !== null && recordOf(text) === null
}

// store のエラーが、ファイルの中身が壊れているせいなら、その場所。ほかのわけ（混んでいるなど）なら null
async function brokenStoreOf($: EngineInterface, error: unknown): Promise<string | null> {
  const path = storePathOf(String((error as { message?: unknown } | null)?.message ?? error))
  return path !== null && (await isBroken($, path)) ? path : null
}

// 壊れた store のファイルを、となりに .broken の名前で残す（いつも同じ名前なので 1 つだけ）。
// どけると、$.store はまた新しいファイルに書けるようになる。$.fs.rename は Claude Code 2.1.333 から
async function setAside($: EngineInterface, path: string) {
  // 同時に始まった別のセッションがもう直していたら、直ったファイルをどけてしまわない
  if (!(await isBroken($, path))) return
  try {
    await $.fs.rename(path, `${path}.broken`)
  } catch (error) {
    // 別のセッションが先にどけたのなら、それでよい
    if (await isBroken($, path)) throw error
  }
}

// まだ無いキーだけを書く（ifVersion: 0）ので、別のセッションが先に戻して遊びはじめていても、それを上書きしない。
// game は最後に書く。途中で止まっても、game が無ければ次のセッションがもう一度戻す
async function putBack($: EngineInterface, keys: Keys) {
  for (const key of [...Object.keys(keys).filter(k => k !== GAME_KEY), GAME_KEY]) {
    await $.store.set(key, keys[key], { ifVersion: 0 })
  }
}

// セッションの始めに、ほかの何よりも先に呼ぶ。セーブが正常なら何もしない。壊れているか無ければ、いちばん新しい正常なバックアップから戻す。
// 知らせることがあれば、その文を返す。
// isAgain は、セッションの途中（/clear など）で読み込み直すとき。このセッションだけの入れもので遊んでいたら、そのぶんを捨てずに続ける
export async function recover($: EngineInterface, isAgain = false): Promise<string | null> {
  if (isAgain && spare !== null) return null
  spare = null
  let broken: string | null = null
  let game: unknown
  try {
    game = await $.store.get(GAME_KEY)
    if (isPlayed(game)) return null
  } catch (error) {
    broken = await brokenStoreOf($, error)
    if (broken === null) throw error
  }
  const dir = await dirOf($).catch(() => null)
  const newest = dir === null ? null : newestOf(await readSlots($, dir))
  // はじめて遊ぶ人（と、バックアップの無い人）は、今までどおり
  if (broken === null && newest === null) return null
  try {
    if (broken !== null) await setAside($, broken)
    if (newest !== null) {
      // store は読めるのに game だけがおかしいとき
      if (game !== undefined) await $.store.delete(GAME_KEY)
      await putBack($, newest.keys)
    }
  } catch {
    spare = new Map(Object.entries(newest?.keys ?? {}))
    const from = newest === null ? '新しいゲーム' : `${whenOf(newest.at)} のバックアップ`
    return `セーブが壊れていて、直せなかったよ…。${from}で遊べるけど、このセッションのぶんは残らないよ（Claude Code を新しくすると直せるかも）`
  }
  return newest === null
    ? 'セーブが壊れていて、バックアップも無かったので、新しいゲームではじめるね…'
    : `セーブが読めなくなっていたので、${whenOf(newest.at)} のバックアップから戻したよ！`
}

export function tellRecovered($: EngineInterface, text: string) {
  $.ui.toast(text, { timeoutMs: TOAST_MS })
}

// ---- バックアップ -----------------------------------------------------------

// 次にバックアップを見る時刻（読み込み直しでは 0 から。すぐ見る）と、いま書いているか
let dueAt = 0
let isBackingUp = false

// 前のバックアップから BACKUP_EVERY_MS たっていれば、store の全部のキーを次の世代に書く。
// 書くのは store から読めたものだけ（セッションの手元の値は使わない）。セッションがいくつ開いていても、世代は合わせて 1 つずつ進む
export async function backUp($: EngineInterface, now: number) {
  // dueAt が間隔より先なのは、PC の時計が前にもどったとき。待たずに見る
  if (spare !== null || isBackingUp || (now < dueAt && dueAt - now <= BACKUP_EVERY_MS)) return
  isBackingUp = true
  dueAt = now + BACKUP_RETRY_MS
  try {
    const dir = await dirOf($)
    if (dir === null) return
    const slots = await readSlots($, dir)
    // 読めなかった世代があるうちは、正常なものを消してしまわないよう待つ
    if (slots.includes('unknown')) return
    const newest = newestOf(slots)
    if (newest !== null && newest.at <= now && now - newest.at < BACKUP_EVERY_MS) {
      dueAt = newest.at + BACKUP_EVERY_MS
      return
    }
    const keys: Keys = {}
    for (const key of await $.store.keys()) keys[key] = await $.store.get(key)
    if (!isPlayed(keys[GAME_KEY])) return
    // バックアップのほうが先まで進んでいたら、いまのセーブはその続きではない（読めずに始めた新しいゲームなど）。上書きしない
    if (newest !== null && earnedOf(newest.keys[GAME_KEY]) > earnedOf(keys[GAME_KEY])) return
    // 順番に上書きするので、いちばん古い世代（か、壊れていた最新の世代）に書くことになる
    const n = (newest?.n ?? 0) + 1
    await $.fs.write(slotPath(dir, n), writeBackup(n, now, keys))
    dueAt = now + BACKUP_EVERY_MS
  } finally {
    isBackingUp = false
  }
}
