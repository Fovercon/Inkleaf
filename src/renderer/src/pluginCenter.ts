/** Plugin management workspace; mutations share the runtime and main-process installer. */
import { pluginSnapshot, onPluginStateChange, discoverExternalPlugins, reloadPlugin, uninstallPlugin, type PluginSnapshot } from './pluginRuntime'
import { getCommand } from './commands'
import { escapeHtml as e } from './util'
import { comparePluginVersions, type CatalogState, type CatalogEntry, type PluginDetails, type PluginResult } from '../../shared/plugins'
import MarkdownIt from 'markdown-it'
import DOMPurify from 'dompurify'
import { calloutMarkdown } from './bundled-callout'
import { renderGraphvizExample } from './diagrams'

const STATE_LABEL: Record<PluginSnapshot['state'], string> = { registered: '待启用', activating: '启用中', active: '运行中', disabled: '已停用', error: '出错' }
const PERMISSION_LABEL: Record<string, string> = { commands: '提供命令', render: '处理文档预览', model: '使用共用模型连接' }
type View = 'installed' | 'discover' | 'updates'
const detailLabels = { about: '介绍', examples: '使用示例', versions: '版本记录' }
type DetailTab = keyof typeof detailLabels
let subscribed = false, busy = false
let returnFocus: HTMLElement | null = null
let view: View = 'installed', selected = '', tab: DetailTab = 'about'
let catalog: CatalogState = { entries: [], source: 'bundled' }
const overlay = () => document.getElementById('pc-overlay')
const visible = () => overlay()?.classList.contains('visible')
const narrow = window.matchMedia('(max-width: 680px)')
const exampleMd = new MarkdownIt({ html: false }).use(calloutMarkdown)

// Manually installed plugin metadata is untrusted, including the types of optional fields.
function details(raw: PluginDetails): PluginDetails {
  const result: PluginDetails = {}
  for (const key of ['description', 'author', 'category', 'usage', 'minAppVersion'] as const) if (typeof raw[key] === 'string') result[key] = raw[key].slice(0, 12000)
  if (Array.isArray(raw.examples)) result.examples = raw.examples.filter(x => x && typeof x.title === 'string' && typeof x.markdown === 'string' && x.markdown.trim()).slice(0, 64)
  if (Array.isArray(raw.changelog)) result.changelog = raw.changelog.filter(x => x && typeof x.version === 'string' && typeof x.notes === 'string').slice(0, 64)
  return result
}
// Keep the remote directory compatible with older clients; new built-ins come from this app.
function directory(): (CatalogEntry | PluginSnapshot)[] {
  return [...catalog.entries, ...pluginSnapshot().filter(p => p.bundled && !catalog.entries.some(c => c.id === p.id))]
}
function entry(id: string) { return directory().find(p => p.id === id) }
function installed(id: string) { return pluginSnapshot().find(p => p.id === id) }
function update(p: PluginSnapshot) { const c = entry(p.id); return c && comparePluginVersions(c.version, p.version) === 1 ? c : undefined }
function status(message: string, error = false) {
  const el = document.getElementById('pc-status')
  if (el) { el.textContent = message; el.classList.toggle('error', error) }
}
type FocusTarget = { id?: string; plugin?: string; action?: string; command?: string }
function captureFocus(): FocusTarget {
  const el = document.activeElement as HTMLElement | null
  return { id: el?.id, plugin: el?.closest<HTMLElement>('[data-id]')?.dataset.id, action: el?.dataset.action, command: el?.dataset.cmd }
}
function restoreFocus(target: FocusTarget, fallback = true) {
  if (!visible()) return
  const button = [...(overlay()?.querySelectorAll<HTMLElement>('button, input, select') ?? [])].find(el =>
    el.getClientRects().length && !(el as HTMLButtonElement).disabled && (target.id ? el.id === target.id : target.plugin && el.closest<HTMLElement>('[data-id]')?.dataset.id === target.plugin &&
      (target.action ? el.dataset.action === target.action : target.command && el.dataset.cmd === target.command)))
  if (button) button.focus()
  else if (fallback) {
    const selector = narrow.matches && overlay()?.classList.contains('detail-open') ? '#pc-back' : '.pc-card.selected .pc-row'
    ;(document.querySelector<HTMLElement>(selector) ?? document.getElementById('pc-search'))?.focus()
  }
}
async function action(message: string, work: () => Promise<string | void>): Promise<void> {
  if (busy) return
  const focus = captureFocus()
  busy = true; status(message); renderPlugins()
  try { status(await work() ?? '') }
  catch (err) { status(err instanceof Error ? err.message : String(err), true) }
  finally {
    const lostFocus = document.activeElement === document.body
    busy = false; renderPlugins()
    if (lostFocus) restoreFocus(focus)
  }
}
function checkActivation(id: string, ok: boolean) {
  if (!ok) throw Error(pluginSnapshot().find(p => p.id === id)?.message ?? '插件未能启用，请重试')
}
export function openPluginCenter(pluginId?: string): void {
  if (!overlay()) return
  if (!visible()) returnFocus = document.activeElement as HTMLElement | null
  if (pluginId) {
    view = 'installed'; selected = pluginId; tab = 'about'
    ;(document.getElementById('pc-search') as HTMLInputElement).value = ''
    ;(document.getElementById('pc-category') as HTMLSelectElement).value = ''
  }
  if (!subscribed) { onPluginStateChange(renderPlugins); subscribed = true }
  overlay()!.classList.toggle('detail-open', !!pluginId)
  overlay()!.classList.add('visible'); renderPlugins()
  const initialFocus = document.getElementById(pluginId ? 'pc-heading' : 'pc-search')
  initialFocus?.focus()
  void action('正在读取插件…', async () => {
    await discoverExternalPlugins()
    catalog = await window.mdr.pluginsCatalog()
    updateCategories()
    if (catalog.warning) throw Error(catalog.warning)
  }).then(() => {
    if (pluginId && visible() && selected === pluginId && document.activeElement === initialFocus) {
      const toggle = document.querySelector<HTMLButtonElement>('#pc-detail [data-action="toggle"]')
      toggle?.scrollIntoView({ block: 'nearest' })
      toggle?.focus()
    }
  })
}
export function closePluginCenter(): void { overlay()?.classList.remove('visible'); if (returnFocus?.isConnected) returnFocus.focus() }
function updateCategories() {
  const select = document.getElementById('pc-category') as HTMLSelectElement
  const previous = select.value
  const categories = [...new Set([...catalog.entries, ...pluginSnapshot()].map(p => details(p).category || '其他'))].sort()
  select.replaceChildren(new Option('全部分类', ''), ...categories.map(x => new Option(x, x)))
  if (categories.includes(previous)) select.value = previous
}
function renderPlugins(): void {
  const host = document.getElementById('pc-list')
  if (!host) return
  const focus = captureFocus(), contentFocused = host.contains(document.activeElement) || document.getElementById('pc-detail')?.contains(document.activeElement), scroll = host.scrollTop
  const plugins = pluginSnapshot().sort((a, b) => Number(b.bundled) - Number(a.bundled) || a.id.localeCompare(b.id))
  const source: (PluginSnapshot | CatalogEntry)[] = view === 'discover' ? directory() : view === 'updates' ? plugins.filter(p => update(p)) : plugins
  const query = (document.getElementById('pc-search') as HTMLInputElement).value.trim().toLocaleLowerCase()
  const category = (document.getElementById('pc-category') as HTMLSelectElement).value
  const filtered = source.filter(p => {
    const d = details(p), c = entry(p.id)
    return (!query || [p.name, p.id, d.description, d.author, c?.description, c?.author].join(' ').toLocaleLowerCase().includes(query)) &&
      (!category || (d.category || c?.category || '其他') === category)
  })
  if (!filtered.some(p => p.id === selected)) { selected = filtered[0]?.id ?? ''; tab = 'about' }
  host.replaceChildren(...filtered.map(p => card(installed(p.id) ?? p)))
  if (!filtered.length) {
    const empty = document.createElement('div'); empty.className = 'pc-empty'
    const title = document.createElement('h3')
    title.textContent = query || category ? '没有匹配的插件' : view === 'updates' ? '暂无可用更新' : '还没有插件'
    const message = document.createElement('p')
    message.textContent = query || category ? '试试其他关键词或分类。' : view === 'updates' ? '点击「检查更新」可获取最新插件目录。' : '可以浏览「发现插件」或从文件夹安装。'
    empty.append(title, message)
    if (query || category) {
      const reset = document.createElement('button')
      reset.className = 'pc-btn'; reset.textContent = '清除筛选'
      reset.addEventListener('click', () => {
        const input = document.getElementById('pc-search') as HTMLInputElement
        input.value = ''; (document.getElementById('pc-category') as HTMLSelectElement).value = ''
        renderPlugins(); input.focus()
      })
      empty.appendChild(reset)
    }
    host.appendChild(empty)
    overlay()?.classList.remove('detail-open')
  }
  host.scrollTop = scroll; host.setAttribute('aria-busy', String(busy))
  document.getElementById('pc-summary')!.textContent = `${filtered.length} 个插件${view === 'installed' ? ` · ${filtered.filter(p => 'state' in p && p.state === 'active').length} 个运行中` : ''}`
  for (const [key, count] of [['installed', plugins.length], ['discover', directory().length], ['updates', plugins.filter(p => update(p)).length]] as const) document.getElementById('pc-count-' + key)!.textContent = String(count)
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(btn => { btn.classList.toggle('selected', btn.dataset.view === view); btn.setAttribute('aria-pressed', String(btn.dataset.view === view)) })
  document.querySelectorAll<HTMLButtonElement>('.pc-footer button').forEach(btn => { btn.disabled = busy })
  renderDetail()
  if (contentFocused) restoreFocus(focus, !busy)
}
function selectPlugin(id: string, openDetail: boolean) {
  selected = id; tab = 'about'
  overlay()?.classList.toggle('detail-open', openDetail)
  renderPlugins()
  if (narrow.matches && openDetail) document.getElementById('pc-back')?.focus()
  else restoreFocus({ plugin: id, action: 'details' })
}
function card(p: PluginSnapshot | CatalogEntry): HTMLElement {
  const actual = installed(p.id), c = entry(p.id), d = details(p)
  const el = document.createElement('div')
  el.className = 'pc-card' + (selected === p.id ? ' selected' : '')
  el.dataset.id = p.id
  const state = actual?.state ?? 'available'
  el.innerHTML = `<button class="pc-row" data-action="details" aria-current="${selected === p.id}" tabindex="${selected === p.id ? 0 : -1}" aria-controls="pc-detail" data-tooltip="查看「${e(p.name)}」详情">
    <span class="pc-row-head"><strong>${e(p.name)}</strong><span class="pc-state ${state}">${actual ? STATE_LABEL[actual.state] : '待安装'}</span></span>
    <span class="pc-desc">${e(d.description || c?.description || '此插件暂未提供说明。')}</span>
    ${actual && update(actual) ? `<span class="pc-update-badge">可更新至 v${e(c!.version)}</span>` : ''}</button>`
  el.querySelector('button')!.addEventListener('click', () => selectPlugin(p.id, true))
  return el
}
function bindManagement(el: HTMLElement, p: PluginSnapshot) {
  const running = p.state === 'active' || p.state === 'activating'
  el.querySelector('[data-action="toggle"]')?.addEventListener('click', () => void action(`正在${running ? '停用' : '启用'}「${p.name}」…`, async () => {
    const current = installed(p.id)
    if (!current || !window.ink) throw Error('找不到插件，请刷新重试')
    if (['active', 'activating'].includes(current.state)) { window.ink.disable(p.id); return `已停用「${p.name}」，下次打开墨页时也会保持停用。` }
    checkActivation(p.id, await window.ink.enable(p.id)); return `已启用「${p.name}」。`
  }))
  el.querySelector('[data-action="reload"]')?.addEventListener('click', () => void action('正在重新加载…', async () => { checkActivation(p.id, await reloadPlugin(p.id)); return `已重新加载「${p.name}」${installed(p.id)?.state === 'disabled' ? '，仍保持停用' : ''}。` }))
  el.querySelector('[data-action="uninstall"]')?.addEventListener('click', () => void action('等待确认卸载…', async () => {
    if (!await window.mdr.confirm({ title: '卸载插件', message: `将「${p.name}」移到废纸篓吗？`, okLabel: '卸载' })) return '已取消卸载。'
    await uninstallPlugin(p.id); return `已卸载「${p.name}」，文件已移到废纸篓。`
  }))
  el.querySelectorAll<HTMLButtonElement>('[data-cmd]').forEach(btn => btn.addEventListener('click', () => void action('正在执行命令…', async () => {
    const command = getCommand(btn.dataset.cmd ?? '')
    if (!command || command.when?.() === false) throw Error('命令暂不可用，请先启用插件')
    await command.run(); checkActivation(p.id, installed(p.id)?.state === 'active'); closePluginCenter()
  })))
}
async function finishInstall(result: PluginResult, upgrading: boolean): Promise<string> {
  if (result.canceled) return '已取消。'
  if (!result.ok) throw Error(result.error ?? '安装失败')
  try { await discoverExternalPlugins() } catch (err) { throw Error(`文件已${upgrading ? '更新' : '安装'}，但列表刷新失败，请点击「刷新列表」：${String(err)}`) }
  const p = result.id ? installed(result.id) : undefined
  if (p?.state === 'error') throw Error(`文件已更新，但插件未能启动：${p.message}。可停用后从本地修复，或安装后续版本。`)
  updateCategories()
  return upgrading ? `已更新「${p?.name ?? result.id}」，保留原来的启停选择。` : `已安装「${p?.name ?? result.id}」。查看权限后，点击「启用」即可使用。`
}
async function installCatalog(id: string) {
  const c = entry(id)
  if (!c || c.bundled) return
  return action('正在准备插件，请确认版本与权限…', async () => finishInstall(await window.mdr.pluginsInstallCatalog(id, c.version), !!installed(id)))
}

const chatExample = `<h3>用 AI 解释一句话</h3>
  <p>查看本示例不会启用插件、修改文档或发送内容。</p>
  <ol class="pc-guide">
    <li>启用「AI 问询」。在「设置」→「模型连接」填写模型 API 根地址和模型名称，按需填写 API Key，点击「保存设置」。</li>
    <li>若开着「选中即译」，先关闭它，避免自动翻译。在练习文档中输入并选中下面这句话。<blockquote>光合作用将光能转化为化学能。</blockquote></li>
    <li><strong>选文和问题会发给你配置的模型服务。</strong>点击选文旁的「解释」。本窗口首次发送选文或更换服务、模型后，需确认「发送选文」。之后使用同一连接，点击「解释」会直接发送。</li>
    <li>在「AI 问询」侧栏展开「引用选文」核对原句，在下方查看模型的回复。</li>
  </ol>
  <p class="pc-meta">点击「问询」可直接提问或附上选文，不会自动发送。选择「当前章节」或「引用全文」后，每次发送前都需确认。改稿后可「更新引用」，旧问答仅供回看。收起后本窗口会保留对话和草稿。</p>`

function syntaxExamples(examples: NonNullable<PluginDetails['examples']>) {
  return examples.map((x, index) => {
    const markdown = x.markdown.slice(0, 12000)
    const preview = DOMPurify.sanitize(exampleMd.render(markdown), {
      ADD_ATTR: ['data-callout-title'], FORBID_TAGS: ['img', 'iframe', 'video', 'audio', 'source', 'style']
    })
    return `<article class="pc-example">
      <div><h3>${e(x.title)}</h3><button class="pc-btn" data-copy="${index}">复制写法</button></div>
      <pre><code>${e(markdown)}</code></pre>
      <div class="pc-example-preview md-preview">${preview}</div></article>`
  }).join('')
}

function renderDetail() {
  const host = document.getElementById('pc-detail')!
  const oldScroll = host.dataset.id === selected ? host.scrollTop : 0
  const p = installed(selected), c = entry(selected), info = p ?? c
  if (!info) {
    delete host.dataset.id
    host.replaceChildren()
    return
  }
  // Never describe an installed older version as if it already has catalog-only features.
  const d = details(p && p.version !== c?.version ? p : { ...c, ...p, description: p?.description || c?.description })
  const examples = d.examples ?? []
  const guide = p?.bundled && p.id === 'bundled.ai-chat' ? chatExample : ''
  const tabs: DetailTab[] = ['about']
  if (guide || examples.length) tabs.push('examples')
  tabs.push('versions')
  if (!tabs.includes(tab)) tab = 'about'
  const versions = [...new Map([...(p && update(p) ? details(c!).changelog ?? [] : []), ...(d.changelog ?? [])].map(item => [item.version, item])).values()]
  host.dataset.id = info.id
  const newer = p && update(p)
  const lock = busy ? 'disabled' : ''
  const running = p?.state === 'active' || p?.state === 'activating'
  const toggleLabel = running ? '停用' : p?.state === 'error' ? '重试启用' : '启用'
  const metadata = [info.bundled ? '内置插件' : '外部插件', d.category, 'v' + info.version, d.author].filter((item): item is string => !!item).map(e).join(' · ')
  const commands = p?.commands.length ? `<h3>插件命令</h3><div class="pc-cmds">${p.commands.map(cmd => `<button class="pc-cmd" data-cmd="${e(cmd.id)}" ${busy || ['disabled', 'error', 'activating'].includes(p.state) ? 'disabled' : ''}>${e(cmd.title)}<span aria-hidden="true">↗</span></button>`).join('')}</div>` : ''
  const permissionNote: Record<string, string> = {
    render: '允许插件读取渲染后的文档内容，调整预览显示。',
    commands: '允许插件向命令面板添加操作。',
    model: '允许插件通过已配置的模型连接发送请求。'
  }
  const permissions = info.permissions.length ? info.permissions.map(key => `<li><strong>${e(PERMISSION_LABEL[key] ?? key)}</strong>${permissionNote[key] ? `<span>${permissionNote[key]}</span>` : ''}</li>`).join('') : '<li>无需额外权限。</li>'
  const about = `<h3>如何使用</h3><p class="pc-usage">${e(d.usage || '作者尚未提供使用说明。')}</p>
    ${commands}<h3>插件权限</h3><ul class="pc-permissions">${permissions}</ul>
    <p class="pc-meta">插件标识 · ${e(info.id)}</p>
    ${p && !info.bundled ? `<div class="pc-maintenance"><button class="pc-btn" data-action="reload" ${lock}>重新加载</button><button class="pc-btn" id="pc-local-update" ${lock}>从文件夹更新…</button><button class="pc-btn danger" data-action="uninstall" ${lock}>卸载</button></div>` : ''}`
  let content = about
  if (tab === 'examples') content = guide || syntaxExamples(examples)
  if (tab === 'versions') content = versions.length
    ? versions.map(v => `<article class="pc-version"><h3>v${e(v.version)}</h3><p>${e(v.notes)}</p></article>`).join('')
    : '<p class="pc-empty">作者尚未提供版本记录。</p>'
  host.innerHTML = `<button id="pc-back" class="pc-btn"><svg class="icon" aria-hidden="true"><use href="#i-left"/></svg>返回插件列表</button>
    <div class="pc-detail-head"><p class="pc-meta">${metadata}</p><h2>${e(info.name)}</h2><p class="pc-lead">${e(d.description ?? '')}</p>
    <div class="pc-detail-actions">${p ? `<button class="pc-btn${running || newer ? '' : ' primary'}" data-action="toggle" ${lock}>${toggleLabel}</button><span class="pc-state ${p.state}">${STATE_LABEL[p.state]}</span>` : ''}
    ${!info.bundled && (!p || newer) ? `<button class="pc-btn primary" id="pc-upgrade" ${lock}>${p ? '更新至 v' + e(c!.version) : '安装插件'}</button>` : ''}</div>
    ${p?.message ? `<p class="pc-error">${e(p.message)}</p>` : ''}
    ${info.bundled && newer ? `<p class="pc-update-badge">v${e(newer.version)} 随新版墨页提供。</p>` : ''}
    ${p && !c && !p.bundled ? '<p class="pc-meta">此插件未收录在官方目录，可从文件夹更新。</p>' : ''}
    ${d.minAppVersion ? `<p class="pc-meta">需要墨页 ${e(d.minAppVersion)} 或更新版本</p>` : ''}</div>
    <div class="pc-detail-tabs" role="tablist" aria-label="插件详情栏目">${tabs.map(key => `<button id="pc-tab-${key}" role="tab" aria-selected="${tab === key}" aria-controls="pc-detail-content" tabindex="${tab === key ? 0 : -1}" data-tab="${key}">${detailLabels[key]}</button>`).join('')}</div>
    <div id="pc-detail-content" role="tabpanel" aria-labelledby="pc-tab-${tab}">${content}</div>`
  host.scrollTop = oldScroll
  if (tab === 'versions' && info.bundled) {
    const note = document.createElement('p')
    note.className = 'pc-meta'; note.textContent = '内置插件随墨页更新。'
    host.querySelector('#pc-detail-content')?.prepend(note)
  }
  host.querySelector('#pc-back')?.addEventListener('click', () => {
    overlay()?.classList.remove('detail-open')
    restoreFocus({ plugin: selected, action: 'details' })
  })
  if (p) bindManagement(host, p)
  if (tab === 'examples' && p?.bundled) {
    for (const preview of host.querySelectorAll<HTMLElement>('.pc-example-preview')) {
      const dot = preview.querySelector('code.language-dot, code.language-graphviz')
      if (p.id === 'bundled.graphviz' && dot) void renderGraphvizExample(preview, dot.textContent ?? '')
      if (p.id === 'bundled.plantuml') preview.textContent = '复制示例到文档中，可通过已配置的 PlantUML 服务查看图表。'
    }
  }
  host.querySelectorAll<HTMLAnchorElement>('.pc-example-preview a').forEach(a => a.addEventListener('click', event => event.preventDefault()))
  host.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => { tab = btn.dataset.tab as DetailTab; renderDetail(); document.getElementById('pc-tab-' + tab)?.focus() })
    btn.addEventListener('keydown', event => {
      let index = tabs.indexOf(tab)
      if (event.key === 'ArrowRight') index = (index + 1) % tabs.length
      else if (event.key === 'ArrowLeft') index = (index + tabs.length - 1) % tabs.length
      else if (event.key === 'Home') index = 0
      else if (event.key === 'End') index = tabs.length - 1
      else return
      event.preventDefault(); tab = tabs[index]; renderDetail(); document.getElementById('pc-tab-' + tab)?.focus()
    })
  })
  host.querySelector('#pc-upgrade')?.addEventListener('click', () => void installCatalog(info.id))
  host.querySelector('#pc-local-update')?.addEventListener('click', () => void action('请选择新版插件文件夹…', async () => finishInstall(await window.mdr.pluginsUpdateLocal(info.id), true)))
  host.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach(btn => btn.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(examples[Number(btn.dataset.copy)].markdown); status('写法已复制，可粘贴到文档中。') }
    catch { status('无法写入剪贴板，可选中示例手动复制。', true) }
  }))
}
export function setupPluginCenter(): void {
  document.getElementById('btn-plugins')?.addEventListener('click', () => openPluginCenter())
  document.querySelector('.pc-close')?.addEventListener('click', closePluginCenter)
  overlay()?.addEventListener('click', event => { if (event.target === event.currentTarget) closePluginCenter() })
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(btn => btn.addEventListener('click', () => { view = btn.dataset.view as View; selected = ''; tab = 'about'; overlay()?.classList.remove('detail-open'); renderPlugins() }))
  document.getElementById('pc-search')?.addEventListener('input', renderPlugins)
  document.getElementById('pc-category')?.addEventListener('change', renderPlugins)
  document.getElementById('pc-list')?.addEventListener('keydown', event => {
    if (!(event.target instanceof HTMLElement) || !event.target.closest('.pc-row')) return
    const rows = [...document.querySelectorAll<HTMLElement>('#pc-list .pc-card')]
    const index = rows.indexOf(event.target.closest<HTMLElement>('.pc-card')!)
    let next = index
    if (event.key === 'ArrowDown') next = Math.min(index + 1, rows.length - 1)
    else if (event.key === 'ArrowUp') next = Math.max(index - 1, 0)
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = rows.length - 1
    else return
    event.preventDefault()
    if (next !== index) selectPlugin(rows[next].dataset.id!, false)
  })
  document.addEventListener('keydown', event => {
    if (!visible()) return
    if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); closePluginCenter() }
    if (event.key === 'Tab') {
      const controls = [...(overlay()?.querySelectorAll<HTMLElement>('button:not(:disabled):not([tabindex="-1"]), input:not(:disabled), select:not(:disabled)') ?? [])].filter(el => el.getClientRects().length)
      const index = controls.indexOf(document.activeElement as HTMLElement)
      if (index === -1 || (event.shiftKey ? index === 0 : index === controls.length - 1)) { event.preventDefault(); (event.shiftKey ? controls.at(-1) : controls[0])?.focus() }
    }
  }, true)
  document.getElementById('pc-reveal')?.addEventListener('click', () => void action('正在打开插件文件夹…', async () => { await window.mdr.pluginsReveal(); return '已打开插件文件夹。手动修改文件后，点击「重新加载」。' }))
  document.getElementById('pc-install')?.addEventListener('click', () => void action('请选择插件文件夹…', async () => finishInstall(await window.mdr.pluginsInstall(), false)))
  document.getElementById('pc-refresh')?.addEventListener('click', () => void action('正在刷新…', async () => { await discoverExternalPlugins(); catalog = await window.mdr.pluginsCatalog(); updateCategories(); return catalog.warning ?? '插件列表已刷新。' }))
  document.getElementById('pc-check-updates')?.addEventListener('click', () => void action('正在检查官方插件目录…', async () => {
    catalog = await window.mdr.pluginsCheckUpdates(); updateCategories()
    if (catalog.warning) throw Error(catalog.warning)
    const checked = catalog.checkedAt ? new Date(catalog.checkedAt).toLocaleString() : '检查完成'
    return `${checked} · ${pluginSnapshot().filter(p => update(p)).length} 个插件有新版本。`
  }))
}
