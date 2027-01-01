import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { config, install, seed, sleep, store, watch, work } from './common.mjs'

const KEY = 'sk-ant-api03-' + 'dummy-'.repeat(4) + '0000000000000000'
const t = (...a) => spawnSync('tmux', ['-L', 'probe', ...a], { encoding: 'utf8' }).stdout
const type = async text => { t('send-keys', '-l', text); await sleep(700); t('send-keys', 'Enter') }
const shot = () => t('capture-pane', '-p').split('\n')
const show = label => console.log(`--- ${label}\n${shot().filter(l => l.trim()).map(l => '  | ' + l).join('\n')}`)
const hearts = () => shot().filter(l => /♡ [\d,.万億-]+ ·|なでなで .* 回/.test(l)).map(l => l.trim().slice(0, 140)).join(' / ')
async function open() {
  t('kill-server')
  t('new-session', '-d', '-x', '140', '-y', '45', '-c', work, `CLAUDE_CONFIG_DIR='${config}' ANTHROPIC_API_KEY=${KEY} claude; sleep 60`)
  await sleep(5000)
  if (shot().some(l => l.includes('Trust this folder'))) { t('send-keys', 'Down'); await sleep(500); t('send-keys', 'Enter') }
  await sleep(4000)
}
// Clawd（ねこ）のいる帯の左はしを、何回か押す
async function click(n) {
  const rows = shot().map((l, i) => [l, i + 1]).filter(([l]) => /[▐▛▜▌█▘▝▖▗▟▙]/.test(l)).map(([, i]) => i).slice(-5)
  for (let i = 0; i < n; i++) for (const y of rows) { t('send-keys', '-l', `\x1b[<0;8;${y}M`); t('send-keys', '-l', `\x1b[<0;8;${y}m`); await sleep(120) }
}
install()
writeFileSync(join(config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark', customApiKeyResponses: { approved: [KEY.slice(-20)], rejected: [] } }))
await open(); show('はじめて'); await type('/exit'); await sleep(2500)
console.log('store', store()); seed(); console.log('seed', store())
await open(); show('セーブあり'); await watch(8_000, '/clear の前'); console.log('帯:', hearts())
await click(2); await sleep(500); console.log('なでたあとの帯:', hearts()); await sleep(6000); console.log('store', store())
await type('/clear'); await sleep(1500); show('/clear のあと')
await watch(12_000, '/clear のあと'); console.log('帯:', hearts())
await click(2); await sleep(500); console.log('なでたあとの帯:', hearts()); await watch(8_000, '/clear のあと、なでた'); show('/clear して、なでたあと')
await type('/exit'); await sleep(2500); console.log('終わったあと store', store())
await open(); show('次のセッション'); await type('/exit'); await sleep(2000); console.log('最後 store', store()); t('kill-server')
