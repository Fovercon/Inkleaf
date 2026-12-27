import { getState, saveState, type LayoutMode, type PaneLayout } from './state'

const names: Record<LayoutMode, string> = {
  immersive: '沉浸阅读', reading: '标准阅读', writing: '创作工作区', custom: '自定义布局',
}

function initialLayout(mode: LayoutMode): PaneLayout {
  return {
    collapsed: {
      sidebar: mode === 'immersive' || mode === 'writing',
      editor: mode === 'immersive' || mode === 'reading',
      preview: false,
      outline: mode === 'immersive' || mode === 'writing',
      backlink: mode !== 'custom',
    },
    widths: { sidebar: 224, editor: mode === 'writing' ? 520 : 400, outline: 200 },
    typewriter: mode === 'writing', focusMode: false,
  }
}

export function snapshotLayout(): PaneLayout {
  const { collapsed, widths, focusMode, typewriter } = getState()
  return structuredClone({ collapsed, widths, focusMode, typewriter })
}

// The active layout lives in the existing UI preferences. Snapshot it only on
// departure, so resizing a window can never save temporary responsive widths.
export function activateLayout(mode: LayoutMode, override?: PaneLayout) {
  const state = getState()
  if (mode !== state.layoutMode) state.layoutMemory[state.layoutMode] = snapshotLayout()
  const saved = mode === state.layoutMode ? snapshotLayout() : state.layoutMemory[mode]
  const layout = override ?? saved
  const valid = layout?.collapsed && typeof layout.collapsed === 'object' && !Array.isArray(layout.collapsed)
    && layout.widths && typeof layout.widths === 'object' && !Array.isArray(layout.widths)
  const next = valid ? structuredClone(layout) : initialLayout(mode)
  state.layoutMode = mode
  state.collapsed = next.collapsed
  state.widths = next.widths
  state.focusMode = next.focusMode === true
  state.typewriter = next.typewriter === true
  if (state.collapsed.editor && state.collapsed.preview) state.collapsed.preview = false
  saveState()
}

export function updateLayoutMenu() {
  const mode = getState().layoutMode
  const trigger = document.getElementById('btn-layout-menu')!
  const label = trigger.querySelector('span')!
  const text = mode === 'custom' ? '布局' : names[mode]
  if (label.textContent !== text) label.textContent = text
  trigger.setAttribute('aria-label', '切换布局，当前为' + names[mode])
  document.querySelectorAll<HTMLButtonElement>('#layout-menu [data-layout-mode]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.layoutMode === mode))
  })
  document.getElementById('layout-reset')!.hidden = mode === 'custom'
}

function setupToolbarMenu(id: string) {
  const menu = document.getElementById(id)!
  const toolbarButton = document.getElementById('btn-' + id)!
  const trigger = () => id === 'file-menu' && toolbarButton.hidden ? document.getElementById('library-file-menu')! : toolbarButton
  const actions = () => [...menu.querySelectorAll<HTMLButtonElement>('button:not([hidden]):enabled')]
  const align = () => {
    const rect = trigger().getBoundingClientRect()
    menu.style.top = (rect.bottom + 6) + 'px'
    menu.style.left = Math.max(8, Math.min(rect.left, innerWidth - 248)) + 'px'
  }
  menu.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return
    align()
    const buttons = actions()
    const selected = buttons.find(button => button.dataset.layoutMode === getState().layoutMode) ?? buttons[0]
    for (const button of buttons) button.autofocus = button === selected
  })
  menu.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const buttons = actions()
    if (!buttons.length) return
    let index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    switch (event.key) {
      case 'ArrowUp': index = (index - 1 + buttons.length) % buttons.length; break
      case 'ArrowDown': index = (index + 1) % buttons.length; break
      case 'Home': index = 0; break
      case 'End': index = buttons.length - 1; break
      default: return
    }
    event.preventDefault()
    buttons[index].focus()
  })
  window.addEventListener('resize', () => { if (menu.matches(':popover-open')) align() })
  const close = () => {
    menu.hidePopover()
    trigger().focus()
  }
  return { menu, close }
}

export function setupLayoutMenu(apply: () => void, manage: () => void) {
  const files = setupToolbarMenu('file-menu')
  files.menu.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('button')) files.close()
  }, true)
  const { menu, close } = setupToolbarMenu('layout-menu')
  for (const item of menu.querySelectorAll<HTMLButtonElement>('[data-layout-mode]')) {
    const mode = item.dataset.layoutMode as LayoutMode
    item.append(names[mode])
    item.onclick = () => {
      close()
      activateLayout(mode)
      apply()
    }
  }
  document.getElementById('layout-reset')!.onclick = () => {
    close()
    const mode = getState().layoutMode
    activateLayout(mode, initialLayout(mode))
    apply()
  }
  document.getElementById('layout-manage')!.onclick = () => {
    close()
    manage()
  }
}
