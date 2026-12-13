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

export function setupLayoutMenu(apply: () => void, manage: () => void) {
  const menu = document.getElementById('layout-menu')!
  const trigger = document.getElementById('btn-layout-menu')!
  const align = () => {
    const rect = trigger.getBoundingClientRect()
    menu.style.top = (rect.bottom + 6) + 'px'
    menu.style.left = Math.max(8, Math.min(rect.left, innerWidth - 248)) + 'px'
  }
  menu.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return
    align()
    for (const item of menu.querySelectorAll<HTMLButtonElement>('[data-layout-mode]')) {
      item.autofocus = item.dataset.layoutMode === getState().layoutMode
    }
  })
  window.addEventListener('resize', () => { if (menu.matches(':popover-open')) align() })
  const close = () => {
    menu.hidePopover()
    trigger.focus()
  }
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
