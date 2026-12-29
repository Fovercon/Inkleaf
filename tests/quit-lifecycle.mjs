// Run after npm run build, under Xvfb on Linux. A quit event alone does not
// prove termination: libuv can still wait for a blocked filesystem operation.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { closeSync, constants, openSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const driver = path.join(root, 'tests/quit-lifecycle-worker.cjs')
const electron = createRequire(import.meta.url)('electron')
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
delete env.MDR_TEST

// Signal 0 only checks for existence. Never signal a PID read from disk.
function alive(pid) {
  try { process.kill(pid, 0); return true }
  catch (error) { if (error.code === 'ESRCH') return false; throw error }
}

async function check(scenario) {
  const blocked = scenario === 'restore' || scenario === 'index'
  const dir = await mkdtemp(path.join(tmpdir(), 'inkleaf-quit-'))
  const library = path.join(dir, 'library'), profile = path.join(dir, 'my-markdown-reader')
  const file = path.join(library, 'note.md'), session = path.join(profile, 'session.json')
  const fifo = path.join(dir, 'block'), log = path.join(dir, 'trace')
  try {
    await mkdir(library); await mkdir(profile)
    await writeFile(file, 'original')
    if (scenario === 'index') await writeFile(path.join(library, 'index-only.md'), '# Indexed in background')
    const saved = { libraryRoot: library, lastFile: file, tabs: [file], activeIndex: 0 }
    await writeFile(session, JSON.stringify(saved))
    if (blocked) execFileSync('mkfifo', [fifo])

    // Instrument only a private copy of the packaged entry points.
    await cp(path.join(root, 'out'), path.join(dir, 'out'), { recursive: true })
    await symlink(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'dir')
    const worker = path.join(dir, 'out/libraryWorker.js')
    const hook = 'require(' + JSON.stringify(driver) + ').observe(' + JSON.stringify(dir) + ');\n'
    await writeFile(worker, hook + await readFile(worker, 'utf8'))
    // Redirect inherited pipes so only the app's lifetime controls spawnSync.
    const output = openSync(log, 'w')
    let child
    try {
      child = spawnSync(electron, [driver, dir, scenario, '--disable-gpu'], {
        cwd: dir, env, stdio: ['ignore', output, output], timeout: 20000, killSignal: 'SIGKILL',
      })
    } finally { closeSync(output) }
    const trace = await readFile(log, 'utf8')
    assert.equal(child.error, undefined, String(child.error) + '\n' + trace)
    assert.equal(child.status, 0, trace)
    assert.equal(child.signal, null, trace)
    assert.equal(alive(child.pid), false)
    assert.match(trace, scenario === 'restore' ? /blocked quit twice/ : /dirty quit/)
    if (blocked) assert.equal(await readFile(path.join(dir, 'blocked'), 'utf8'), scenario)
    assert.match(trace, /approval true.*closed.*will-quit.*quit 0/s)
    const readers = await readFile(path.join(dir, 'readers'), 'utf8')
    const helpers = new Set(readers.trim().split('\n').map(Number))
    if (scenario === 'reopen') {
      assert.match(trace, /approval true.*closed.*reactivate.*dirty quit.*approval true.*closed/s)
      assert.equal(helpers.size, 2, 'A reopened window needs a fresh library process')
    }
    for (const pid of helpers) {
      assert.ok(Number.isSafeInteger(pid) && pid > 0 && pid !== child.pid)
      for (let i = 0; i < 40 && alive(pid); i++) await delay(50)
      assert.equal(alive(pid), false, 'Library helper outlived the application')
    }
    const after = JSON.parse(await readFile(session, 'utf8'))
    for (const key of Object.keys(saved)) assert.deepEqual(after[key], saved[key], key)
    assert.equal(await readFile(file, 'utf8'), scenario === 'restore' ? 'original' : 'edited original')
    console.log('PASS quit and verify saved state and process exit', scenario)
  } finally {
    // Let a broken implementation finish its read even after a test timeout.
    if (blocked) {
      try { closeSync(openSync(fifo, constants.O_RDWR | constants.O_NONBLOCK)) }
      catch (error) { if (error.code !== 'ENOENT') throw error }
    }
    await rm(dir, { recursive: true, force: true })
  }
}

await check('normal')
await check('restore')
await check('index')
if (process.platform === 'darwin') await check('reopen')
