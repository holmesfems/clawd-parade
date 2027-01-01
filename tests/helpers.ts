// テストの準備。どのテストも、時計と store の用意、セッションの開始、帯やショップの mount から始まる

import type { On } from 'claude-code'
import { mock } from 'claude-code/testing'
import type { Engine, MockClock, Mounted } from 'claude-code/testing'

import { ACHIEVEMENTS } from '../hooks/game'

// 実績を全部取ってあるセーブに使う。なでても実績の知らせが出ないので、なでなで回数の行を見られる
export const ALL_ACHIEVEMENTS = ACHIEVEMENTS.map(a => a.id)

type Surface = 'terminal' | 'desktop'

// 遊んでいる人の設定フォルダと、その中の store のファイル・バックアップの置き場所（テストの中だけのにせもの）
export const CONFIG_DIR = '/home/me/.claude'
export const STORE_FILE = `${CONFIG_DIR}/plugins/store/clawd-parade_clawd-parade-0123456789ab.json`
export const BACKUP_DIR = `${CONFIG_DIR}/plugins/clawd-parade-backup/dev`

// mod が $.fs で読み書きするファイル。STORE_FILE に JSON でないものを入れると、store は本物と同じように、読むのも書くのも断る
export type Disk = {
  files: Map<string, string>
  // 書き込みを断る（容量がいっぱいなど）
  isReadOnly: boolean
  // $.fs.rename が無い版の Claude Code のつもり
  hasNoRename: boolean
}

export type Booted = {
  clock: MockClock
  // ほかのセッションも書きこむ store。いま入っているものを外から見たり書き換えたりできる
  held: Map<string, unknown>
  toasts: string[]
  // mod が store に書いた直後に呼ぶ。別のセッションがすぐあとに書いたことにできる
  afterSet: { run?: (key: string, value: unknown) => void }
  // mod が store に書く直前（読んだあと）に呼ぶ。別のセッションがそのすきまに書いたことにできる
  beforeSet: { run?: (key: string) => void }
  disk: Disk
}

const isJson = (text: string) => {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

// 書くたびに、そのキーの版が変わる store。別のセッションのつもりで held に直接書いても変わる
class VersionedStore extends Map<string, unknown> {
  #versions = new Map<string, number>()
  #count = 0
  constructor(store: Record<string, unknown>) {
    super()
    for (const [key, value] of Object.entries(store)) this.set(key, value)
  }
  override set(key: string, value: unknown) {
    this.#versions.set(key, ++this.#count)
    return super.set(key, value)
  }
  versionOf(key: string) {
    return this.has(key) ? this.#versions.get(key)! : 0
  }
}

// 時計と store を用意し、mod の下にいるエンジンの答えを登録する
export function boot(
  on: On,
  { now = 1_000, store = {}, files = {} }: { now?: number; store?: Record<string, unknown>; files?: Record<string, string> } = {},
): Booted {
  const clock = mock.clock(on, { now })
  const held = new VersionedStore(store)
  const disk: Disk = { files: new Map(Object.entries(files)), isReadOnly: false, hasNoRename: false }
  // Windows でテストを回しても同じ名前になるように
  const nameOf = (path: string) => path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')
  // 壊れた store が返す断りの文（Claude Code 2.1.358 で確かめたもの）
  const refusal = () =>
    isJson(disk.files.get(STORE_FILE) ?? '{}')
      ? null
      : { deny: `clawd-parade@clawd-parade: store file ${STORE_FILE} is malformed (JSON Parse error: Unrecognized token '\u0000')` }
  on('store.get', async (_$, e) => {
    const no = refusal()
    if (no) return no
    const value = held.get(e.key)
    return e.isVersioned ? { value, version: held.versionOf(e.key) } : { value }
  })
  on('store.keys', async () => refusal() ?? { value: [...held.keys()] })
  const afterSet: Booted['afterSet'] = {}
  const beforeSet: Booted['beforeSet'] = {}
  on('store.set', async (_$, e) => {
    const no = refusal()
    if (no) return no
    beforeSet.run?.(e.key)
    // 読んだときの版（まだ無ければ 0）のままのときだけ書く
    const isConditional = e.ifVersion !== undefined
    if (isConditional && e.ifVersion !== held.versionOf(e.key)) return { value: { isSet: false, version: held.versionOf(e.key) } }
    held.set(e.key, JSON.parse(JSON.stringify(e.value)))
    afterSet.run?.(e.key, held.get(e.key))
    return { value: isConditional ? { isSet: true, version: held.versionOf(e.key) } : undefined }
  })
  on('store.delete', async (_$, e) => {
    const no = refusal()
    if (no) return no
    held.delete(e.key)
    return { value: undefined }
  })
  on('env.get', async (_$, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('fs.exists', async (_$, e) => ({ value: disk.files.has(nameOf(e.path)) }))
  on('fs.read', async (_$, e) => {
    const text = disk.files.get(nameOf(e.path))
    return text === undefined ? { deny: `$.fs.read(${e.path}) failed: ENOENT` } : { value: text }
  })
  on('fs.write', async (_$, e) => {
    if (disk.isReadOnly) return { deny: `$.fs.write(${e.path}) failed: ENOSPC` }
    disk.files.set(nameOf(e.path), e.text)
    return { value: undefined }
  })
  on('fs.rename', async (_$, e) => {
    const from = nameOf(e.from)
    const text = disk.files.get(from)
    if (disk.hasNoRename || text === undefined) return { deny: '$.fs.rename is not a function' }
    disk.files.delete(from)
    disk.files.set(nameOf(e.to), text)
    return { value: undefined }
  })
  const toasts: string[] = []
  on('ui.toast', async (_$, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  let agents = 0
  on('command.register', async (_$, e) => ({ value: { command: e.name } }))
  on('session.start', async (_$, e) => ({ cwd: e.cwd }))
  on('session.end', async (_$, e) => ({ sessionId: e.sessionId }))
  on('turn.start', async (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', async (_$, e) => ({ text: e.answer }))
  on('agent.spawn', async () => ({ model: 'haiku', agentId: `agent-${++agents}` }))
  on('classic.PermissionRequest', async () => ({}))
  on('classic.SessionStart', async () => ({}))
  // mod が帯を描かずに下へゆずったとき（隠している、画像の下書き）は、エンジンが空の箱を描く
  on('ui.render', async () => ({ type: 'Box' as const }))
  return { clock, held, toasts, afterSet, beforeSet, disk }
}

// $.state をテストが持つ。reset で全部初期値に戻る（/clear・/resume・/branch のときに Claude Code がするのと同じ）。
// 持っているあいだは、値が変わっても mount した絵は描き直されないので、見るときに mount し直す
export function ownState(on: On) {
  const values = new Map<string, { value: unknown; version: number }>()
  let count = 0
  // 読む直前に呼ぶ。読んでいる途中で /clear が来たことにできる
  const beforeGet: { run?: (key: string) => void } = {}
  on('state.get', async (_$, e) => {
    beforeGet.run?.(e.key)
    return { value: values.get(e.key) ?? { value: undefined, version: 0 } } as never
  })
  on('state.set', async (_$, e) => {
    const version = values.get(e.key)?.version ?? 0
    const { ifVersion } = e as { ifVersion?: number }
    if (ifVersion !== undefined && ifVersion !== version) return { value: { isSet: false, version } }
    values.set(e.key, { value: JSON.parse(JSON.stringify(e.value)), version: ++count })
    return { value: { isSet: true, version: count } }
  })
  return { reset: () => values.clear(), beforeGet }
}

// /clear・/resume・/branch：セッションが終わり、$.state が初期値に戻ってから、classic.SessionStart が来る
export async function swapSession($: Engine, state: { reset: () => void }, source: 'clear' | 'resume' | 'fork' = 'clear') {
  await $.session.end({ sessionId: 's1', reason: source === 'clear' ? 'clear' : 'resume', resume: { id: 's1' } })
  state.reset()
  await $.classic.SessionStart({ source })
}

export const startSession = ($: Engine, surface: Surface) => $.session.start({ cwd: 'C:/tmp', surface, isInteractive: true })

// サブエージェントを 1 匹呼ぶ。boot の agent.spawn が agent-1, agent-2, … を返す
export const spawnFriend = ($: Engine, subagentType = 'Explore', description = 'コード探索') =>
  $.agent.spawn({
    tool_use_id: `tu-${description}`,
    prompt: description,
    description,
    subagentType,
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'opus',
    background: false,
    fork: false,
  })

// ターンを終える。agentId があればその仲間の、無ければ主のターン
export const completeTurn = (
  $: Engine,
  { turnId, answer = 'ok', reason = 'answer', durationMs = 1_000, agentId }: {
    turnId: string
    answer?: string
    reason?: 'answer' | 'aborted' | 'error' | 'refusal'
    durationMs?: number
    agentId?: string
  },
) => {
  const fields = { answer, durationMs, isAborted: reason === 'aborted', turnId, ...(agentId ? { agentId } : {}) }
  return $.turn.complete(
    reason === 'refusal' ? { ...fields, reason, refusal: { category: null, explanation: null } } : { ...fields, reason },
  )
}

// /parade を打つ
export const runParade = ($: Engine, args = '') =>
  $.command.run({ command: 'parade', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })

export const endSession = ($: Engine) => $.session.end({ sessionId: 's1', reason: 'other', resume: { id: 's1' } })

// 実績を全部取ってあるセーブ（足りないものは新しいゲームの値で埋まる）
export const veteran = (game: Record<string, unknown> = {}, rest: Record<string, unknown> = {}) => ({
  game: { hearts: 0, achievements: ALL_ACHIEVEMENTS, ...game },
  ...rest,
})

const band = (bodyColumns: number, maxRows: number) => ({
  plugin: 'clawd-parade',
  component: 'AbovePrompt' as const,
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows, bodyColumns, scroll: { offset: 0, bodyRows: maxRows }, view: {} },
})

// 入力欄の上の帯
export const mountBand = <S extends Surface>($: Engine, surface: S, bodyColumns = 120, maxRows = 20) =>
  $.ui.mount({ ...band(bodyColumns, maxRows), surface })

// デスクトップの帯。手ざわり層を絵と同じ 120×7 マスに置く
export async function mountTouchBand($: Engine) {
  const ui = await mountBand($, 'desktop')
  await ui.resize({ columns: 120, rows: 7, in: 'touch' })
  return ui
}

// /parade shop のパネル
export const mountShop = ($: Engine, bodyRows = 80) =>
  $.ui.mount({
    plugin: 'clawd-parade',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'parade-shop',
    props: { title: 'なでなでショップ', isFocused: false, bodyColumns: 90, placement: 'dock', scroll: { offset: 0, bodyRows }, view: {} },
  })

// 読むだけ・さわるだけのヘルパーは、どの面・どの部品の mount でも受け取れるよう、使うメソッドだけを型にする
type Readable = Pick<Mounted, 'find'>

// デスクトップの絵（SVG）
export const svgOf = async (ui: Readable) => ((await ui.find({ type: 'Svg' }))?.props as { source: string }).source

// n 回なでる（押して離して 0.2 秒）。仲間がいなければ、Clawd は手ざわり層のマス 1〜12 にいる
export async function petLeader(ui: Pick<Mounted<'desktop'>, 'pointer'>, clock: MockClock, n: number, at = { x: 8, y: 3 }) {
  for (let i = 0; i < n; i++) {
    await ui.pointer({ in: 'touch', type: 'down', ...at, button: 'left' })
    await ui.pointer({ in: 'touch', type: 'up', ...at, button: 'left' })
    await clock.advance(200)
  }
}

// 見えている文字のうち、最初に合うもの
export const textOf = async (ui: Readable, text: RegExp, scope: { in?: string } = {}) => (await ui.find({ text, ...scope }))?.text
