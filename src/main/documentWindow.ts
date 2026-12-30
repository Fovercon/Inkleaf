import { app, type BrowserWindow } from 'electron'
import { CH } from '../shared/ipc'

const reloadActions = new WeakMap<BrowserWindow, () => void>()

export function reloadDocumentWindow(win: BrowserWindow) {
  reloadActions.get(win)?.()
}

/** Resume the original native action only after the editor has saved or the user has discarded its changes. */
export function guardDocumentWindow(win: BrowserWindow, pauseScans?: (paused: boolean) => void) {
  const contents = win.webContents
  let ready = false, approved = false
  let pending: 'close' | 'quit' | 'reload' | undefined
  const prepare = (action: NonNullable<typeof pending>) => {
    if (pending) {
      if (action === 'quit' || (action === 'close' && pending === 'reload')) pending = action
      return
    }
    pending = action
    pauseScans?.(true)
    contents.send(CH.prepareUnload)
  }
  const canPrepare = () => ready && !approved && !contents.isDestroyed() && !contents.isCrashed()
  reloadActions.set(win, () => { if (canPrepare()) prepare('reload'); else contents.reload() })
  const beforeQuit = (event: Electron.Event) => {
    if (!canPrepare()) return
    event.preventDefault()
    prepare('quit')
  }
  app.prependListener('before-quit', beforeQuit)
  win.once('closed', () => {
    app.removeListener('before-quit', beforeQuit)
    pauseScans?.(false)
  })
  win.on('close', event => {
    if (!canPrepare()) return
    event.preventDefault()
    prepare('close')
  })
  contents.on('will-prevent-unload', () => {
    if (canPrepare()) prepare('reload')
  })
  contents.ipc.on(CH.unloadGuardReady, event => {
    if (event.senderFrame !== contents.mainFrame) return
    ready = true; approved = false; pending = undefined
    pauseScans?.(false)
  })
  contents.ipc.on(CH.unloadPrepared, (event, allow: boolean) => {
    if (event.senderFrame !== contents.mainFrame || !pending) return
    const action = pending
    pending = undefined
    if (allow !== true) {
      pauseScans?.(false)
      return
    }
    approved = true
    if (action === 'quit') app.quit()
    else if (action === 'close') win.close()
    else contents.reload()
  })
}
