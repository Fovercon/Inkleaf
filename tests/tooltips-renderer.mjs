import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url))
const temporary = await mkdtemp(path.join(os.tmpdir(), 'inkleaf-tooltips-'))
try {
  await build({ stdin: { resolveDir: root, contents: `
import './src/renderer/styles/app.css'
import {setupTooltips} from './src/renderer/src/tooltips'
import {setupPlatformUi} from './src/renderer/src/platform'
import {setupLayoutMenu, updateLayoutMenu} from './src/renderer/src/layoutModes'
import {toolDialog} from './src/renderer/src/toolDialog'
window.mdr={platform:new URL(location.href).searchParams.get('platform')||'darwin'}
setupLayoutMenu(()=>{},()=>{});updateLayoutMenu()
window.openTool=(stacked=false)=>toolDialog(stacked?'处理保存冲突':'示例',false,stacked)
window.openForm=(delayed=false,preferSecond=false)=>{
  const d=window.openTool()
  const fill=()=>{
    d.body.innerHTML='<input disabled><input id="first"><input id="second">'
    if(preferSecond)d.body.querySelector('#second').focus()
  }
  if(delayed)window.loaded=d.run(async()=>{await new Promise(resolve=>window.release=resolve);fill()})
  else fill()
}
setupPlatformUi();setupTooltips();window.hintsReady=true
` }, bundle: true, platform: 'browser', format: 'esm', outfile: path.join(temporary, 'renderer.js') })
  await writeFile(path.join(temporary, 'index.html'), await readFile(path.join(root, 'src/renderer/index.html')))
  const worker = String.raw`
const {app,BrowserWindow}=require('electron')
const fs=require('node:fs/promises'),path=require('node:path')
app.setPath('userData',process.argv[3])
let code=0
app.on('will-quit',()=>{if(code)app.exit(code)})
function finish(value){code=value;for(const win of BrowserWindow.getAllWindows())win.destroy();app.quit()}
app.whenReady().then(async()=>{
 const timer=setTimeout(()=>{console.error('TOOLTIPS_UI timed out');finish(1)},30000)
 const win=new BrowserWindow({width:1180,height:820,show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}})
 await win.loadFile(process.argv[2]);win.showInactive()
 win.webContents.debugger.attach('1.3');await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true})
 win.webContents.on('console-message',(_event,_level,message)=>console.log('TOOLTIP_RENDERER',message))
 const js=async code=>{
   try{return await win.webContents.executeJavaScript(code)}
   catch(error){
     const state=await win.webContents.executeJavaScript('JSON.stringify({ready:window.hintsReady,active:document.activeElement?.id,tooltip:document.getElementById("ink-button-tooltip")?.textContent,open:document.getElementById("ink-button-tooltip")?.matches(":popover-open")})').catch(()=>'<page unavailable>')
     throw Error(String(error)+'; expression='+code+'; state='+state)
   }
 }
 await js('(async()=>{while(!window.hintsReady)await new Promise(r=>setTimeout(r,10))})()')
 const pause=ms=>new Promise(r=>setTimeout(r,ms))
 const assert=(v,m)=>{if(!v)throw Error(m)}
 const move=async (x,y)=>win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x,y})
 const moveTo=async selector=>{
   await move(5,300)
   const p=await js('(()=>{const r=document.querySelector('+JSON.stringify(selector)+').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()')
   await move(p.x,p.y)
 }
 const hover=async selector=>{
   await moveTo(selector)
   for(let i=0;i<80;i++) {
     const ready=await js('(()=>{const t=document.getElementById("ink-button-tooltip"),b=document.querySelector('+JSON.stringify(selector)+');return t?.matches(":popover-open")&&b?.getAttribute("aria-describedby")?.includes(t.id)})()')
     if(ready)return
     await pause(25)
   }
   throw Error('Tooltip did not appear for '+selector+'; text='+await hint())
 }
 const hint=()=>js('document.getElementById("ink-button-tooltip").matches(":popover-open")?document.getElementById("ink-button-tooltip").textContent:null')
 const expectQuiet=async selector=>{
   const button='document.querySelector('+JSON.stringify(selector)+')'
   assert(await js('document.activeElement==='+button),'Missing initial focus on '+selector)
   await pause(250)
   assert((await hint())===null,'Autofocus opened a tooltip on '+selector)
   // Verify the trusted event used by the tooltip handler. Xvfb may reset
   // CSS :hover after the pointer has entered a native popover.
   await js('window.receivedHover=false;'+button+'.addEventListener("pointerover",e=>{window.receivedHover=e.isTrusted},{once:true})')
   await moveTo(selector);await pause(500)
   assert(await js('window.receivedHover'),'Pointer missed '+selector)
   assert((await hint())===null&&await js('!'+button+'.hasAttribute("aria-describedby")'),'Redundant tooltip on '+selector)
 }
 const checks=[]
 await js('document.getElementById("btn-file-menu").click()')
 await hover('#btn-open-folder')
 assert((await hint())?.includes('作为书库浏览')&&(await hint()).includes('⇧⌘O'),'Mouse hover missed purpose or macOS shortcut')
 assert(await js('document.getElementById("btn-open-folder").getAttribute("aria-describedby").includes("ink-button-tooltip")&&!document.getElementById("btn-open-folder").hasAttribute("title")'),'Tooltip description missing or duplicate native title')
 await win.loadFile(process.argv[2],{query:{platform:'linux'}})
 await js('(async()=>{while(!window.hintsReady)await new Promise(r=>setTimeout(r,10))})()')
 await js('document.getElementById("btn-file-menu").click()')
 await hover('#btn-open-file')
 assert((await hint())?.includes('Ctrl+O')&&!(await hint()).includes('⌘'),'Linux shortcut was displayed as macOS: '+await hint())
 await win.loadFile(process.argv[2])
 await js('(async()=>{while(!window.hintsReady)await new Promise(r=>setTimeout(r,10))})()')
 checks.push('real pointer hover explains icon actions and platform shortcuts')
 await js('document.getElementById("btn-toggle-editor").setAttribute("aria-pressed","true")')
 await js('document.getElementById("btn-layout-menu").click()')
 await hover('#btn-toggle-editor');assert((await hint()).startsWith('收起编辑面板'),'Visible pane hint inaccurate')
 await js('document.getElementById("btn-toggle-editor").setAttribute("aria-pressed","false")');await pause(50)
 assert((await hint()).startsWith('展开编辑面板'),'Hint did not update with state')
 checks.push('panel hints track live state')
 await js('document.getElementById("layout-menu").hidePopover();document.getElementById("btn-settings").click()')
 await js('const updates=document.getElementById("btn-updates");updates.title="检查软件版本";updates.focus()');await pause(200)
 await js('document.getElementById("btn-updates").title="新版本已就绪，点击安装"');await pause(50)
 assert((await hint())==='新版本已就绪，点击安装','Live update title was stale: '+JSON.stringify(await js('({hint:document.getElementById(\"ink-button-tooltip\").textContent,open:document.getElementById(\"ink-button-tooltip\").matches(\":popover-open\"),active:document.activeElement.id,title:document.getElementById(\"btn-updates\").getAttribute(\"title\")})')))
 await js('document.getElementById("btn-updates").click()');assert((await hint())===null,'Click left a tooltip open')
 assert(await js('document.getElementById("btn-updates").title.includes("新版本已就绪")'),'Latest native title not restored')
 await js('document.getElementById("app-settings").hidePopover()')
 checks.push('update status and click dismissal preserve current titles')
 await js('document.getElementById("btn-tools").focus()');await pause(200)
 assert((await hint())?.includes('历史恢复'),'Keyboard focus has no hint')
 await js('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))')
 assert((await hint())===null,'Escape did not dismiss')
 checks.push('keyboard focus shows hints and Escape dismisses')
 await js('document.getElementById("btn-layout-menu").click()')
 await expectQuiet('#layout-menu [data-layout-mode=custom]')
 await hover('#btn-toggle-backlink')
 assert((await hint()).includes('⌘4'),'Menu action lost its shortcut')
 await js('document.getElementById("layout-menu").hidePopover()');await pause(100)
 assert((await hint())===null&&await js('!document.getElementById("btn-toggle-backlink").hasAttribute("aria-describedby")'),'Closed menu left a hint open')
 await js('document.getElementById("btn-tools").focus();window.openTool();void 0')
 await expectQuiet('dialog.knowledge-dialog .tool-actions button')
 await hover('dialog.knowledge-dialog .tool-close')
 assert((await hint())==='关闭示例','Header dismiss button lacks a useful accessible name')
 await js('document.querySelector("dialog.knowledge-dialog .tool-close").click()')
 assert(await js('!document.querySelector("dialog[open]")&&document.activeElement.id==="btn-tools"'),'Header dismissal did not restore focus')
 checks.push('layout menu and tool dialog labels stay quiet on autofocus and hover')
 await move(5,300)
 await js('window.openForm()')
 assert(await js('document.activeElement.id==="first"'),'First enabled form field missed focus')
 await js('window.openTool(true);void 0')
 assert(await js('document.querySelectorAll("dialog[open]").length===2 && document.activeElement.closest("dialog").getAttribute("aria-labelledby")==="conflict-heading"'),'Nested conflict dialog lost its label or focus')
 await js('document.querySelector("#conflict-heading + .tool-close").click()')
 assert(await js('document.activeElement.id==="first" && document.querySelectorAll("dialog[open]").length===1'),'Closing child lost parent form focus')
 await js('document.querySelector("dialog[open]").close();window.openForm(true)')
 assert(await js('document.querySelectorAll("dialog[open][aria-busy=true] button:disabled").length===2'),'Busy tool left a dismiss button enabled')
 await js('document.querySelector("dialog[open] .tool-close").click()')
 assert(await js('!document.querySelector("dialog[open]").dispatchEvent(new Event("cancel",{cancelable:true}))'),'Busy tool allowed cancellation')
 await js('window.release();window.loaded')
 assert(await js('document.activeElement.id==="first" && document.querySelectorAll("dialog[open] button:enabled").length===2'),'Async form did not restore controls and focus')
 await js('document.querySelector("dialog[open]").close();window.openForm(true,true)')
 await js('window.release();window.loaded')
 assert(await js('document.activeElement.id==="second"'),'Late form completion stole explicitly assigned focus')
 await js('document.querySelector("dialog[open]").close()')
 checks.push('tool dialogs guard busy actions, restore nested focus and respect explicit field focus')
 await js('document.body.insertAdjacentHTML(\'beforeend\',\'<dialog id="hint-dialog"><button id="dynamic-action" title="动态按钮：复制写法" aria-describedby="existing-help">✕</button><button id="plain" title="关闭">关闭</button><p id="existing-help">保留说明</p></dialog>\');document.getElementById("hint-dialog").showModal()')
 await pause(250)
 assert((await hint())===null&&await js('document.activeElement.id==="dynamic-action"'),'Dialog autofocus triggered an icon hint')
 await js('document.getElementById("plain").focus()')
 await expectQuiet('#plain')
 assert(await js('!document.getElementById("plain").hasAttribute("title")'),'Duplicate native title left on hover')
 await js('document.getElementById("plain").title="关闭当前对话框"');await pause(50)
 assert((await hint())==='关闭当前对话框','Additional information did not appear')
 await js('document.getElementById("plain").title="关闭"');await pause(50)
 assert((await hint())===null&&await js('!document.getElementById("plain").hasAttribute("aria-describedby")'),'Repeated title left a stale hint')
 await move(5,300);await pause(50)
 assert(await js('document.getElementById("plain").title==="关闭"'),'Plain button lost its title on pointer exit')
 await js('document.getElementById("dynamic-action").focus()')
 await pause(200)
 assert((await hint())==='动态按钮：复制写法','Dynamic dialog hint missing: '+JSON.stringify(await js('({text:document.getElementById(\"ink-button-tooltip\").textContent,active:document.activeElement.id,open:document.getElementById(\"ink-button-tooltip\").matches(\":popover-open\"),parent:document.getElementById(\"ink-button-tooltip\").parentElement.tagName,title:document.getElementById(\"dynamic-action\").getAttribute(\"title\")})')))
 assert(await js('document.getElementById("hint-dialog").contains(document.getElementById("ink-button-tooltip"))&&document.getElementById("dynamic-action").getAttribute("aria-describedby").includes("existing-help")'),'Modal top layer or existing ARIA description lost')
 await js('document.getElementById("dynamic-action").blur();document.getElementById("hint-dialog").remove()');await pause(50)
 assert((await hint())===null,'Detached target left a stale tooltip')
 checks.push('dynamic modal buttons keep ARIA descriptions and clean up on removal')
 // Pointer must leave the prior toolbar control before returning.
 await move(5,300);await pause(30)
 await hover('#btn-tools')
 assert(await js('(()=>{const r=document.getElementById("ink-button-tooltip").getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})()'),'Hint escapes viewport')
 await fs.writeFile(path.join(process.argv[4],'button-hints-light.png'),(await win.webContents.capturePage()).toPNG())
 await js('document.body.dataset.theme="dark"');await pause(60)
 await fs.writeFile(path.join(process.argv[4],'button-hints-dark.png'),(await win.webContents.capturePage()).toPNG())
 await js('document.dispatchEvent(new Event("scroll",{bubbles:true}))');assert((await hint())===null,'Scroll left a stale tooltip')
 checks.push('tooltips fit viewport, use both themes and dismiss on scroll')
 console.log('TOOLTIPS_UI PASS '+JSON.stringify({checks}));clearTimeout(timer);finish(0)
}).catch(e=>{console.error(e);finish(1)})
`
  await writeFile(path.join(temporary, 'worker.cjs'), worker)
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
  await mkdir(path.join(root, 'verify'), { recursive: true })
  execFileSync(createRequire(import.meta.url)('electron'), [path.join(temporary, 'worker.cjs'), path.join(temporary, 'index.html'), path.join(temporary, 'profile'), path.join(root, 'verify'), '--disable-gpu'], { cwd: root, env, stdio: 'inherit', timeout: 45000 })
} finally { await rm(temporary, { recursive: true, force: true }) }
