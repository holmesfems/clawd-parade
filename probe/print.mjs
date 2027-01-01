import { spawn } from 'node:child_process'
import { backups, env, install, seed, shell, sleep, store, watch, work } from './common.mjs'

function open() {
  const p = spawn('claude', ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { cwd: work, env, shell })
  let out = ''
  p.stdout.on('data', d => (out += d)); p.stderr.on('data', d => (out += d))
  const closed = new Promise(r => p.on('close', r))
  return {
    say: async content => { const n = out.length; p.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n'); await sleep(2500)
      const ids = [...new Set([...out.slice(n).matchAll(/"session_id":"([0-9a-f-]+)"/g)].map(m => m[1].slice(0, 8)))]
      const said = /当たり判定[^"]*/.exec(out.slice(n))?.[0] ?? '(mod の返事なし) ' + out.slice(n, n + 500)
      console.log(`> ${content} → session ${ids.join(',')} ${said}`) },
    close: async () => { p.stdin.end(); console.log('exit', await closed) },
  }
}
install()
let s = open(); await s.say('/parade debug'); await sleep(3000); await s.close()
seed(); console.log('seed', store())
s = open()
await s.say('/parade debug')
await watch(13_000, '/clear の前')
await s.say('/clear')
await watch(20_000, '/clear のあと')
await s.say('/parade debug')
console.log('/clear したセッションの終わりの前', store(), backups())
await s.close(); console.log('終わったあと', store())
s = open(); await s.say('/parade debug'); await watch(8_000, '次のセッション'); await s.close(); console.log('最後', store())
