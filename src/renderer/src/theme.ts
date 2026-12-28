import { getState, saveState } from './state'
import { isDarkTheme, isThemePreference, type ResolvedTheme, type ThemePref } from '../../shared/themes'

const mq = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<(t: ResolvedTheme) => void>()
let resolved: ResolvedTheme = 'light'

export function currentAppearance() {
  const state = getState()
  const theme = state.theme === 'auto' ? (mq.matches ? state.nightTheme : state.dayTheme) : state.theme
  const style = state.readingStyle
  const texture = style === 'classic' && state.paperTexture ? 'on' : 'off'
  return { theme, style, texture, accent: state.accent }
}

export function applyTheme() {
  const appearance = currentAppearance()
  resolved = appearance.theme
  Object.assign(document.body.dataset, appearance)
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

export function onThemeChange(cb: (t: ResolvedTheme) => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

mq.addEventListener('change', () => {
  if (getState().theme === 'auto') applyTheme()
})
