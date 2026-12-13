import { getState, saveState } from './state'
import { isDarkTheme, isThemePreference, themes, type ResolvedTheme, type ThemePref } from '../../shared/themes'

const mq = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<(t: ResolvedTheme) => void>()
let resolved: ResolvedTheme = 'light'

export function applyTheme() {
  const pref = getState().theme
  resolved = pref === 'auto' ? (mq.matches ? 'dark' : 'light') : pref
  document.body.dataset.theme = resolved
  listeners.forEach((fn) => fn(resolved))
}

export function currentTheme(): ResolvedTheme {
  return resolved
}

export function isDark(): boolean {
  return isDarkTheme(resolved)
}

export function setTheme(t: ThemePref) {
  getState().theme = isThemePreference(t) ? t : 'auto'
  saveState()
  applyTheme()
}

export function setupThemePicker(container: HTMLElement) {
  const choices = themes.map(({ id, label }) => {
    const option = document.createElement('label')
    const input = document.createElement('input')
    input.type = 'radio'
    input.name = 'theme'
    input.value = id
    input.checked = getState().theme === id
    input.onchange = () => setTheme(id)
    const sample = document.createElement('span')
    sample.className = 'theme-swatch'
    sample.setAttribute('aria-hidden', 'true')
    if (id === 'auto') sample.classList.add('system-swatch')
    else {
      sample.dataset.sampleTheme = id
      sample.textContent = '文'
    }
    option.append(input, sample, label)
    container.append(option)
    return input
  })
  onThemeChange(() => {
    for (const choice of choices) choice.checked = choice.value === getState().theme
  })
  return choices
}

export function onThemeChange(cb: (t: ResolvedTheme) => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

mq.addEventListener('change', () => {
  if (getState().theme === 'auto') applyTheme()
})
