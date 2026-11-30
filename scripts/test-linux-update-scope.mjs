// Integration test on a disposable GitHub runner: a real transient user service
// exits normally after its helper reports readiness, with the default cgroup kill policy.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const script = fileURLToPath(import.meta.url)
const [, , role, fixture] = process.argv
async function waitFor(filename) {
  const deadline = Date.now() + 15000
  while (!existsSync(filename)) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for ' + path.basename(filename))
    await delay(50)
  }
}

if (role === 'helper') {
  const groups = await readFile('/proc/self/cgroup', 'utf8')
  assert.match(groups, /\.scope$/m, 'Helper must run in its own scope before the parent exits')
  await writeFile(path.join(fixture, 'ready'), groups)
  await waitFor(path.join(fixture, 'parent-stopped'))
  await writeFile(path.join(fixture, 'survived'), 'ok')
} else if (role === 'parent') {
  const groups = await readFile('/proc/self/cgroup', 'utf8')
  assert.match(groups, /\.service$/m, 'Exercise the systemd service branch of the updater')
  const { launchUpdateHelper } = await import(pathToFileURL(path.join(fixture, 'launcher.mjs')).href)
  const child = await launchUpdateHelper(process.execPath, [script, 'helper', fixture])
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject) })
  child.unref()
  await waitFor(path.join(fixture, 'ready'))
} else {
  assert.equal(process.platform, 'linux')
  assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Provision the user manager only on a disposable CI runner')
  const directory = await mkdtemp(path.join(process.env.RUNNER_TEMP, 'inkleaf-scope-'))
  try {
    await build({ entryPoints: ['src/main/updateHelperLaunch.ts'], bundle: true, platform: 'node',
      format: 'esm', outfile: path.join(directory, 'launcher.mjs') })
    const uid = process.getuid()
    execFileSync('sudo', ['-n', 'systemctl', 'start', 'user@' + uid + '.service'], { stdio: 'inherit', timeout: 20000 })
    const env = { ...process.env, XDG_RUNTIME_DIR: '/run/user/' + uid }
    delete env.DBUS_SESSION_BUS_ADDRESS
    execFileSync('/usr/bin/systemd-run', ['--user', '--quiet', '--wait', '--pipe', '--collect',
      '--property=KillMode=control-group', '--', process.execPath, script, 'parent', directory],
      { env, stdio: 'inherit', timeout: 30000 })
    // systemd-run --wait has confirmed that the parent service finished.
    await writeFile(path.join(directory, 'parent-stopped'), 'ok')
    await waitFor(path.join(directory, 'survived'))
    console.log('PASS updater helper survived shutdown of the original systemd service')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
