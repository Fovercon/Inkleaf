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
 Object.assign(window,{__layout:{setupSync,sessionIdle:()=>sessionSave,runtime,editor,getState,saveState,applyLayout,openFile,refreshBacklinks,renderPreview,preview,previewScroll,outlineNav,setTheme,toggleFocusMode,registerPostProcessor,removePostProcessor,onPreviewRendered}});`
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
const launch=async()=>{
 const ready=new Promise(r=>ipcMain.once('app:renderer-ready',r))
 // A macOS runner can have a 1024px desktop. The split layout deliberately
 // hides the right rail at that width, so request an actual wide viewport.
 win=new BrowserWindow({width:1360,height:880,useContentSize:true,enableLargerThanScreen:true,show:false,
   webPreferences:{preload:path.join(temp,'preload.cjs'),contextIsolation:true,sandbox:true,backgroundThrottling:false}})
 win.webContents.on('console-message',(_e,_l,m)=>console.log('LAYOUT_RENDERER',m))
 win.setContentSize(1360,880)
 console.log('LAYOUT_WINDOW',win.getContentSize(),'display',require('electron').screen.getPrimaryDisplay().size)
 await win.loadFile(path.join(temp,'index.html'))
 await ready
 assert.equal(await run('innerWidth'),1360,'The wide layout needs both sidebars visible')
}
// The renderer serializes session writes before sending them over IPC.
// Flush both sides before simulating a restart, as a real window close does.
const restart=async()=>{
 await run('__layout.sessionIdle()')
 await flushSessionWrites()
 win.destroy()
 await launch()
}
const finish=async c=>{
 code=c
 for(const w of BrowserWindow.getAllWindows())w.destroy()
 await Promise.all([stopWatch(),flushSessionWrites()])
 app.quit()
}
app.whenReady().then(async()=>{
 const timer=setTimeout(()=>{console.error('LAYOUT_UI timed out');finish(1)},60000)
 await fs.mkdir(lib,{recursive:true});await fs.mkdir(app.getPath('userData'),{recursive:true})
 await fs.writeFile(file,'# Current A\n\n'+('A paragraph with normal content.\n\n'.repeat(180))+'[Top](#current-a)\n')
 await fs.writeFile(other,'# Current B\n\nB body\n')
 const nested=path.join(lib,'Project','Notes','Deep.md')
 await fs.mkdir(path.dirname(nested),{recursive:true})
 await fs.writeFile(nested,'# Deep\n\nNested note.\n')
 await fs.writeFile(path.join(app.getPath('userData'),'session.json'),JSON.stringify({libraryRoot:lib,lastFile:file}))
 registerIpc();ipcMain.handle('update:getState',()=>({status:'idle',currentVersion:'test'}));ipcMain.handle('plugins:list',()=>[])
 ipcMain.handle('update:check',()=>({status:'up-to-date',currentVersion:'test'}))
 ipcMain.handle('plugins:catalog',()=>({source:'bundled',entries:[]}))
 ipcMain.removeHandler('knowledge:relations')
 ipcMain.handle('knowledge:relations',async(_e,p,scan)=>{
  if(mode==='deferred')return {backlinks:[{path:other,line:8,context:'真实链接'}],mentions:scan?[{path:other,line:19,context:'未链接示例'}]:[],mentionsDeferred:!scan}
  if(mode==='delayed')await new Promise(r=>release=r)
  if(mode==='empty')return {backlinks:[],mentions:[]}
  return {backlinks:[],mentions:Array.from({length:13},(_,i)=>({path:path.join(lib,'a-very-long-folder-name-'.repeat(14),'source-'+i+'.md'),line:1,context:'上下文'.repeat(160)+'<br>第二行\n第三行'}))}
 })
 await launch()
 // #72: the file, tab and reading position need distinct cues even without colour.
 function navigationCues() {
   const file = document.querySelector('.tree-row.selected')
   const tab = document.querySelector('.doc-tab[aria-selected=true]')
   const section = document.querySelector('.outline-item:has([aria-current=location])')
   const dot = getComputedStyle(file.querySelector('.disclosure'), '::before')
   const bar = getComputedStyle(section, '::before')
   const clear = 'rgba(0, 0, 0, 0)'
   return {
     file: file.dataset.path, section: section.dataset.id,
     unfilled: [file, section].every(el => getComputedStyle(el).backgroundColor === clear),
     dot: dot.backgroundColor !== clear && parseFloat(dot.width) > 0 && dot.width === dot.height,
     bar: bar.backgroundColor !== clear && parseFloat(bar.height) > parseFloat(bar.width),
     tab: getComputedStyle(tab).boxShadow.includes('inset'),
   }
 }
 const previousTheme = await run('__layout.getState().theme')
 for (const theme of ['light', 'dark']) {
   await run('__layout.setTheme('+JSON.stringify(theme)+')')
   assert.deepEqual(await run('('+navigationCues.toString()+')()'), {
     file, section:'current-a', unfilled:true, dot:true, bar:true, tab:true,
   }, theme)
 }
 await run('__layout.setTheme('+JSON.stringify(previousTheme)+')')
 checks.push('light and dark navigation distinguish the file dot, active tab and chapter bar without filled rows')
 const before=await measure();await run('__layout.previewScroll.scrollTop=500')
 await until('document.querySelector("#preview-pane.scrolled") && getComputedStyle(document.querySelector("#preview-pane > .pane-heading")).boxShadow!=="none"')
 for (const selector of ['#preview-scroll', '.cm-scroller', '#sidebar #file-tree']) {
   const scrollbar=await run('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');const style=getComputedStyle(el,"::-webkit-scrollbar");return [style.width,style.height,getComputedStyle(el,"::-webkit-scrollbar-thumb").backgroundColor]})()')
   assert.deepEqual(scrollbar.slice(0,2),['6px','6px'])
   assert.match(scrollbar[2], /(?:rgba\(.+, 0\.|\/ 0\.)/, 'The idle scrollbar thumb should be translucent')
 }
 checks.push('6px translucent scrollbars and a reading header shadow on scroll')
 mode='long';release();await until('document.querySelectorAll(".backlink-item").length===13')
 const after=await measure();assert.ok(Math.abs(after.preview-before.preview)<=1,JSON.stringify({before,after}));assert.ok(after.right<=420&&after.preview>=200);assert.ok(after.height<=before.height*1.05)
 assert.equal(await run('document.querySelector(".bl-context").textContent.includes("<br>")'),false)
 assert.ok(await run('document.getElementById("backlink-count").textContent==="0" && document.querySelector("#backlink-list h3").textContent==="未链接提及 · 13"'))
 assert.ok(await run('document.querySelector("#backlink-list").scrollWidth<=document.querySelector("#backlink-list").clientWidth && document.querySelector(".bl-context").offsetHeight<70'))
 checks.push('13 delayed long mentions do not resize the document while scrolling; context is plain text')
 mode='deferred'
 const refresh = () => run('__layout.refreshBacklinks(__layout.runtime.currentFile)')
 await refresh()
 assert.equal(await run('document.getElementById("backlink-count").textContent'),'1')
 assert.equal(await run('document.querySelector("#backlink-list").textContent.includes("反向链接")'),false)
 assert.equal(await run('document.querySelector(".bl-line").textContent'),'第 8 行')
 await run('document.querySelector(".backlink-scan").click()')
 await until('document.querySelector("#backlink-list h3")?.textContent==="未链接提及 · 1"')
 assert.equal(await run('document.querySelectorAll(".backlink-item").length'),2)
 assert.equal(await run('document.getElementById("backlink-count").textContent'),'1')
 mode='long';await refresh()
 checks.push('only actual backlinks contribute to the header count; deferred mentions remain a separate explicit search')
 // Keep the typesetting popover anchored to its invoker without covering the
 // rendered column. A wide, centred column can leave room inside the scrollport.
 function readingPanelFits() {
   const panel = document.querySelector('#reading-settings:popover-open')
   if (!panel || panel.getAnimations().length) return false
   const box = panel.getBoundingClientRect(), page = __layout.previewScroll.getBoundingClientRect()
   const button = document.getElementById('btn-reading-settings').getBoundingClientRect()
   const centre = button.left + button.width / 2
   return box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight &&
     box.top >= button.bottom && box.top <= button.bottom + 10 && box.left <= centre && box.right >= centre &&
     panel.scrollWidth <= panel.clientWidth && panel.scrollHeight <= panel.clientHeight && page.height >= 150 &&
     (box.left >= __layout.preview.getBoundingClientRect().right || box.bottom <= page.top)
 }
 const panelFits = '(' + readingPanelFits.toString() + ')()'
 await run('document.querySelector("#btn-reading-settings").click()')
 await until('document.querySelector("#reading-settings:popover-open")?.getAnimations().length===0')
 assert.ok(await run(panelFits), 'split reading panel must stay by its button and clear of the text')
 for (const [width, height] of [[2494,1371],[1000,708]]) {
   win.setContentSize(width,height)
   await until('innerWidth===' + width + ' && ' + panelFits)
   if (width === 2494) {
     await until('!document.getElementById("reading-settings").classList.contains("above-preview")')
     await run('document.querySelector("#reading-settings [data-width=fit]").click()')
     await until(panelFits)
     await run('document.querySelector("#reading-settings .reading-reset").click()')
     await until(panelFits)
   }
 }
 await until('document.getElementById("right-panes").offsetWidth===0')
 assert.ok((await measure()).preview>=300)
 await until('document.getElementById("reading-limit").textContent.includes(__layout.previewScroll.clientWidth + " px")')
 win.setContentSize(1360,880)
 await until('innerWidth===1360 && document.querySelectorAll(".backlink-item").length===13')
 await until(panelFits)
 const originalRail = await run('__layout.getState().widths.outline')
 await run('__layout.getState().widths.outline=380;__layout.applyLayout()')
 await until('document.getElementById("reading-settings").getBoundingClientRect().left >= __layout.previewScroll.getBoundingClientRect().right')
 await run('__layout.getState().widths.outline='+originalRail+';__layout.applyLayout()')
 await until(panelFits)
 await run('document.querySelector("#reading-settings .settings-close").click()')
 checks.push('split typesetting stays anchored at 1000, 1360 and 2494 px through rail and full-width changes')
 assert.equal((await measure()).right,after.right)
 checks.push('the narrow split layout temporarily hides the rail and restores all 13 mentions on widening')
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
 const splitHandle=await run('(()=>{const el=document.querySelector("#resizer-editor"),r=el.getBoundingClientRect(),line=getComputedStyle(el,"::before");return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+10),width:r.width,line:line.width,color:line.backgroundColor}})()')
 assert.ok(splitHandle.width>=5 && splitHandle.line==='1px' && splitHandle.color!=='rgba(0, 0, 0, 0)', JSON.stringify(splitHandle))
 const editorWidth=await run('document.querySelector("#editor-pane").offsetWidth')
 const {x,y}=splitHandle
 for (const event of [
   {type:'mousePressed',button:'left',buttons:1,clickCount:1,x,y},
   {type:'mouseMoved',button:'left',buttons:1,x:x-32,y},
   {type:'mouseReleased',button:'left',buttons:0,clickCount:1,x:x-32,y},
 ]) await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',event)
 await until('document.querySelector("#editor-pane").offsetWidth==='+ (editorWidth-32))
 checks.push('the split divider is visible and keeps its full drag target through the pane headers')
 await require(path.join(process.cwd(),'tests','interaction-checks.cjs'))({run,until,contents:win.webContents,checks})
 await run('__layout.getState().collapsed.outline=true;__layout.getState().collapsed.backlink=false;__layout.applyLayout()')
 assert.ok((await measure()).right>0,'Backlinks-only right rail disappeared')
 await run('__layout.getState().collapsed.outline=false;__layout.getState().widths.outline=999999;__layout.getState().widths.sidebar=999999;__layout.getState().widths.editor=999999;__layout.applyLayout();__layout.saveState()')
 win.setSize(780,540);await run('__layout.applyLayout()');const narrow=await measure();assert.ok(narrow.preview>=158&&narrow.doc>=240&&narrow.right<=420,JSON.stringify(narrow))
 checks.push('shared right rail stays bounded with outline hidden, narrow windows and invalid saved widths')
 await until('innerWidth <= 780')
 function toolbarFits() {
   const bar = document.querySelector('#toolbar')
   return bar.scrollWidth <= bar.clientWidth && [...bar.querySelectorAll('button')].every(button => {
     const rect = button.getBoundingClientRect()
     return rect.left >= 0 && rect.right <= innerWidth && rect.width >= 28 && rect.height >= 28
   })
 }
 assert.ok(await run('(' + toolbarFits.toString() + ')()'), 'A toolbar action is clipped at the minimum window width')
 win.showInactive()
 const press = async (name, code, modifiers = 0) => {
   const event = { key: name, windowsVirtualKeyCode: code, modifiers }
   for (const type of ['keyDown', 'keyUp']) await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { ...event, type })
 }
 assert.deepEqual(await run('[...document.querySelectorAll("#toolbar button")].filter(b=>b.offsetWidth).map(b=>b.id)'),
   ['btn-home','btn-file-menu','btn-layout-menu','btn-reading-settings','btn-tools','btn-plugins','btn-settings'])
 await run('document.querySelector("#btn-file-menu").focus()')
 await press(' ', 32)
 await until('document.activeElement.id==="btn-open-file"')
 await press('ArrowDown',40)
 assert.equal(await run('document.activeElement.id'), 'btn-new-file')
 await press('Escape',27)
 await until('document.activeElement.id==="btn-file-menu" && !document.querySelector("#file-menu:popover-open")')
 await press('ArrowRight', 39)
 assert.equal(await run('document.activeElement.id'), 'btn-layout-menu')
 await press(' ',32)
 await until('document.activeElement.matches("[data-layout-mode=custom]")')
 await press('ArrowDown',40)
 await press('ArrowDown',40)
 assert.equal(await run('document.activeElement.id'), 'btn-toggle-editor')
 await press('ArrowDown',40)
 assert.equal(await run('document.activeElement.id'), 'btn-toggle-preview')
 await press('Escape',27)
 await until('document.activeElement.id==="btn-layout-menu"')
 await press('End', 35)
 assert.equal(await run('document.activeElement.id'), 'btn-settings')
 await press('ArrowRight', 39)
 assert.equal(await run('document.activeElement.id'), 'btn-home')
 await press('Tab', 9)
 assert.equal(await run('!!document.activeElement.closest("#toolbar")'), false)
 await press('Tab', 9, 8)
 assert.equal(await run('document.activeElement.id'), 'btn-home')
 checks.push('all toolbar controls fit at minimum width; arrows move between actions and Tab leaves and returns')
 await restart();await until('document.querySelectorAll(".backlink-item").length===13');assert.ok((await measure()).preview>=200)
 checks.push('session restoration cannot restore a zero-width preview')
 await run('window.__completed=[];__layout.onPreviewRendered((c,p)=>__completed.push(p));window.__gate=new Promise(r=>window.__release=r);window.__seen=false;window.__slow=async(c,ctx)=>{if(ctx.filePath.endsWith("B.md")&&!__seen){__seen=true;await __gate}};__layout.registerPostProcessor(__slow,true)')
 await run('window.__pending=__layout.openFile('+JSON.stringify(other)+');void 0')
 await until('__seen');await run('__layout.setTheme(__layout.editor.dark ? "light" : "dark")')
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
 const chapters='# Overview\n\n[TOC]\n\n'+chapterBody+'## Detail\n\n'+chapterBody+'# Last chapter\n\nEnd.'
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
 assert.ok(await run('document.querySelector("#outline .ol-disc[aria-expanded=true] svg use").getAttribute("href")==="#i-chev"'))
 assert.ok(await run('Number(getComputedStyle(document.querySelector("#outline [data-id=overview]")).fontWeight)>Number(getComputedStyle(document.querySelector("#outline [data-id=detail]")).fontWeight)'))
 assert.equal(await run('getComputedStyle(document.getElementById("back-top")).visibility'), 'hidden')
 win.webContents.debugger.attach('1.3')
 const media = value=>win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:value?[{name:'prefers-reduced-motion', value}]:[]})
 await media('no-preference')
 function jumpFromOutline() {
   const scroller = __layout.previewScroll, target = __layout.preview.querySelector('#detail')
   const button = document.querySelector('#outline [data-id=detail] .ol-text')
   button.focus()
   button.click()
   const gap = target.getBoundingClientRect().top - scroller.getBoundingClientRect().top
   const aligned = Math.abs(gap - parseFloat(getComputedStyle(target).scrollMarginTop)) <= 1
   return {aligned, marked:target.getAnimations().some(a=>a.id==='reading-target'), focused:document.activeElement===button}
 }
 const jump = '(' + jumpFromOutline.toString() + ')()'
 assert.deepEqual(await run(jump), {aligned:true,marked:true,focused:true}, 'A distant outline jump should land in one step and mark the destination without stealing focus')
 await expectSection('detail')
 assert.ok(await run('Number(getComputedStyle(document.querySelector("#outline [data-id=detail]")).fontWeight)>Number(getComputedStyle(document.querySelector("#outline [data-id=overview]")).fontWeight)'))
 await until('getComputedStyle(document.getElementById("back-top")).visibility === "visible"')
 assert.equal(await run('document.getElementById("back-top").click();__layout.previewScroll.scrollTop'),0)
 assert.ok(await run('!__layout.preview.querySelector("#detail").getAnimations().some(a=>a.id==="reading-target")'))
 assert.equal(await run('document.querySelector("#preview .document-toc a[href=\\"#detail\\"]").click();location.hash'), '', 'Page links must not scroll the app window or change its URL')
 await expectSection('detail')
 // A second command supersedes an in-flight short scroll, including its marker.
 const nearJump = '__layout.previewScroll.scrollTop-=180;' + jump
 assert.equal((await run(nearJump)).aligned,false, 'Nearby headings should retain spatial context')
 await run('document.getElementById("back-top").click()')
 await expectSection('overview')
 assert.equal(await run('__layout.previewScroll.scrollTop'),0)
 await run(jump)
 await media('reduce')
 assert.deepEqual(await run(nearJump),{aligned:true,marked:false,focused:true},'Reduced motion skips both short scrolls and the destination fade')
 await media('')
 win.webContents.debugger.detach()
 checks.push('long outline and in-page jumps land immediately, keep keyboard focus and respect reduced motion')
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
 await restart()
 await until('typeof __layout!=="undefined" && __layout.runtime.currentFile==='+JSON.stringify(outlineA)+' && !!document.querySelector("#outline .ol-disc")')
 assert.equal(await run('document.querySelector('+JSON.stringify(disclosure)+').getAttribute("aria-expanded")'),'false')
 checks.push('outline follows the scroller, highlights a folded ancestor and the final chapter, and remembers folds per file after restart')

 // Work through the real layout popover so the toolbar, focus return, and
 // saved preferences are exercised alongside responsive and manual changes.
 const click = selector => run('document.querySelector('+JSON.stringify(selector)+').click()')
 const switchLayout = async name => {
   await click('#btn-layout-menu')
   await until('document.querySelector("#layout-menu:popover-open")')
   await click('#layout-menu [data-layout-mode='+name+']')
   assert.equal(await run('document.activeElement.id'),'btn-layout-menu')
   assert.equal(await run('__layout.getState().layoutMode'),name)
 }
 const visible = selector => run('!!document.querySelector('+JSON.stringify(selector)+').offsetWidth')
 const railsSettled = () => until('[...document.querySelectorAll("#sidebar.pane-collapsed, #right-panes.pane-collapsed")].every(el => el.offsetWidth === 0)')
 const panes = async () => {
   await railsSettled()
   return Promise.all(['#sidebar','#editor-pane','#preview-pane','#outline-pane','#backlink-pane'].map(visible))
 }
 const original = await run('__layout.getState().widths')
 mode='empty'
 win.showInactive()
 await switchLayout('reading')
 await railsSettled()
 await click('#btn-reading-settings')
 for (const [width, height] of [[1360,880],[2494,1371],[1000,708]]) {
   win.setContentSize(width,height)
   await until('innerWidth===' + width + ' && ' + panelFits)
 }
 await click('#reading-settings .settings-close')
 checks.push('single-pane typesetting stays below the toolbar button through wide and narrow sizes')
 win.setContentSize(780,540)
 // innerWidth can change before the resize handler runs. Measure only
 // after the reading layout has actually hidden its right rail.
 await until('innerWidth===780 && innerHeight===540 && document.getElementById("right-panes").offsetWidth===0')
 const pageBox = () => run('(()=>{const r=__layout.previewScroll.getBoundingClientRect();return [r.width,r.top,r.height]})()')
 const minimum = await pageBox()
 await click('#btn-reading-settings')
 await until(panelFits)
 await click('#reading-settings [data-width=fit]')
 await until(panelFits)
 assert.ok((await pageBox())[2] >= 245, 'compact settings must leave room to read')
 assert.equal((await pageBox())[0],minimum[0], 'the panel must not narrow the page when previewing full width')
 await click('#reading-settings .reading-reset')
 // Check the same point in the same renderer task. Reduced motion removes
 // the panel from layout immediately, so pointer-events may still be auto.
 function closeAndHitTest() {
   const panel = document.getElementById('reading-settings')
   const button = panel.querySelector('.settings-close')
   const r = button.getBoundingClientRect()
   const hit = () => document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
   const before = hit()
   button.click()
   const after = hit()
   const style = getComputedStyle(panel)
   return {
     hadTarget: button.contains(before),
     closed: !panel.matches(':popover-open'),
     released: !!after && !panel.contains(after),
     inactive: style.display === 'none' || style.pointerEvents === 'none',
   }
 }
 win.webContents.debugger.attach('1.3')
 for (const preference of ['no-preference','reduce']) {
   await media(preference)
   if (preference === 'reduce') await click('#btn-reading-settings')
   await until(panelFits)
   assert.deepEqual(await run('('+closeAndHitTest.toString()+')()'),
     {hadTarget:true,closed:true,released:true,inactive:true}, 'Dismissal must release the pointer immediately with '+preference)
   assert.deepEqual(await pageBox(),minimum)
 }
 await media('')
 win.webContents.debugger.detach()
 checks.push('closing reading settings immediately releases the same hit target with and without motion')
 win.setContentSize(1360,880)
 await until('innerWidth===1360')
 checks.push('reading controls fit above the text at minimum size without changing the available line width')
 await switchLayout('immersive')
 assert.deepEqual(await panes(),[false,false,true,false,false])
 for (const id of ['#resizer-editor','#sidebar-expand','#right-rail-expand']) assert.equal(await visible(id),false)
 await openOutlineFile(file)
 await until('!document.getElementById("reading-progress").hidden')
 await run('__layout.previewScroll.scrollTop=500;document.querySelector("#btn-home").click()')
 await until('!__layout.runtime.currentFile && document.getElementById("reading-progress").hidden')
 assert.equal(await run('JSON.parse(localStorage.getItem("mdr.ui.v1")).scrollByPath['+JSON.stringify(file)+']'),500,'Leaving before the scroll debounce must persist the last reading position')
 const barVisible='!document.querySelector("#titlebar").inert && getComputedStyle(document.querySelector("#titlebar")).opacity==="1"'
 const barHidden='document.querySelector("#titlebar").inert && getComputedStyle(document.querySelector("#titlebar")).opacity==="0"'
 await until('!document.body.classList.contains("immersive") && '+barVisible)
 await click('#home-recent .home-recent-item')
 await until('__layout.runtime.currentFile==='+JSON.stringify(file)+' && !document.getElementById("reading-progress").hidden')
 assert.equal(await run('__layout.previewScroll.scrollTop'),500,'Returning via recents should restore the active tab position')
 await run('(()=>{const s=__layout.previewScroll;s.scrollTop=(s.scrollHeight-s.clientHeight)/2})()')
 await until('document.body.classList.contains("immersive") && document.querySelector("#reading-progress progress").value===50')

 // A restart replaces the webContents and its debugger. Exercise real pointer
 // and keyboard events so popover dismissal and focus use Chromium's defaults.
 const input=win.webContents.debugger
 if (!input.isAttached()) input.attach('1.3')
 await input.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true})
 const movePointer = y => input.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:480,y})
 const clickPage = async () => {
   await movePointer(320)
   for (const type of ['mousePressed','mouseReleased']) {
     await input.sendCommand('Input.dispatchMouseEvent',{type,x:480,y:320,button:'left',clickCount:1})
   }
 }
 const readingPosition = () => run('(()=>{const s=__layout.previewScroll;return [s.clientHeight,s.getBoundingClientRect().top,s.scrollTop,document.querySelector("#reading-progress progress").value]})()')
 const halfway=await readingPosition()
 await clickPage()
 await until(barHidden)
 assert.ok(halfway[0]>=await run('innerHeight-42'), 'Hidden controls must give space back to the document')
 assert.ok(await run('document.querySelector("#reading-progress progress").offsetWidth===innerWidth'))
 await run('__layout.editor.onSaveError(new Error("disk full"))')
 assert.ok(await run('document.querySelector("#save-retry").offsetWidth && document.querySelector("#statusbar").offsetHeight>=30'), 'A failed save must remain actionable')
 await run('__layout.editor.onDirtyChange(false)')
 assert.deepEqual(await readingPosition(),halfway)
 await movePointer(4)
 await until(barVisible)
 assert.ok(await run('document.querySelector("#back-top.show").getBoundingClientRect().bottom < document.querySelector("#statusbar").getBoundingClientRect().top'), 'The floating status bar must not cover Back to top')
 assert.deepEqual(await readingPosition(),halfway)
 await movePointer(320)
 await run('__layout.previewScroll.focus({preventScroll:true})')
 await press('Tab',9,8)
 await new Promise(resolve=>setTimeout(resolve,1300))
 assert.ok(await run(barVisible+' && document.activeElement.id==="btn-ai-reader"'), 'Tabbing into the revealed controls should keep keyboard focus')
 await clickPage()
 await run('(()=>{const image=document.createElement("img");image.hidden=true;__layout.preview.append(image);image.click();image.remove()})()')
 await until('document.body.classList.contains("lb-open")')
 await new Promise(resolve=>setTimeout(resolve,1200))
 await press('Escape',27)
 await until('!document.body.classList.contains("lb-open")')
 await until(barHidden)
 assert.deepEqual(await readingPosition(),halfway)
 await press('F6',117)
 await until(barVisible+' && document.activeElement.id==="btn-layout-menu"')
 await press(' ',32)
 await until('document.querySelector("#layout-menu:popover-open")')
 // Keep the menu open beyond the idle timeout.
 await new Promise(resolve=>setTimeout(resolve,2500))
 assert.ok(await run(barVisible+' && !!document.querySelector("#layout-menu:popover-open")'))
 await press('Escape',27)
 await until('!document.querySelector("#layout-menu:popover-open")')
 assert.equal(await run('__layout.getState().layoutMode'),'immersive')
 assert.deepEqual(await readingPosition(),halfway)
 await press('ArrowRight',39)
 await until('document.activeElement.id==="btn-reading-settings"')
 await press(' ',32)
 await until('document.activeElement.matches("#reading-settings:popover-open input:checked")')
 await until(panelFits)
 assert.equal((await readingPosition())[2],halfway[2], 'opening layout moved the reading position')
 const firstVisible = () => run('(()=>{const top=__layout.previewScroll.getBoundingClientRect().top;return [...__layout.preview.children].findIndex(el=>el.getBoundingClientRect().bottom>top)})()')
 const paragraph = await firstVisible()
 await press('ArrowRight',39)
 await until('__layout.getState().readingFont==="serif"')
 await run('document.getElementById("reading-spacing").focus()')
 await press('ArrowRight',39)
 assert.equal(await run('__layout.getState().readingLineHeight'),2)
 await new Promise(resolve=>setTimeout(resolve,1200))
 assert.ok(await run(barVisible + ' && !!document.querySelector("#reading-settings:popover-open")'))
 assert.equal(await firstVisible(),paragraph)
 const slider = await run('(()=>{const r=document.getElementById("reading-spacing").getBoundingClientRect();return {x:Math.round(r.left+r.width*.6),y:Math.round(r.top+r.height/2)}})()')
 await input.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,...slider})
 slider.x -= 80
 await input.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,...slider})
 await until('parseFloat(__layout.preview.style.getPropertyValue("--reading-line-height"))<1.9')
 await input.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,...slider})
 assert.equal(await firstVisible(),paragraph)
 await click('#reading-settings .reading-reset')
 assert.equal(await firstVisible(),paragraph)
 await press('Escape',27)
 await until('!document.querySelector("#reading-settings:popover-open") && document.activeElement.id==="btn-reading-settings"')
 assert.deepEqual((await readingPosition()).slice(0,2),halfway.slice(0,2),'dismissing layout left a gap above the document')
 assert.equal(await run('__layout.getState().layoutMode'),'immersive')
 await press(' ',32)
 await until('document.querySelector("#reading-settings:popover-open")')
 await click('#btn-reading-settings')
 await until('!document.querySelector("#reading-settings:popover-open")')
 await click('#btn-reading-settings')
 await until('document.querySelector("#reading-settings:popover-open")')
 await clickPage()
 await until('!document.querySelector("#reading-settings:popover-open")')
 assert.equal(await run('__layout.getState().layoutMode'),'immersive')
 checks.push('reading layout keeps the paragraph in view, accepts arrow keys, closes on Escape, toggle or an outside click and preserves immersive mode')
 await press('Escape',27)
 await until('__layout.getState().layoutMode==="reading" && !document.body.classList.contains("immersive") && '+barVisible)
 checks.push('immersive controls hide, reveal at the top edge and via F6, preserve geometry and progress, and respect Escape in the layout menu')
 assert.deepEqual(await panes(),[true,false,true,true,false])
 assert.ok(await run('__layout.previewScroll.scrollTop>1000'))
 assert.ok(await run('document.querySelector("#btn-file-menu").hidden && document.querySelector("#library-file-menu").offsetWidth>0'))
 await run('document.querySelector("#library-file-menu").focus()')
 await press(' ',32)
 await until('document.activeElement.id==="btn-open-file"')
 await press('ArrowDown',40)
 assert.equal(await run('document.activeElement.id'),'btn-new-file')
 await press('Escape',27)
 await until('document.activeElement.id==="library-file-menu" && !document.querySelector("#file-menu:popover-open")')
 checks.push('the shared file menu follows the library and Escape returns to its active trigger')
 await run('__layout.previewScroll.scrollTop=__layout.previewScroll.scrollHeight')
 await until('document.querySelector("#reading-progress progress").value===100')
 await click('#btn-home')
 await until('!__layout.runtime.currentFile && document.getElementById("reading-progress").hidden')
 checks.push('progress meter tracks halfway, the final paragraph and returning home')
 await openOutlineFile(nested)
 assert.deepEqual(await run('[...document.querySelectorAll("#breadcrumb button")].map(b=>b.textContent)'),['Project','Notes'])
 await click('#btn-toggle-sidebar')
 for (const [index, folder] of [path.join(lib,'Project'),path.dirname(nested)].entries()) {
   await run('document.querySelectorAll("#breadcrumb button")['+index+'].click()')
   assert.equal(await run('document.querySelector(".tree-row.flash")?.dataset.path'),folder)
 }
 checks.push('each ancestor in the path reveals its own folder and reopens the library')
 await click('#btn-layout-menu')
 await click('#btn-toggle-backlink')
 await run('document.querySelector("#layout-menu").hidePopover()')
 await until('document.querySelector("#backlink-list.no-relations")')
 assert.ok(await run('document.getElementById("backlink-pane").offsetHeight<=46'))
 assert.ok(await run('document.getElementById("backlink-count").textContent==="0" && document.getElementById("backlink-count").offsetWidth>0'))
 await click('#right-rail-collapse')
 assert.ok(await run('document.querySelector("#right-panes").inert && !document.querySelector("#right-rail-expand").hidden'))
 assert.deepEqual(await panes(),[true,false,true,false,false])
 await click('#right-rail-expand')
 await until('document.querySelector("#backlink-list.no-relations")')
 assert.deepEqual(await panes(),[true,false,true,true,true])
 await run('__layout.getState().widths.sidebar=242;__layout.applyLayout()')
 await switchLayout('writing')
 assert.deepEqual(await panes(),[false,true,true,false,false])
 function railControlsFit() {
   const rect = id => document.getElementById(id).getBoundingClientRect()
   const tabs = rect('tabbar'), left = rect('sidebar-expand'), right = rect('right-rail-expand')
   const body = rect('doc-body')
   return left.width >= 24 && left.right <= tabs.left && left.bottom <= body.top &&
     (!right.width || (right.left >= tabs.right && right.bottom <= body.top))
 }
 assert.ok(await run('('+railControlsFit.toString()+')()'))
 await click('#btn-toggle-outline')
 for (const width of [760,780,820,900,901,1041]) {
   win.setSize(width,650)
   await until('innerWidth==='+width)
   await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
   assert.ok(await run('('+toolbarFits.toString()+')()'),'Writing toolbar clipped at '+width)
   assert.ok((await measure()).preview>=250,'Preview squeezed at '+width)
   assert.ok(await run('('+railControlsFit.toString()+')()'),'A rail button overlaps the document or tabs at '+width)
   if (width===820) {
     await click('#sidebar-expand')
     assert.ok(await visible('#sidebar'))
     assert.equal(await run('document.activeElement.id'),'sidebar-collapse')
     assert.ok(await run('document.querySelector("#btn-file-menu").hidden && document.querySelector("#library-file-menu").offsetWidth>=28'))
     await click('#sidebar-collapse')
     assert.equal(await run('document.activeElement.id'),'sidebar-expand')
     assert.ok(await visible('#btn-file-menu'))
     assert.ok(await run('document.querySelector("#sidebar").inert'))
     await railsSettled()
     assert.equal(await visible('#sidebar'),false)
     await run('document.querySelector("#sidebar-expand").dispatchEvent(new MouseEvent("click",{bubbles:true,detail:1}))')
     assert.ok(await visible('#sidebar'))
     assert.notEqual(await run('document.activeElement.id'),'sidebar-collapse','Mouse activation should not trigger the opposite action hint')
     await click('#sidebar-collapse')
   }
 }
 checks.push('rail buttons stay clear of tabs and line numbers, and transfer focus at 820px')
 win.setSize(1360,880)
 await until('innerWidth>1080')
 await switchLayout('reading')
 assert.deepEqual(await panes(),[true,false,true,true,true])
 assert.equal(await run('document.querySelector("#sidebar").offsetWidth'),242)
 await switchLayout('custom')
 assert.deepEqual(await run('__layout.getState().widths'),original)
 await switchLayout('immersive')
 await openOutlineFile(file)
 await run('__layout.previewScroll.scrollTop=780')
 await until('__layout.getState().scrollByPath[__layout.runtime.currentFile]===780')
 await restart()
 win.showInactive()
 assert.deepEqual(await panes(),[false,false,true,false,false])
 assert.equal(await run('__layout.previewScroll.scrollTop'),780,'Restart should restore saved progress in the visible preview')
 checks.push('immersive reading retains the tab position from recents and scroll progress after restart')
 await switchLayout('writing')
 assert.deepEqual(await panes(),[false,true,true,true,false])
 await until('__layout.editor.lineAtTop()>1')
 await run('__layout.previewScroll.scrollTop=1050')
 await until('__layout.getState().scrollByPath[__layout.runtime.currentFile]===1050')
 await click('#btn-home')
 await until('!__layout.runtime.currentFile')
 await click('#home-recent .home-recent-item')
 await until('__layout.runtime.currentFile==='+JSON.stringify(file)+' && __layout.editor.lineAtTop()>1')
 // Wait beyond the scroll-save debounce. A smooth editor animation used to
 // feed the closest Markdown block back into the preview and lose exact offsets.
 await new Promise(resolve=>setTimeout(resolve,500))
 assert.equal(await run('__layout.previewScroll.scrollTop'),1050)
 checks.push('split writing keeps exact reading offsets while the editor follows the active block')
 await click('#btn-layout-menu')
 await click('#layout-reset')
 assert.deepEqual(await panes(),[false,true,true,false,false])
 await switchLayout('custom')
 checks.push('layout profiles retain manual changes across restart, compress empty links and fit narrow windows')

 await require(path.join(process.cwd(),'tests','immersive-checks.cjs'))({win,run,until,press,switchLayout,panes,checks,other})

 await require(path.join(process.cwd(),'tests','focus-checks.cjs'))({lib,openOutlineFile,run,until,switchLayout,checks,win})
 await require(path.join(process.cwd(),'tests','reading-find-checks.cjs'))({lib,openOutlineFile,run,until,switchLayout,checks,win})
 await require(path.join(process.cwd(),'tests','reading-position-checks.cjs'))({lib,openOutlineFile,run,click,switchLayout,checks})

 const sample=path.join(lib,'Typography.md')
 await fs.writeFile(sample,'# Typography\n\n[Top](#typography)\n\n> [!NOTE]\n> **Bold text**\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n~~~js\nconst n = 1\n~~~\n\n'+'Paragraph.\n\n'.repeat(80))
 await openOutlineFile(sample)
 await until('__layout.previewScroll.scrollTop===0 && __layout.editor.lineAtTop()===1')
 await until('getComputedStyle(document.querySelector("#preview-pane > .pane-heading")).boxShadow==="none"')
 checks.push('opening a fresh document after a scrolled one starts both panes at the first line')
 await until('!!document.querySelector(".cm-md-heading") && !!document.querySelector("#preview .md-callout") && !!document.querySelector("#preview th")')
 assert.ok(await run('["#preview th","#preview td"].every(s=>{const t=getComputedStyle(document.querySelector(s));return t.borderLeftWidth==="0px" && t.borderRightWidth==="0px" && parseFloat(t.borderBottomWidth)>0})'))
 const luminance = value => {
   const rgb = Array.isArray(value) ? value : value.match(/[\d.]+/g).slice(0, 3)
   const channels = rgb.map(x => Number(x) / 255)
   const linear = channels.map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)
   return linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722
 }
 const contrast = ([text, background]) => {
   const a = luminance(text), b = luminance(background)
   return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
 }
 // Composite translucent backgrounds and color-mix() ink into sRGB pixels in Chromium.
 function visibleColors(labelSelector, panelSelector) {
   const panel = document.querySelector(panelSelector)
   const label = document.querySelector(labelSelector)
   const ctx = document.createElement('canvas').getContext('2d', {willReadFrequently:true})
   const paint = color => {
     ctx.fillStyle = color
     ctx.fillRect(0, 0, 1, 1)
     return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3)
   }
   paint(getComputedStyle(panel).backgroundColor)
   const style = getComputedStyle(label)
   const background = paint(style.backgroundColor)
   ctx.globalAlpha = Number(style.opacity)
   return [paint(style.color), background]
 }
 const colors = (label, panel) => run('('+visibleColors.toString()+')('+JSON.stringify(label)+','+JSON.stringify(panel)+')')
 await run('document.dispatchEvent(new CustomEvent("mdr-test-palette",{detail:{mode:"files"}}))')
 await until('document.activeElement.matches(".palette-input")')
 const dialogFont = await run('getComputedStyle(document.querySelector("#palette-title")).font')
 assert.ok(await run('document.querySelector(".palette-close").offsetWidth>=32'))
 await click('.palette-close')
 assert.equal(await run('!!document.querySelector(".palette-overlay")'),false)
 for (const [action, panel, close] of [['plugins','#pc-overlay.visible','.pc-close'],['check-updates','.ink-update-overlay:not([hidden])','.ink-update-close']]) {
   await run('document.getElementById("btn-reading-settings").focus();document.getElementById("btn-reading-settings").click()')
   await until('document.activeElement.matches("#reading-settings:popover-open input:checked")')
   win.webContents.send('menu',action)
   await until('!!document.querySelector('+JSON.stringify(panel)+') && !document.querySelector("#reading-settings:popover-open")')
   await click(close)
   await until('document.activeElement.id==="btn-reading-settings"')
 }
 checks.push('native plugin and update menus dismiss reading settings and return focus to the visible trigger')
 await run('__layout.setTheme("auto")')
 await run('document.getElementById("btn-settings").focus();document.getElementById("btn-settings").click()')
 await until('document.activeElement.matches("#app-settings input:is([name=day-theme],[name=night-theme]):checked")')
 for (const title of ['#settings-heading','#pc-heading','#ink-update-label']) {
   assert.equal(await run('getComputedStyle(document.querySelector('+JSON.stringify(title)+')).font'),dialogFont,title)
 }
 assert.ok(await run('document.querySelector("#follow-system").checked && document.body.dataset.theme === (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")'))
 await click('#follow-system')
 for (const theme of ['light','sepia','green','xuan','mist','dark','midnight','inkstone']) {
   await run('document.querySelector('+JSON.stringify('#app-settings input[value="'+theme+'"]')+').click()')
   assert.equal(await run('document.body.dataset.theme'),theme)
   const tick = await run('(()=>{const swatch=document.querySelector(".theme-options :checked + .theme-swatch");const mark=getComputedStyle(swatch,"::after");return [mark.backgroundColor,getComputedStyle(swatch).backgroundColor]})()')
   assert.ok(contrast(tick) >= 4.5, theme + ' swatch check ' + tick)
   assert.equal(await run('__layout.editor.dark'),['dark','midnight','inkstone'].includes(theme))
   assert.equal(await run('getComputedStyle(document.querySelector(".cm-md-heading")).textDecorationLine'),'none')
   assert.equal(await run('getComputedStyle(document.querySelector("#preview .md-callout")).getPropertyValue("--callout-tint").trim()'),['dark','midnight','inkstone'].includes(theme)?'14%':'7%')
   await until('!!document.querySelector("#preview a") && !!document.querySelector(".cm-lineNumbers .cm-gutterElement:not(:first-child):not(.cm-activeLineGutter)")')
   for (const [label,panel] of [
     ['.theme-options label:has(input:checked)','#app-settings'],['#library-count','#sidebar'],['.status-shortcut kbd','#statusbar'],
     ['#editor-pane .pane-heading','#editor-pane'],['#editor-pane .pane-heading small','#editor-pane'],
     ['.cm-md-mark','#editor-pane'],
     ['.cm-lineNumbers .cm-gutterElement:not(:first-child):not(.cm-activeLineGutter)','#editor-pane'],
     ['#preview a','#preview-pane'], ['#ink-update-description','.ink-update-panel'],
     ['.ink-update-footer p','.ink-update-footer'],['#layout-menu h2','#layout-menu'],
   ]) {
     const pair = await colors(label,panel)
     assert.ok(contrast(pair) >= 4.5, theme + ' ' + label + ' ' + pair)
   }
   for (const id of ['empty-new-file', 'empty-open-folder']) {
     const action = await run('(()=>{const s=getComputedStyle(document.getElementById('+JSON.stringify(id)+'));return [s.color,s.backgroundColor]})()')
     assert.ok(contrast(action) >= 4.5, theme + ' ' + id + ' ' + action)
   }
   await run('__layout.editor.onDirtyChange(true)')
   const saveColors = () => colors('#save-state','#statusbar')
   const pending = await saveColors()
   await run('__layout.editor.onSaveError(new Error("disk full"))')
   const failed = await saveColors()
   assert.notDeepEqual(pending[0], failed[0], theme)
   assert.ok(contrast(pending)>=4.5 && contrast(failed)>=4.5, theme + ' status ' + [pending,failed])
   assert.equal(await run('document.querySelector("#save-retry").hidden'),false)
   await run('__layout.editor.onDirtyChange(false)')
   const saved = await saveColors()
   assert.ok(contrast(saved)>=4.5, theme + ' saved ' + saved)
   assert.equal(await run('document.querySelector("#save-retry").hidden'),true)
 }
 checks.push('all eight palettes keep headings, update notes, line numbers, links, library actions, shortcuts and save status legible')
 assert.ok(await run('document.getElementById("settings-reading").hidden && !document.getElementById("btn-reading-settings").hidden'))
 await run('document.getElementById("app-settings").hidePopover()')
 await click('#btn-home')
 await until('!__layout.runtime.currentFile && !document.getElementById("settings-reading").hidden')
 win.setContentSize(780,540)
 await until('innerWidth===780 && innerHeight===540')
 await run('document.getElementById("btn-settings").focus();document.getElementById("btn-settings").click()')
 win.webContents.debugger.attach('1.3')
 await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true})
 await until('document.activeElement.matches("#app-settings input[value=inkstone]:checked")')
 // Pick two papers before Chromium captures the first one. A skipped
 // transition still invokes its callback, which must not undo the last pick.
 async function rapidPick(first, last) {
   const original = document.startViewTransition
   const pending = []
   document.startViewTransition = function (change) {
     const transition = original.call(document, change)
     pending.push(transition.finished)
     return transition
   }
   try {
     for (const paper of [first,last]) {
       const radio = document.querySelector('#app-settings input[value='+paper+']')
       radio.focus()
       radio.click()
     }
     await Promise.all(pending)
     return [pending.length, document.body.dataset.theme, document.activeElement.value]
   } finally { delete document.startViewTransition }
 }
 await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]})
 assert.deepEqual(await run('('+rapidPick.toString()+')("xuan","inkstone")'),[1,'inkstone','inkstone'])
 checks.push('rapid paper changes keep the last selection and keyboard focus even when a snapshot is pending')
 assert.ok(await run('(()=>{const el=document.getElementById("app-settings");return el.scrollHeight<=el.clientHeight && el.scrollWidth<=el.clientWidth})()'), 'Appearance and services must fit at 780 x 540')
 await press('ArrowRight',39)
 await until('__layout.getState().theme==="light" && document.activeElement.matches("input[value=light]:checked")')
 await press('Tab',9)
 await until('document.activeElement.matches("[name=accent]:checked")')
 await press('Tab',9)
 await until('document.activeElement.id==="settings-reading"')
 await press(' ',32)
 await until('document.querySelector("#reading-settings:popover-open") && !document.querySelector("#app-settings:popover-open")')
 assert.equal(await run('getComputedStyle(document.querySelector("#reading-heading")).font'),dialogFont)
 assert.ok(await run('document.querySelector("#reading-settings .reading-sample").offsetHeight > 0'))
 assert.ok(await run('(()=>{const el=document.getElementById("reading-settings");return el.scrollHeight<=el.clientHeight && el.scrollWidth<=el.clientWidth})()'))
 checks.push('reading layout fits the minimum window and shares the title style of search, settings, plugin and update dialogs')
 await press('Escape',27)
 await until('!document.querySelector("#reading-settings:popover-open") && document.activeElement.id==="btn-settings"')
 await press(' ',32)
 await until('document.activeElement.matches("#app-settings input[value=light]:checked")')
 // Open and dismiss the reading popover in one turn. Its queued toggle
 // event must not steal focus from the reopened settings.
 const reopenImmediately = () => {
   document.getElementById('settings-reading').click()
   document.querySelector('#reading-settings:popover-open').hidePopover()
   document.getElementById('btn-settings').click()
 }
 await run('(' + reopenImmediately.toString() + ')()')
 await until('!document.querySelector("#reading-settings:popover-open")')
 assert.ok(await run('document.activeElement.matches("#app-settings input[value=light]:checked")'), 'A delayed close stole focus from the reopened settings')
 await press('Escape',27)
 await until('!document.querySelector("#app-settings:popover-open") && document.activeElement.id==="btn-settings"')
 checks.push('settings follows system, supports native radio arrow keys and returns focus from reading layout and Escape')
 await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
 await click('#btn-settings')
 assert.deepEqual(await run('('+rapidPick.toString()+')("inkstone","light")'),[0,'light','light'])
 assert.equal(await run('getComputedStyle(document.getElementById("app-settings")).transitionDuration'),'0s')
 assert.ok(await run('getComputedStyle(document.querySelector("#app-settings")).animationName==="none" && getComputedStyle(document.querySelector("#sidebar")).transitionDuration==="0s"'))
 await click('#app-settings .settings-close')
 checks.push('reduced motion skips paper snapshots, popover animations and rail transitions')

 await fs.mkdir(path.join(process.cwd(),'verify'),{recursive:true});await fs.writeFile(path.join(process.cwd(),'verify','workspace-layout.png'),(await win.webContents.capturePage()).toPNG())
 await require(path.join(process.cwd(),'tests','appearance-checks.cjs'))({run, click, until, restart, contrast, checks, contents: () => win.webContents})
 console.log('LAYOUT_UI PASS '+JSON.stringify({checks}));clearTimeout(timer);finish(0)
}).catch(e=>{console.error(e);finish(1)})
`
 await writeFile(path.join(temp,'worker.cjs'),worker)
 const env={...process.env,NODE_PATH:path.join(root,'node_modules')};delete env.ELECTRON_RUN_AS_NODE
 await mkdir('verify',{recursive:true})
 execFileSync(createRequire(import.meta.url)('electron'),[path.join(temp,'worker.cjs'),temp,'--disable-gpu'],{env,cwd:root,stdio:'inherit',timeout:75000})
}finally{await rm(temp,{recursive:true,force:true})}
