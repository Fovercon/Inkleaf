const fs = require('node:fs')
const path = require('node:path')

// Called only in the private library utility. Unlike a pending Promise, a
// reader with no FIFO writer occupies a native worker until it is released.
exports.observe = dir => {
  const io = require('node:fs/promises')
  const { readdir, readFile } = io
  const fifo = path.join(dir, 'block')
  const indexing = fs.existsSync(path.join(dir, 'library/index-only.md'))
  const block = async scenario => {
    const pending = io.open(fifo, 'r')
    fs.writeFileSync(path.join(dir, 'blocked'), scenario)
    await (await pending).close()
  }
  io.readdir = async (folder, ...args) => {
    if (folder === path.join(dir, 'library')) {
      fs.appendFileSync(path.join(dir, 'readers'), process.pid + '\n')
      if (fs.existsSync(fifo) && !indexing) await block('restore')
    }
    return readdir(folder, ...args)
  }
  io.readFile = async (file, ...args) => {
    if (indexing && path.basename(file) === 'index-only.md') await block('index')
    return readFile(file, ...args)
  }
}

if (process.type === 'browser') {
  const { app } = require('electron')
  const [, , dir, scenario] = process.argv
  const profile = path.join(dir, 'my-markdown-reader')
  app.setPath('appData', dir)
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  app.on('will-quit', () => console.log('will-quit'))
  app.on('quit', (_, code) => console.log('quit', code))
  let reopen = scenario === 'reopen'
  app.on('browser-window-created', (_, win) => {
    const wc = win.webContents
    wc.ipc.on('win:unload-prepared', (_, allow) => console.log('approval', allow))
    win.once('closed', () => console.log('closed'))
    const blocked = () => fs.existsSync(path.join(dir, 'blocked'))
    if (reopen) {
      reopen = false
      wc.ipc.once('app:renderer-ready', () => win.close())
      win.once('closed', () => setImmediate(() => {
        console.log('reactivate')
        app.emit('activate')
      }))
    } else if (scenario === 'restore') {
      let restored = false
      wc.ipc.once('app:renderer-ready', () => { restored = true })
      const timer = setInterval(() => {
        if (!blocked()) return
        clearInterval(timer)
        if (!restored) console.log('blocked quit twice')
        app.quit()
        app.quit()
      }, 50)
    } else {
      wc.ipc.once('app:renderer-ready', async () => {
        while (scenario === 'index' && !blocked()) await new Promise(resolve => setTimeout(resolve, 25))
        await wc.executeJavaScript(`
          document.querySelector('.cm-content').focus()
          document.execCommand('insertText', false, 'edited ')
        `)
        if (await wc.executeJavaScript('!!document.querySelector(".doc-tab.dirty")')) console.log('dirty quit')
        app.quit()
      })
    }
  })
  require(path.join(dir, 'out/main.js'))
}
