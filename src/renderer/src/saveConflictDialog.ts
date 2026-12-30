import { lineDiff } from './documentTools'
import { SaveConflict } from './editor'
import { toolDialog, element } from './toolDialog'

export class ConflictDeferred extends Error {
  constructor() { super('草稿已保留，自动保存已暂停') }
}

type ReadOriginal = () => Promise<string | null>

export function reviewSaveConflict(
  initial: SaveConflict, draft: () => string, readOriginal: ReadOriginal,
  refresh: (disk: string | null) => SaveConflict | null, copy: (readAfterCopy: ReadOriginal) => Promise<boolean>,
  overwrite: (reviewed: SaveConflict) => Promise<void>,
): Promise<void> {
  const dialog = toolDialog('处理保存冲突', true, true)
  const name = initial.path.split('/').pop() || initial.path
  const hint = element('p', '', 'tool-hint'), diff = element('pre', '', 'tool-diff')
  diff.setAttribute('aria-label', '磁盘版本与当前草稿的差异')
  dialog.body.append(hint, diff)
  let reviewed = initial, resolved = false
  const close = dialog.footer.querySelector('button')!
  close.textContent = '稍后处理'
  // Only this read can be cancelled. The copy must finish writing first, and
  // a late result must never update the conflict or replace the editor buffer.
  async function read(copied = false) {
    const cancel = element('button', '取消读取')
    const previous = dialog.status.textContent
    dialog.status.textContent = copied ? '副本已保存，正在读取原文件… ' : '正在读取原文件… '
    dialog.status.append(cancel)
    const cancelled = new Promise<never>((_, reject) => {
      cancel.onclick = () => reject(new Error(copied ? '副本已保存。已取消读取，当前草稿仍保留。' : '已取消读取，当前草稿仍保留。'))
    })
    const stop = () => cancel.click()
    dialog.dialog.addEventListener('cancel', stop)
    try { return await Promise.race([readOriginal(), cancelled]) }
    finally {
      dialog.dialog.removeEventListener('cancel', stop)
      dialog.status.textContent = previous
    }
  }
  dialog.button('重新对比', async () => {
    const latest = refresh(await read())
    if (latest) { reviewed = latest; display() }
    else { resolved = true; dialog.dialog.close() }
  })
  dialog.button('另存草稿副本…', async () => {
    if (await copy(() => read(true))) { resolved = true; dialog.dialog.close() }
  })
  const replace = dialog.button('将草稿保存到原文件', async () => {
    try { await overwrite(reviewed); resolved = true; dialog.dialog.close() }
    catch (error) {
      if (!(error instanceof SaveConflict)) throw error
      reviewed = error
      display()
      throw new Error('磁盘内容再次变化，请核对更新后的差异。')
    }
  })
  function display() {
    const absent = reviewed.disk === null
    replace.hidden = absent
    hint.textContent = absent ? `「${name}」已被移除。可以将草稿另存为新文件。` :
      `「${name}」已被其他程序修改。− 为磁盘内容，+ 为草稿内容。另存副本会保留原文件，写回原文件会先记录磁盘版本的历史快照。`
    diff.textContent = absent ? draft() : lineDiff(reviewed.disk!, draft())
  }
  display()
  return new Promise((resolve, reject) => dialog.dialog.addEventListener('close', () => {
    if (resolved) resolve()
    else reject(new ConflictDeferred())
  }, { once: true }))
}
