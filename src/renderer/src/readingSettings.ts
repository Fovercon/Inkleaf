import '../styles/readingSettings.css'
import { getState, onPreferenceSave, readingDefaults, runtime, saveState, type ReadingFont } from './state'

export function setupPreferenceFeedback() {
  for (const group of document.querySelectorAll<HTMLElement>('.preference-save')) {
    const message = group.querySelector<HTMLElement>('[role=status]')!
    const retry = group.querySelector<HTMLButtonElement>('button')!
    const panel = group.closest<HTMLElement>('.settings-popover')!
    const normal = panel.id === 'reading-settings' ? '已自动保存' : ''
    onPreferenceSave(saved => {
      const hadFocus = document.activeElement === retry
      message.textContent = saved ? normal : '设置未保存'
      retry.hidden = saved
      if (saved && hadFocus) {
        panel.querySelector<HTMLInputElement>('input[type=radio]:checked')?.focus({ preventScroll: true })
      }
    })
    retry.onclick = () => {
      message.textContent = saveState() ? '设置已保存' : '仍未保存'
    }
    panel.addEventListener('beforetoggle', event => {
      if (event.newState === 'closed' && retry.hidden) message.textContent = normal
    })
  }
}

/** The command palette and the home page have no direct popover invoker. */
export function openReadingSettings() {
  const trigger = document.getElementById('btn-reading-settings')!
  const anchor = trigger.hidden ? document.getElementById('btn-settings')! : trigger
  anchor.focus({ preventScroll: true })
  document.getElementById('reading-settings')!.showPopover()
}

export function setupReadingSettings(reflow: (change: () => void) => void) {
  const state = getState()
  const panel = document.getElementById('reading-settings')!
  const preview = document.getElementById('preview')!
  const scroller = document.getElementById('preview-scroll')!
  const sample = panel.querySelector<HTMLElement>('.reading-sample')!
  const limit = panel.querySelector<HTMLElement>('#reading-limit')!
  const fonts = panel.querySelectorAll<HTMLInputElement>('input[name="reading-font"]')
  const presets = panel.querySelectorAll<HTMLButtonElement>('[data-width]')
  const width = panel.querySelector<HTMLInputElement>('#reading-width')!
  const spacing = panel.querySelector<HTMLInputElement>('#reading-spacing')!
  const padding = panel.querySelector<HTMLInputElement>('#reading-padding')!

  function apply() {
    preview.style.setProperty('--reading-max-width', state.readingFit ? 'none' : `${state.readingWidth}px`)
    preview.style.setProperty('--reading-padding', `${state.readingPadding}px`)
    for (const target of [preview, sample]) {
      if (state.readingFont === 'theme') target.style.removeProperty('--reading-font')
      else target.style.setProperty('--reading-font', state.readingFont === 'serif' ? 'var(--font-serif)' : 'var(--font-ui)')
      target.style.setProperty('--reading-line-height', String(state.readingLineHeight))
    }
  }

  function showAvailableWidth() {
    // The configured maximum includes padding. The scrollport excludes the scrollbar.
    const available = runtime.currentFile && preview.clientWidth ? scroller.clientWidth : 0
    sample.hidden = available > 0 && !!preview.firstElementChild
    limit.textContent = state.readingFit ? `再点铺满恢复 ${state.readingWidth} px`
      : available && available < state.readingWidth ? `当前栏宽 ${available} px` : ''
  }

  function range(field: HTMLInputElement, value: number, description: string) {
    field.valueAsNumber = value
    field.setAttribute('aria-valuetext', description)
    panel.querySelector<HTMLOutputElement>(`output[for="${field.id}"]`)!.value = description
    const position = (value - Number(field.min)) / (Number(field.max) - Number(field.min))
    field.style.setProperty('--progress', `${position * 100}%`)
  }

  function refresh() {
    for (const font of fonts) font.checked = font.value === state.readingFont
    const selected = state.readingFit ? 'fit' : String(state.readingWidth)
    for (const button of presets) button.setAttribute('aria-pressed', String(button.dataset.width === selected))
    width.disabled = state.readingFit
    range(width, state.readingWidth, state.readingFit ? '自动' : `${state.readingWidth} px`)
    range(spacing, state.readingLineHeight, `${state.readingLineHeight.toFixed(1)} 倍`)
    range(padding, state.readingPadding, `${state.readingPadding} px`)
    showAvailableWidth()
  }

  function commit() {
    reflow(apply)
    refresh()
    saveState()
  }

  for (const font of fonts) font.onchange = () => { state.readingFont = font.value as ReadingFont; commit() }
  for (const button of presets) {
    button.onclick = () => {
      const value = button.dataset.width
      // Keep the user's exact width while the reading area is filled.
      state.readingFit = value === 'fit' && !state.readingFit
      if (value !== 'fit') state.readingWidth = Number(value)
      commit()
    }
  }
  spacing.oninput = () => { state.readingLineHeight = spacing.valueAsNumber; commit() }
  width.oninput = () => { state.readingWidth = width.valueAsNumber; commit() }
  padding.oninput = () => { state.readingPadding = padding.valueAsNumber; commit() }
  panel.querySelector<HTMLButtonElement>('.reading-reset')!.onclick = () => { Object.assign(state, readingDefaults); commit() }

  const observer = new ResizeObserver(showAvailableWidth)
  panel.addEventListener('beforetoggle', event => {
    if (event.newState === 'closed') return observer.disconnect()
    refresh()
    for (const font of fonts) font.autofocus = font.checked
    observer.observe(scroller)
    observer.observe(preview)
  })
  window.addEventListener('inkleaf-document-changed', () => {
    if (panel.matches(':popover-open')) panel.hidePopover()
  })
  apply()
}
