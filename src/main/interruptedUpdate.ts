import fs from 'node:fs/promises'
import { constants, createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { privateDirectory, readUpdateFile, removeOwnedEntry, removeDownload, writeUpdateTicket } from './updateCleanup'
import { isNewer, type UpdateCandidate } from './updatePolicy'
import { validateAppImageFile } from './linuxAppImage'

interface InterruptedUpdate {
  version: string
  nonce: string
  job: string
  target: string
  downloaded?: string
  beforeSwap: boolean
}

export async function interruptedAppImage(cache: string, target: string, current: string): Promise<InterruptedUpdate | undefined> {
  if (!/^Inkleaf[^/]*\.AppImage$/.test(path.basename(target)) ||
      await fs.realpath(cache) !== cache || await fs.realpath(target) !== target) return
  const installation = await fs.lstat(target)
  if (!installation.isFile() || installation.uid !== process.getuid?.()) return
  const ticket = JSON.parse(await readUpdateFile(path.join(cache, 'transaction.json')))
  if (ticket.target !== target || typeof ticket.version !== 'string' || !isNewer(ticket.version, current) ||
      typeof ticket.nonce !== 'string' || !/^[a-f0-9]{48}$/.test(ticket.nonce)) return
  const job = ticket.job
  if (typeof job !== 'string' || path.dirname(job) !== path.dirname(target) ||
      !/^\.inkleaf-update-[a-zA-Z0-9]{6}$/.test(path.basename(job)) || !await privateDirectory(job)) return
  if (ticket.ack !== path.join(job, 'boot-ack') || ticket.result !== path.join(job, 'result.json')) return

  // A crash between writing the ticket and starting the helper leaves no receipt.
  let beforeSwap = true
  try {
    const receipt = JSON.parse(await readUpdateFile(ticket.result))
    if (receipt.version !== ticket.version || receipt.backupPath !== path.join(job, 'previous.AppImage') ||
        !['waiting', 'error', 'restarting', 'needs-recovery', 'rolled-back'].includes(receipt.state)) return
    beforeSwap = ['waiting', 'error'].includes(receipt.state)
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  let downloaded: string | undefined
  if (typeof ticket.downloaded === 'string' && path.basename(ticket.downloaded) === 'update.AppImage') {
    const directory = path.dirname(ticket.downloaded)
    if (path.dirname(directory) === cache && /^download-[a-zA-Z0-9]{6}$/.test(path.basename(directory)) &&
        await privateDirectory(directory)) downloaded = ticket.downloaded
  }
  return { target, version: ticket.version, nonce: ticket.nonce, job, downloaded, beforeSwap }
}

async function matchesRelease(filename: string, update: UpdateCandidate, arch: string) {
  try {
    await validateAppImageFile(filename, arch)
    const info = await fs.stat(filename)
    if (info.size !== update.size || info.uid !== process.getuid?.()) return false
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(filename)) hash.update(chunk)
    return hash.digest('hex') === update.sha256
  } catch { return false }
}

// This operation is Linux-only. flock(1) locks the inherited open file
// description, so our copy of that descriptor holds the native helper's lock
// throughout inspection and retirement. Keep the shared lock inode in place.
export async function recoverAppImage(cache: string, previous: InterruptedUpdate, current: string, update: UpdateCandidate | null, arch: string) {
  const lock = await fs.open(path.join(path.dirname(previous.target), '.inkleaf-update.lock'),
    constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600)
  try {
    const info = await lock.stat()
    if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid?.()) throw new Error('更新锁无效')
    const acquired = spawnSync('/usr/bin/flock', ['-n', '3'], { stdio: ['ignore', 'ignore', 'ignore', lock.fd] })
    if (acquired.error) throw new Error('系统未能检查更新锁，请稍后重试或从发布页手动安装。')
    if (acquired.status !== 0) throw new Error('更新助手正在运行，请稍后重试。')
    const ticket = await interruptedAppImage(cache, previous.target, current)
    if (ticket?.nonce !== previous.nonce) throw new Error('更新事务已变更，请重启墨页查看状态。')
    const previousImage = path.join(ticket.job, 'previous.AppImage')
    let backup = await fs.lstat(previousImage).catch(error => { if (error.code !== 'ENOENT') throw error })
    if (backup && ticket.beforeSwap) {
      // The native helper links the old target here before the atomic rename.
      // A lost process in that window leaves two names for the running image.
      const active = await fs.lstat(ticket.target)
      if (active.isFile() && backup.isFile() && active.uid === process.getuid?.() && active.nlink === 2 &&
          active.dev === backup.dev && active.ino === backup.ino) {
        await fs.unlink(previousImage)
        backup = undefined
      }
    }
    const staged = path.join(ticket.job, 'Inkleaf.AppImage')
    let verified: string | null = null
    if (update?.version === ticket.version) {
      if (ticket.downloaded && await matchesRelease(ticket.downloaded, update, arch)) verified = ticket.downloaded
      else if (await matchesRelease(staged, update, arch)) {
        const directory = await fs.mkdtemp(path.join(cache, 'download-'))
        try {
          verified = path.join(directory, 'update.AppImage')
          await fs.copyFile(staged, verified, constants.COPYFILE_EXCL)
        } catch (error) { await fs.rm(directory, { recursive: true, force: true }); throw error }
      }
    }
    // Preserve a reusable download across another crash before installation.
    if (verified && verified !== ticket.downloaded) {
      try {
        const metadata = JSON.parse(await readUpdateFile(path.join(cache, 'transaction.json')))
        await writeUpdateTicket(cache, { ...metadata, downloaded: verified })
      } catch (error) {
        await removeDownload(cache, verified, true)
        throw error
      }
    }
    if (ticket.downloaded && verified !== ticket.downloaded) await removeDownload(cache, ticket.downloaded, true)
    if (ticket.beforeSwap && !backup) {
      await removeOwnedEntry(staged)
      await removeOwnedEntry(path.join(ticket.job, 'install-helper'))
      if (!verified) {
        await removeOwnedEntry(path.join(cache, 'transaction.json'))
        await removeOwnedEntry(path.join(ticket.job, 'result.json'))
        await fs.rmdir(ticket.job).catch(error => { if (error.code !== 'ENOTEMPTY') throw error })
      }
    }
    return verified
  } finally { await lock.close() }
}
