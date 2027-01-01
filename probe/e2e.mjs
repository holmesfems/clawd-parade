// 使い捨て：マーケットプレイスから入れた clawd-parade を本物の claude で動かし、store を壊して、戻るかを見る
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const shell = process.platform === 'win32'
const work = mkdtempSync(join(tmpdir(), 'e2e dir '))
const config = join(work, 'config')
const env = { ...process.env, CLAUDE_CONFIG_DIR: config }
const cli = (...args) => {
  const r = spawnSync('claude', args.map(a => (shell ? `"${a}"` : a)), { cwd: work, env, shell, encoding: 'utf8', input: '', timeout: 60_000 })
  console.log(`$ claude ${args.join(' ')} → ${r.status} ${(r.stdout + r.stderr).trim().slice(0, 300)}`)
}
console.log(process.platform, spawnSync('claude', ['--version'], { shell, encoding: 'utf8' }).stdout.trim())
cli('plugin', 'marketplace', 'add', 'https://github.com/holmesfems/clawd-parade.git#probe/store-nul')
cli('plugin', 'install', 'clawd-parade@clawd-parade')

const session = ms => new Promise(done => {
  const p = spawn('claude', ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { cwd: work, env, shell })
  let out = ''
  p.stdout.on('data', d => (out += d)); p.stderr.on('data', d => (out += d))
  p.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: '/parade debug' } }) + '\n')
  setTimeout(() => p.stdin.end(), ms)
  p.on('close', code => {
    console.log(`  session exit ${code}; mod answered: ${/当たり判定/.test(out)}`)
    if (!/当たり判定/.test(out)) console.log(out.slice(0, 1500))
    done()
  })
})
const storeDir = join(config, 'plugins', 'store')
const storeName = () => readdirSync(storeDir).find(n => n.startsWith('clawd-parade') && n.endsWith('.json'))
const backups = join(config, 'plugins', 'clawd-parade-backup')
const look = label => {
  console.log(`--- ${label}`)
  for (const n of readdirSync(storeDir).filter(n => n.startsWith('clawd'))) {
    const text = readFileSync(join(storeDir, n), 'utf8')
    let s = `NUL か壊れている（${text.length} 文字）`
    try { const j = JSON.parse(text); s = JSON.stringify({ keys: Object.keys(j), hearts: j.game?.hearts, earned: j.game?.earned, pets: j.pets, character: j.character }) } catch {}
    console.log('  store ', n, s)
  }
  if (existsSync(backups)) for (const m of readdirSync(backups)) for (const n of readdirSync(join(backups, m))) {
    const text = readFileSync(join(backups, m, n), 'utf8')
    let s = '壊れている'
    try { const j = JSON.parse(text); s = JSON.stringify({ n: j.n, at: new Date(j.at).toISOString(), keys: Object.keys(j.keys), hearts: j.keys.game?.hearts }) } catch {}
    console.log('  backup', `${m}/${n}`, s)
  }
}
const nul = path => writeFileSync(path, Buffer.alloc(readFileSync(path).length))

await session(8_000); look('はじめて')
const path = join(storeDir, storeName())
const j = JSON.parse(readFileSync(path, 'utf8'))
writeFileSync(path, JSON.stringify({ ...j, game: { ...j.game, hearts: 12345, earned: 20000 }, pets: 77, character: 'neko' }, null, 2))
await session(4_000); look('正常なセーブ → バックアップができる')
nul(path); await session(8_000); look('store が NUL → 戻る')
rmSync(path, { force: true }); await session(4_000); look('store が無い → 戻る')
nul(path); await Promise.all([session(8_000), session(8_000), session(8_000)]); look('store が NUL で 3 つ同時に始まる')
nul(path)
if (existsSync(backups)) for (const m of readdirSync(backups)) for (const n of readdirSync(join(backups, m))) nul(join(backups, m, n))
await session(8_000); look('バックアップも全部 NUL → 新しいゲーム')
