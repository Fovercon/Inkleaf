import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'

export async function launchUpdateHelper(helper: string, args: string[]) {
  // A service's KillMode may terminate detached children as soon as the old app exits.
  // Start the helper in a sibling user scope before it can announce readiness.
  const cgroup = process.platform === 'linux' ? await readFile('/proc/self/cgroup', 'utf8').catch(() => '') : ''
  const options = { detached: true, stdio: 'ignore' as const }
  return cgroup.split('\n').some(line => line.endsWith('.service'))
    ? spawn('/usr/bin/systemd-run', ['--user', '--scope', '--quiet', '--', helper, ...args], options)
    : spawn(helper, args, options)
}
