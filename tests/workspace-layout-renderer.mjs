// Issue #7: exercise the real renderer after delayed relation data arrives.
import { build } from 'esbuild'
import { mkdtemp, readFile, writeFile, rm, symlink, mkdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
const root=process.cwd(), temp=await mkdtemp(path.join(tmpdir(),'inkleaf-layout-'))
try {
 await symlink(path.join(root,'node_modules'),path.join(temp,'node_modules'),'dir')
 const hooks=`\nimport {registerPostProcessor,removePostProcessor} from './pipeline';
 Object.assign(window,{__layout:{runtime,editor,getState,saveState,applyLayout,openFile,renderPreview,preview,previewScroll,outlineNav,setTheme,toggleFocusMode,registerPostProcessor,removePostProcessor,onPreviewRendered}});`
 await build({stdin:{contents:await readFile('src/renderer/src/main.ts','utf8')+hooks,resolveDir:path.join(root,'src/renderer/src'),loader:'ts'},bundle:true,platform:'browser',format:'esm',splitting:true,outdir:temp,entryNames:'renderer',loader:{'.woff2':'file','.woff':'file','.ttf':'file'},logLevel:'silent'})
 await build({entryPoints:{host:'src/main/ipc.ts',preload:'src/preload/index.ts'},bundle:true,platform:'node',format:'cjs',outdir:temp,outExtension:{'.js':'.cjs'},external:['electron','chokidar'],logLevel:'silent'})
 await writeFile(path.join(temp,'index.html'),await readFile('src/renderer/index.html'))
 const worker=String.raw`
const {app,BrowserWindow,ipcMain}=require('electron'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict')
const temp=process.argv[2],lib=path.join(temp,'library'),file=path.join(lib,'A.md'),other=path.join(lib,'B.md')
app.setPath('userData',path.join(temp,'profile'))
const {registerIpc,flushSessionWrites,stopWatch}=require(path.join(temp,'host.cjs'))
let win,release,mode='delayed',code=0;const checks=[]
app.on('window-all-closed',()=>{});app.on('will-quit',()=>{if(code)app.exit(code)})
const run=s=>win.webContents.executeJavaScript(s).catch(e=>{throw Error(e.message+'; expression='+s)})
const until=async(s)=>{for(let i=0;i<300;i++){if(await run(s))return;await new Promise(r=>setTimeout(r,20))}throw Error('Timed out: '+s)}
const measure=()=>run('(()=>{const rect=id=>document.getElementById(id).getBoundingClientRect().width;return {right:rect("right-panes"),doc:rect("doc-wrap"),preview:rect("preview-pane"),height:__layout.previewScroll.scrollHeight,backlinks:document.querySelectorAll(".backlink-item").length}})()')
const launch=async()=>{const ready=new Promise(r=>ipcMain.once('app:renderer-ready',r));win=new BrowserWindow({width:1360,height:880,show:false,webPreferences:{preload:path.join(temp,'preload.cjs'),contextIsolation:true,sandbox:true,backgroundThrottling:false}});win.webContents.on('console-message',(_e,_l,m)=>console.log('LAYOUT_RENDERER',m));await win.loadFile(path.join(temp,'index.html'));await ready}
const finish=async c=>{
 code=c
 for(const w of BrowserWindow.getAllWindows())w.destroy()
 await Promise.all([stopWatch(),flushSessionWrites()])
 app.quit()
}
app.whenReady().then(async()=>{
 const timer=setTimeout(()=>{console.error('LAYOUT_UI timed out');finish(1)},60000)
 await fs.mkdir(lib,{recursive:true});await fs.mkdir(app.getPath('userData'),{recursive:true})
 await fs.writeFile(file,'# Current A\n\n'+('A paragraph with normal content.\n\n'.repeat(180)))
 await fs.writeFile(other,'# Current B\n\nB body\n')
 await fs.writeFile(path.join(app.getPath('userData'),'session.json'),JSON.stringify({libraryRoot:lib,lastFile:file}))
 registerIpc();ipcMain.handle('update:getState',()=>({status:'idle',currentVersion:'test'}));ipcMain.handle('plugins:list',()=>[])
 ipcMain.removeHandler('knowledge:relations')
 ipcMain.handle('knowledge:relations',async(_e,p)=>{
  if(mode==='delayed')await new Promise(r=>release=r)
  return {backlinks:[],mentions:Array.from({length:13},(_,i)=>({path:path.join(lib,'a-very-long-folder-name-'.repeat(14),'source-'+i+'.md'),line:1,context:'上下文'.repeat(160)+'<br>第二行\n第三行'}))}
 })
 await launch();const before=await measure();await run('__layout.previewScroll.scrollTop=500')
 mode='long';release();await until('document.querySelectorAll(".backlink-item").length===13')
 const after=await measure();assert.ok(Math.abs(after.preview-before.preview)<=1,JSON.stringify({before,after}));assert.ok(after.right<=420&&after.preview>=200);assert.ok(after.height<=before.height*1.05)
 assert.equal(await run('document.querySelector(".bl-context").textContent.includes("<br>")'),false)
 checks.push('13 delayed long mentions do not resize the document while scrolling; context is plain text')
 const handle=await run('(()=>{const r=document.getElementById("resizer-outline").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+60)}})()')
 await run('window.__drag=[];for(const type of ["pointerdown","pointermove","pointerup"])document.getElementById("resizer-outline").addEventListener(type,e=>__drag.push([type,e.clientX]))')
 win.webContents.debugger.attach('1.3')
 await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true})
 await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',...handle})
 await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...handle})
 await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:handle.x-60,y:handle.y})
 await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,x:handle.x-60,y:handle.y})
 await until('__layout.getState().widths.outline>220').catch(async e=>{throw Error(e.message+'; drag='+JSON.stringify(await run('__drag'))+'; widths='+JSON.stringify(await measure()))});assert.ok((await measure()).right>after.right+40)
 checks.push('dragging the shared right resizer left widens the rail and preserves preview space')
 await run('__layout.getState().collapsed.outline=true;__layout.getState().collapsed.backlink=false;__layout.applyLayout()')
 assert.ok((await measure()).right>0,'Backlinks-only right rail disappeared')
 await run('__layout.getState().collapsed.outline=false;__layout.getState().widths.outline=999999;__layout.getState().widths.sidebar=999999;__layout.getState().widths.editor=999999;__layout.applyLayout();__layout.saveState()')
 win.setSize(780,540);await run('__layout.applyLayout()');const narrow=await measure();assert.ok(narrow.preview>=158&&narrow.doc>=240&&narrow.right<=420,JSON.stringify(narrow))
 checks.push('shared right rail stays bounded with outline hidden, narrow windows and invalid saved widths')
 await flushSessionWrites();win.destroy();await launch();await until('document.querySelectorAll(".backlink-item").length===13');assert.ok((await measure()).preview>=200)
 checks.push('session restoration cannot restore a zero-width preview')
 await run('window.__completed=[];__layout.onPreviewRendered((c,p)=>__completed.push(p));window.__gate=new Promise(r=>window.__release=r);window.__seen=false;window.__slow=async(c,ctx)=>{if(ctx.filePath.endsWith("B.md")&&!__seen){__seen=true;await __gate}};__layout.registerPostProcessor(__slow,true)')
 await run('window.__pending=__layout.openFile('+JSON.stringify(other)+');void 0')
 await until('__seen');await run('__layout.setTheme("dark")')
 await until('__completed.some(p=>p.endsWith("B.md"))')
 await run('__release();__pending');assert.match(await run('__layout.preview.querySelector("h1").textContent'),/Current B/);assert.match(await run('__layout.outlineNav.textContent'),/Current B/);assert.doesNotMatch(await run('__layout.outlineNav.textContent'),/Current A/)
 checks.push('theme render during a delayed document render retains the current document and outline')
 await run('__layout.toggleFocusMode()')
 await until('document.querySelector("#preview > .focus-active")')
 assert.equal(await run('getComputedStyle(document.querySelector("#preview > .focus-active")).opacity'), '1')
 await run('document.body.insertAdjacentHTML("beforeend",'+JSON.stringify('<section class="model-answer md-preview"><p id="ai-response-probe">Test reply</p></section>')+')')
 assert.equal(await run('getComputedStyle(document.querySelector("#ai-response-probe")).opacity'), '1')
 await run('__layout.openFile('+JSON.stringify(file)+')')
 await until('document.querySelector("#preview > .focus-active") && __layout.preview.querySelector("h1")?.textContent==="Current A"')
 await run('__layout.toggleFocusMode();document.querySelector("#ai-response-probe").parentElement.remove()')
 checks.push('focus locates a paragraph in a short note and after navigation, without dimming AI replies')

 const outlineA=path.join(lib,'outline-a.md'),outlineB=path.join(lib,'outline-b.md')
 const chapterBody='A paragraph of reading material.\n\n'.repeat(24)
 const chapters='# Overview\n\n'+chapterBody+'## Detail\n\n'+chapterBody+'# Last chapter\n\nEnd.'
 await Promise.all([fs.writeFile(outlineA,chapters),fs.writeFile(outlineB,chapters)])
 const openOutlineFile=p=>run('__layout.openFile('+JSON.stringify(p)+')')
 const expectSection=async id=>{
   try { await until('document.querySelector("#outline .active")?.dataset.id==='+JSON.stringify(id)) }
   catch(error) {
     const geometry=await run('(()=>{const s=__layout.previewScroll;return {active:__layout.outlineNav.querySelector(".active")?.dataset.id,scroll:s.scrollTop,viewport:[s.getBoundingClientRect().top,s.clientHeight,s.scrollHeight],headings:[...__layout.preview.querySelectorAll("h1,h2")].map(h=>[h.id,h.getBoundingClientRect().top])}})()')
     throw Error(error.message+'; '+JSON.stringify(geometry))
   }
 }
 const disclosure='#outline [data-id="overview"] .ol-disc'
 // X11 needs a mapped window to deliver the compositor frames that dispatch native scroll events.
 win.showInactive()
 await run('if(!__layout.getState().collapsed.editor)document.getElementById("btn-toggle-editor").click()')
 await until('__layout.getState().collapsed.editor && !__layout.getState().collapsed.preview')
 await openOutlineFile(outlineA)
 await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
 await expectSection('overview')
 await run('__layout.preview.querySelector("#detail").scrollIntoView({block:"start"})')
 await expectSection('detail')
 // Repeat from the top with both panes visible so editor scroll sync is also exercised.
 await run('document.getElementById("btn-toggle-editor").click()')
 await until('!__layout.getState().collapsed.editor && !__layout.getState().collapsed.preview')
 await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
 await run('__layout.previewScroll.scrollTop=0')
 await expectSection('overview')
 await run('__layout.preview.querySelector("#detail").scrollIntoView({block:"start"})')
 await expectSection('detail')
 await run('document.querySelector('+JSON.stringify(disclosure)+').click()')
 await expectSection('overview')
 assert.equal(await run('!!document.querySelector("#outline [data-id=detail]")'),false)
 await run('__layout.previewScroll.scrollTop=__layout.previewScroll.scrollHeight')
 await expectSection('last-chapter')
 await openOutlineFile(outlineB)
 assert.equal(await run('document.querySelector('+JSON.stringify(disclosure)+').getAttribute("aria-expanded")'),'true')
 await openOutlineFile(outlineA)
 assert.equal(await run('document.querySelector('+JSON.stringify(disclosure)+').getAttribute("aria-expanded")'),'false')
 await flushSessionWrites();win.destroy();await launch()
 await until('typeof __layout!=="undefined" && __layout.runtime.currentFile==='+JSON.stringify(outlineA)+' && !!document.querySelector("#outline .ol-disc")')
 assert.equal(await run('document.querySelector('+JSON.stringify(disclosure)+').getAttribute("aria-expanded")'),'false')
 checks.push('outline follows the scroller, highlights a folded ancestor and the final chapter, and remembers folds per file after restart')

 const luminance = value => {
   const channels = value.match(/[\d.]+/g).slice(0, 3).map(x => Number(x) / 255)
   const linear = channels.map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)
   return linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722
 }
 const contrast = ([text, background]) => {
   const a = luminance(text), b = luminance(background)
   return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
 }
 await run('document.getElementById("btn-settings").click()')
 await until('document.querySelector("#app-settings:popover-open")')
 for (const theme of ['light','sepia','green','dark']) {
   await run('document.querySelector("#theme-choice").value='+JSON.stringify(theme)+';document.querySelector("#theme-choice").dispatchEvent(new Event("change"))')
   assert.equal(await run('document.body.dataset.theme'),theme)
   const primary = await run('(()=>{const s=getComputedStyle(document.querySelector("#empty-open-folder"));return [s.color,s.backgroundColor]})()')
   assert.ok(contrast(primary) >= 4.5, theme + ' primary ' + primary)
   await run('__layout.editor.onDirtyChange(true)')
   const saveColors = () => run('[getComputedStyle(document.querySelector("#save-state")).color,getComputedStyle(document.querySelector("#statusbar")).backgroundColor]')
   const pending = await saveColors()
   await run('__layout.editor.onSaveError(new Error("disk full"))')
   const failed = await saveColors()
   assert.notEqual(pending[0], failed[0], theme)
   assert.ok(contrast(pending)>=4.5 && contrast(failed)>=4.5, theme + ' status ' + [pending,failed])
   assert.equal(await run('document.querySelector("#save-retry").hidden'),false)
   await run('__layout.editor.onDirtyChange(false)')
   assert.equal(await run('document.querySelector("#save-retry").hidden'),true)
 }
 await run('document.querySelector("#app-settings").hidePopover()')
 checks.push('all four palettes keep primary and save-status text legible, with a separate retry action')

 await fs.mkdir(path.join(process.cwd(),'verify'),{recursive:true});await fs.writeFile(path.join(process.cwd(),'verify','workspace-layout.png'),(await win.webContents.capturePage()).toPNG())
 console.log('LAYOUT_UI PASS '+JSON.stringify({checks}));clearTimeout(timer);finish(0)
}).catch(e=>{console.error(e);finish(1)})
`
 await writeFile(path.join(temp,'worker.cjs'),worker)
 const env={...process.env,NODE_PATH:path.join(root,'node_modules')};delete env.ELECTRON_RUN_AS_NODE
 await mkdir('verify',{recursive:true})
 execFileSync(createRequire(import.meta.url)('electron'),[path.join(temp,'worker.cjs'),temp,'--disable-gpu'],{env,cwd:root,stdio:'inherit',timeout:75000})
}finally{await rm(temp,{recursive:true,force:true})}
