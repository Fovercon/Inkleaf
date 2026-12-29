import { getState, saveState } from './state'
import { isDarkTheme, isThemePreference, type ResolvedTheme, type ThemePref } from '../../shared/themes'

const mq = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<(t: ResolvedTheme) => void>()
let resolved: ResolvedTheme = 'light'
let paperChange: ViewTransition | undefined
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')

export function currentAppearance() {
  const state = getState()
  const theme = state.theme === 'auto' ? (mq.matches ? state.nightTheme : state.dayTheme) : state.theme
  const style = state.readingStyle
  const texture = style === 'classic' && state.paperTexture ? 'on' : 'off'
  return { theme, style, texture, accent: state.accent }
}

export function applyTheme(blend = false) {
  const appearance = currentAppearance()
  // Cross-fade a single viewport snapshot, not thousands of individual
  // foreground/background pairs. A rapid second choice always wins.
  const interrupted = !!paperChange
  paperChange?.skipTransition()
  paperChange = undefined
  if (blend && !interrupted && appearance.theme !== resolved && !document.hidden &&
      !reduceMotion.matches && typeof document.startViewTransition === 'function') {
    const transition = document.startViewTransition(() => {
      if (paperChange === transition) paint(appearance)
    })
    paperChange = transition
    // Skipping an animation rejects ready, but still runs the update callback.
    void transition.ready.catch(() => {})
    void transition.finished.finally(() => {
      if (paperChange === transition) paperChange = undefined
    })
  } else paint(appearance)
}

function paint(appearance: ReturnType<typeof currentAppearance>) {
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

export function setTheme(t: ThemePref, blend = false) {
  getState().theme = isThemePreference(t) ? t : 'auto'
  saveState()
  applyTheme(blend)
}

export function onThemeChange(cb: (t: ResolvedTheme) => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

mq.addEventListener('change', () => {
  if (getState().theme === 'auto') applyTheme(true)
})
