import '../styles/templates.css'
import MarkdownIt from 'markdown-it'
import { writingMarkdown } from './writingMarkdown'
import { applyTemplate, localDate } from '../../shared/markdown-tools'
import { baseName, stripMdExt } from './util'
import { element, input, toolDialog } from './toolDialog'
import type { DocumentToolsContext } from './documentTools'
interface Template { id: string; name: string; content: string }
interface WritingStore { templates: Template[]; daily: { directory: string; pattern: string; template: string } }
const KEY='inkleaf.writing.v1'
function read(): WritingStore {
  const raw=localStorage.getItem(KEY)
  if(raw) {
    const store=JSON.parse(raw) as WritingStore
    if(!Array.isArray(store.templates)||!store.daily||store.templates.some(t=>typeof t.name!=='string'||typeof t.content!=='string')) throw new Error('模板配置无法读取，请检查本机设置')
    return store
  }
  return {daily:{directory:'日记',pattern:'YYYY-MM-DD',template:'daily'},templates:[
    {id:'blank',name:'空白',content:'# {{title}}\n\n'},
    {id:'meeting',name:'会议记录',content:'# {{title}}\n\n日期：{{date}} {{time}}\n\n## 议题\n\n## 记录\n\n## 待办\n\n- [ ] \n'},
    {id:'daily',name:'日记',content:'---\ndate: {{date}}\ntags: [日记]\n---\n# {{title}}\n\n## 今天\n\n## 随想\n\n'},
  ]}
}
const write=(store:WritingStore)=>localStorage.setItem(KEY,JSON.stringify(store))
async function daily(ctx:DocumentToolsContext) {
  if(!ctx.root()) throw new Error('请先打开书库')
  const store=read(), name=localDate(new Date(),store.daily.pattern), relative=[store.daily.directory,name].filter(Boolean).join('/')
  const template=store.templates.find(t=>t.id===store.daily.template)?.content??'# {{title}}\n\n'
  const file=await ctx.mutate(()=>window.mdr.createDocument(relative,applyTemplate(template,name.split('/').pop()!),true),[])
  await ctx.open(file)
}
export function openDaily(ctx:DocumentToolsContext, settings=false) {
  const d=toolDialog(settings?'每日笔记设置':'每日笔记')
  void d.run(async()=>{
    if(!settings) { await daily(ctx); d.dialog.close(); return }
    const store=read(), directory=input('日记目录（相对书库）',store.daily.directory), pattern=input('日期格式',store.daily.pattern)
    const templates=element('select'); templates.setAttribute('aria-label','日记模板')
    for(const template of store.templates) { const o=element('option',template.name); o.value=template.id; templates.append(o) }; templates.value=store.daily.template
    d.body.append(directory.wrap,pattern.wrap,element('p','例如 YYYY-MM-DD 或 YYYY/MM/DD；文件名自动加 .md，已有当天笔记不会覆盖。','tool-hint'),templates)
    d.button('保存设置',()=>{ localDate(new Date(),pattern.field.value); const dir=directory.field.value.trim(); if(dir.startsWith('/')||dir.includes('..')||dir.includes('\\')) throw new Error('目录须为书库内相对路径'); store.daily={directory:dir,pattern:pattern.field.value,template:templates.value};write(store);d.status.textContent='每日笔记设置已保存' })
    d.button('打开今日笔记',async()=>{await daily(ctx);d.dialog.close()})
  })
}

export function openTemplates(ctx: DocumentToolsContext) {
  const expected = ctx.content(), file = ctx.path(), selection = ctx.selection()
  const d = toolDialog('文档模板', true)
  d.dialog.classList.add('templates-dialog')
  void d.run(() => {
    let store = read()
    const select = element('select')
    select.setAttribute('aria-label', '选择模板')
    const choose = element('label', '选择模板', 'tool-field')
    choose.append(select)
    const target = input('新文档路径（相对书库）', '未命名.md')
    const library = ctx.root()
    const text = element('textarea', '', 'template-source')
    text.setAttribute('aria-label', '模板内容')
    text.spellcheck = false
    const source = element('label', '模板内容', 'tool-field')
    source.append(text)
    const usage = element('div', '', 'template-usage')
    const preview = element('div', '', 'template-preview')
    const title = element('output')
    title.setAttribute('aria-label', '新文档标题预览')
    const folder = element('span', library ? '保存到「' + (baseName(library) || '/') + '」书库' : '请先打开书库', 'tool-hint')
    preview.append(element('span', '新文档标题', 'tool-hint'), title, folder,
      element('p', '新建和插入使用左侧内容。要更新本机模板，请在「管理模板」中保存。', 'tool-hint'))
    usage.append(choose, target.wrap, source, preview)
    d.body.append(usage, element('p', '支持 {{title}}、{{date}}、{{time}}，其他占位符保留原样。', 'tool-hint'))

    const manage = element('details', '', 'template-management')
    const controls = element('div', '', 'tool-row')
    const name = input('模板名称')
    const fresh = element('button', '新模板')
    controls.append(name.wrap, fresh)
    manage.append(element('summary', '管理模板'), controls)
    d.body.append(manage)
    manage.ontoggle = () => {
      if (manage.open) manage.scrollIntoView({ block: 'nearest' })
    }

    // Parse only Markdown tokens. Never render HTML or fetch resources from a template.
    const markdown = new MarkdownIt().use(writingMarkdown)
    const expand = (path: string) => applyTemplate(text.value, stripMdExt(path))
    function updateTitle() {
      const path = target.field.value.trim()
      if (!path) {
        title.textContent = '请填写新文档路径'
        return
      }
      const tokens = markdown.parse(expand(path), {})
      const h1 = tokens.findIndex(t => t.type === 'heading_open' && t.tag === 'h1')
      const parts = h1 >= 0 ? tokens[h1 + 1]?.children : null
      title.textContent = parts?.map(t => t.content).join('').trim() || '未设置一级标题'
    }
    target.field.oninput = text.oninput = updateTitle
    function load() {
      const template = store.templates.find(t => t.id === select.value)
      name.field.value = template?.name ?? ''
      text.value = template?.content ?? ''
      remove.hidden = !template
      d.status.textContent = ''
      updateTitle()
    }
    function refresh(id = store.templates[0]?.id) {
      select.replaceChildren()
      for (const template of store.templates) {
        const option = element('option', template.name)
        option.value = template.id
        select.append(option)
      }
      select.value = id ?? ''
      load()
    }
    select.onchange = load
    fresh.onclick = () => {
      select.value = ''
      load()
      name.field.placeholder = '为新模板命名'
      name.field.focus()
    }
    d.button('保存模板', () => {
      const label = name.field.value.trim()
      if (!label) throw new Error('请输入模板名称')
      if (store.templates.some(t => t.name === label && t.id !== select.value)) throw new Error('模板名已存在')
      const id = select.value || crypto.randomUUID()
      const template = { id, name: label, content: text.value }
      const next = { ...store, templates: [...store.templates.filter(t => t.id !== id), template] }
      write(next)
      store = next
      refresh(id)
      d.status.textContent = '模板已保存'
    }, controls)
    const remove = d.button('删除模板', async () => {
      const template = store.templates.find(t => t.id === select.value)
      if (!template || !await window.mdr.confirm({
        title: '删除模板', message: '删除本机模板「' + template.name + '」？已创建的文档不会改变。', okLabel: '删除',
      })) return
      const next = { ...store, templates: store.templates.filter(t => t.id !== template.id) }
      write(next)
      store = next
      refresh()
      d.status.textContent = '已删除模板「' + template.name + '」'
    }, controls)
    remove.className = 'template-delete'
    refresh()
    d.button('插入当前文档', async () => {
      if (!file) throw new Error('请先打开文档')
      await ctx.edit(file, expected, expected.slice(0, selection.from) + expand(file) + expected.slice(selection.to))
      d.dialog.close()
    }).disabled = !file
    const create = d.button('用此模板新建', async () => {
      const relative = target.field.value.trim()
      const content = expand(relative)
      const created = await ctx.mutate(() => window.mdr.createDocument(relative, content), [])
      d.dialog.close()
      await ctx.open(created)
    })
    create.className = 'tool-primary'
    create.disabled = !library
  })
}
