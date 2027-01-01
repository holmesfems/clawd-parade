// 使い捨て：本物の claude で /clear の前とあとの store を見る
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const shell = process.platform === 'win32'
export const root = mkdtempSync(join(tmpdir(), 'clear-'))
export const work = join(root, 'work')
export const config = join(root, 'config')
mkdirSync(work); mkdirSync(config)
export const env = { ...process.env, CLAUDE_CONFIG_DIR: config }
const cli = (...args) => {
  const r = spawnSync('claude', args.map(a => (shell ? `"${a}"` : a)), { cwd: work, env, shell, encoding: 'utf8', input: '', timeout: 60_000 })
  console.log(`$ claude ${args.join(' ')} → ${r.status} ${(r.stdout + r.stderr).trim().slice(0, 300)}`)
}
export function install() {
  console.log(process.platform, spawnSync('claude', ['--version'], { shell, encoding: 'utf8' }).stdout.trim())
  cli('plugin', 'marketplace', 'add', 'https://github.com/holmesfems/clawd-parade.git#probe/clear-reset')
  cli('plugin', 'install', 'clawd-parade@clawd-parade')
}
const storeDir = join(config, 'plugins', 'store')
export const storePath = () => {
  const n = existsSync(storeDir) && readdirSync(storeDir).find(n => n.startsWith('clawd-parade') && n.endsWith('.json'))
  return n ? join(storeDir, n) : null
}
export const store = () => {
  try { const j = JSON.parse(readFileSync(storePath(), 'utf8')); return { hearts: Math.round(j.game?.hearts), pets: j.pets, character: j.character } } catch (e) { return { error: String(e).slice(0, 80) } }
}
export const backups = () => {
  const dir = join(config, 'plugins', 'clawd-parade-backup')
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap(m => readdirSync(join(dir, m)).map(n => { const j = JSON.parse(readFileSync(join(dir, m, n), 'utf8')); return `${n}: ♡${Math.round(j.keys.game.hearts)}` }))
}
// ♡ が放置で増える（応援うちわ Lv 40）、猫を選んだセーブにする
export function seed() {
  const path = storePath()
  const j = JSON.parse(readFileSync(path, 'utf8'))
  writeFileSync(path, JSON.stringify({ ...j, game: { ...j.game, hearts: 100000, earned: 200000, levels: { fan: 40 } }, pets: 77, character: 'neko' }, null, 2))
}
export const sleep = ms => new Promise(r => setTimeout(r, ms))
// ms のあいだ、store の ♡ が変わるたびに書き出す
export async function watch(ms, label) {
  const t0 = Date.now()
  let last = '', changes = 0
  while (Date.now() - t0 < ms) {
    const s = JSON.stringify(store())
    if (s !== last && !s.includes('error')) { console.log(`  [${label} +${((Date.now() - t0) / 1000).toFixed(1)}s] store ${s}`); if (last) changes++; last = s }
    await sleep(250)
  }
  console.log(`  [${label}] ${ms / 1000} 秒で store が変わった回数: ${changes}`)
}
