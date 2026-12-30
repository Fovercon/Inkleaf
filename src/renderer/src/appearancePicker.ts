import '../styles/appearancePicker.css'
import { accents, isDarkTheme, themes, type ResolvedTheme } from '../../shared/themes'
import { getState, saveState } from './state'
import { applyTheme, currentAppearance, currentTheme, onThemeChange, setTheme } from './theme'

/** Keep the same controls mounted so switching modes never drops keyboard focus. */
export function setupAppearancePicker(panel: HTMLElement, reflow: (change: () => void) => void) {
  const state = getState()
  const follow = panel.querySelector<HTMLInputElement>('#follow-system')!
  const texture = panel.querySelector<HTMLInputElement>('#paper-texture')!
  const styles = panel.querySelectorAll<HTMLInputElement>('[name=reading-style]')
  const active = panel.querySelector<HTMLElement>('#active-paper')!
  const saved = panel.querySelector<HTMLElement>('#saved-paper')!
  const accentOptions = panel.querySelector<HTMLElement>('.accent-options')!

  const commit = (blend = false) => {
    saveState()
    applyTheme(blend)
  }
  for (const style of styles) {
    style.onchange = () => {
      state.readingStyle = style.value === 'classic' ? 'classic' : 'modern'
      reflow(commit)
    }
  }
  texture.onchange = () => { state.paperTexture = texture.checked; commit() }
  follow.onchange = () => setTheme(follow.checked ? 'auto' : currentAppearance().theme)

  function radio(parent: HTMLElement, id: string, label: string, className: string) {
    const option = document.createElement('label')
    const input = document.createElement('input')
    input.type = 'radio'
    input.value = id
    const swatch = document.createElement('span')
    swatch.className = className
    swatch.setAttribute('aria-hidden', 'true')
    option.append(input, swatch, label)
    parent.append(option)
    return { input, swatch }
  }

  const papers: { id: ResolvedTheme; input: HTMLInputElement; name: string; night: boolean }[] = []
  for (const { id, label } of themes) {
    if (id === 'auto') continue
    const night = isDarkTheme(id)
    const row = panel.querySelector<HTMLElement>(night ? '#night-papers' : '#day-papers')!
    const { input, swatch } = radio(row, id, id === 'light' ? '暖白' : label, 'theme-swatch')
    swatch.dataset.sampleTheme = id
    swatch.textContent = '文'
    input.onchange = () => {
      // Animate direct selection only; restoring preferences stays synchronous.
      const blend = document.activeElement === input
      if (state.theme !== 'auto') return setTheme(id, blend)
      if (night) state.nightTheme = id
      else state.dayTheme = id
      commit(blend)
    }
    papers.push({ id, input, name: label, night })
  }

  const colors = accents.map(({ id, label }) => {
    const { input, swatch } = radio(accentOptions, id, label, 'accent-swatch')
    input.name = 'accent'
    swatch.style.setProperty('--ink', id === 'theme' ? 'var(--paper-accent)' : `var(--accent-${id})`)
    input.onchange = () => { state.accent = id; commit() }
    return input
  })

  function sync() {
    const auto = state.theme === 'auto'
    follow.checked = auto
    for (const style of styles) style.checked = style.value === state.readingStyle
    texture.disabled = state.readingStyle !== 'classic'
    texture.checked = !texture.disabled && state.paperTexture
    texture.setAttribute('aria-label', texture.disabled ? '微纸纹，古朴书卷可用' : '微纸纹')
    const current = currentTheme()
    let hint = ''
    // Moving the checked night option into a shared radio group clears any
    // already-selected day option. Finish regrouping before checking either.
    for (const { input, night, name } of papers) {
      const group = auto ? (night ? 'night-theme' : 'day-theme') : 'theme'
      if (input.name === group) continue
      input.name = group
      input.setAttribute('aria-label', auto ? (night ? '夜间，' : '日间，') + name : name)
    }
    for (const { id, input, night, name } of papers) {
      input.checked = auto ? id === (night ? state.nightTheme : state.dayTheme) : id === state.theme
      // Both radio groups remember a choice, but only one paper is in use.
      input.ariaCurrent = id === current ? 'true' : null
      if (id === current) {
        input.setAttribute('aria-describedby', active.id)
        const status = '正在使用 · ' + name
        if (active.textContent !== status) active.textContent = status
      } else if (input.checked) {
        input.setAttribute('aria-describedby', saved.id)
        hint = night
          ? `「${name}」已设为夜间主题，系统切换到深色时生效。`
          : `「${name}」已设为日间主题，系统切换到浅色时生效。`
      } else input.removeAttribute('aria-describedby')
    }
    if (saved.textContent !== hint) saved.textContent = hint
    for (const input of colors) input.checked = input.value === state.accent
  }
  sync()
  onThemeChange(sync)
  panel.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return
    // The latest radio selection can precede the next composited frame.
    const selected = currentAppearance().theme
    for (const { id, input } of papers) input.autofocus = id === selected
  })
}
