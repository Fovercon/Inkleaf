import { recentHistory } from './recentDocuments'
import { accents, isDarkTheme, isThemePreference, type Accent, type ReadingStyle, type ResolvedTheme, type ThemePref } from '../../shared/themes'
export type { ThemePref } from '../../shared/themes'
export type ReadingFont = 'theme' | 'serif' | 'sans'
/** 面板键：内置四面板 + 注册表面板（如 backlink）动态扩展 */
export type PaneKey = 'sidebar' | 'editor' | 'preview' | 'outline' | (string & {})
export type LayoutMode = 'immersive' | 'reading' | 'writing' | 'custom'
export type PaneLayout = Pick<UiState, 'collapsed' | 'widths' | 'focusMode' | 'typewriter'>

export interface UiState {
  theme: ThemePref
  dayTheme: ResolvedTheme
  nightTheme: ResolvedTheme
  readingStyle: ReadingStyle
  paperTexture: boolean
  accent: Accent
  readingWidth: number
  readingFit: boolean
  readingPadding: number
  readingFont: ReadingFont
  readingLineHeight: number
  /** preview/editor base font multiplier */
  fontScale: number
  /** dim everything except the active block */
  focusMode: boolean
  /** keep the cursor vertically centered while typing */
  typewriter: boolean
  /** 面板开合状态（键为面板 id；面板注册表可动态扩展） */
  collapsed: Record<string, boolean>
  /** 面板宽度（键为面板 id） */
  widths: Record<string, number>
  layoutMode: LayoutMode
  layoutMemory: Partial<Record<LayoutMode, PaneLayout>>
  expandedDirs: string[]
  recent: string[]
  recentOpenedAt: Record<string, number>
  scrollByPath: Record<string, number>
  foldedHeadingsByPath: Record<string, string[]>
  sidebarTab: 'files' | 'recent' | 'tags'
}

const KEY = 'mdr.ui.v1'

export const readingDefaults = {
  readingWidth: 800,
  readingFit: false,
  readingPadding: 24,
  readingFont: 'theme',
  readingLineHeight: 1.9,
} as const

const DEFAULTS: UiState = {
  theme: 'auto',
  dayTheme: 'light',
  nightTheme: 'dark',
  readingStyle: 'modern',
  paperTexture: false,
  accent: 'theme',
  ...readingDefaults,
  fontScale: 1,
  focusMode: false,
  typewriter: false,
  collapsed: { sidebar: false, editor: false, preview: false, outline: false },
  widths: { sidebar: 224, editor: 400, outline: 184 },
  layoutMode: 'custom',
  layoutMemory: {},
  expandedDirs: [],
  recent: [],
  recentOpenedAt: {},
  scrollByPath: {},
  foldedHeadingsByPath: {},
  sidebarTab: 'files',
}

function storedPaper(value: unknown, fallback: ResolvedTheme): ResolvedTheme {
  return isThemePreference(value) && value !== 'auto' && isDarkTheme(value) === isDarkTheme(fallback) ? value : fallback
}

function load(): UiState {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return structuredClone(DEFAULTS)
    const p = JSON.parse(raw) as Partial<UiState>
    return {
      ...DEFAULTS,
      ...p,
      theme: isThemePreference(p.theme) ? p.theme : DEFAULTS.theme,
      dayTheme: storedPaper(p.dayTheme, DEFAULTS.dayTheme),
      nightTheme: storedPaper(p.nightTheme, DEFAULTS.nightTheme),
      // Only the pre-appearance Xuan preset used a serif body and double rules.
      readingStyle: p.readingStyle === 'classic' || p.readingStyle === 'modern'
        ? p.readingStyle : p.theme === 'xuan' ? 'classic' : DEFAULTS.readingStyle,
      paperTexture: p.paperTexture === true,
      accent: accents.find(item => item.id === p.accent)?.id ?? DEFAULTS.accent,
      collapsed: { ...DEFAULTS.collapsed, ...(p.collapsed ?? {}) },
      widths: { ...DEFAULTS.widths, ...(p.widths ?? {}) },
      layoutMode: p.layoutMode === 'reading' || p.layoutMode === 'writing' || p.layoutMode === 'immersive' ? p.layoutMode : 'custom',
      layoutMemory: p.layoutMemory && typeof p.layoutMemory === 'object' && !Array.isArray(p.layoutMemory) ? p.layoutMemory : {},
      expandedDirs: Array.isArray(p.expandedDirs) ? p.expandedDirs.filter(path => typeof path === 'string') : [],
      ...recentHistory(Array.isArray(p.recent) ? p.recent : [], p.recentOpenedAt),
      scrollByPath: Object.fromEntries(Object.entries(p.scrollByPath ?? {}).filter(([, top]) => Number.isFinite(top) && top >= 0)),
      foldedHeadingsByPath: Object.fromEntries(Object.entries(p.foldedHeadingsByPath ?? {}).filter(([, ids]) => Array.isArray(ids) && ids.every(id => typeof id === 'string'))),
      sidebarTab: p.sidebarTab === 'recent' || p.sidebarTab === 'tags' ? p.sidebarTab : 'files',
      fontScale: typeof p.fontScale === 'number' ? Math.min(1.6, Math.max(0.8, p.fontScale)) : 1,
      readingWidth: Number.isFinite(p.readingWidth) ? Math.round(Math.min(1600, Math.max(640, p.readingWidth!)) / 20) * 20 : DEFAULTS.readingWidth,
      readingFit: p.readingFit === true,
      readingPadding: Number.isFinite(p.readingPadding) ? Math.round(Math.min(64, Math.max(12, p.readingPadding!)) / 2) * 2 : DEFAULTS.readingPadding,
      readingFont: p.readingFont === 'sans' || p.readingFont === 'serif' ? p.readingFont : DEFAULTS.readingFont,
      readingLineHeight: Number.isFinite(p.readingLineHeight)
        ? Math.round(Math.min(2.4, Math.max(1.4, p.readingLineHeight!)) * 10) / 10
        : DEFAULTS.readingLineHeight,
      focusMode: p.focusMode === true,
      typewriter: p.typewriter === true,
    }
  } catch {
    return structuredClone(DEFAULTS)
  }
}

let state: UiState = load()

export function getState(): UiState {
  return state
}

// All UI preferences share one record. A later successful write (including
// a scroll or pane change) also persists any previously unsaved changes.
const saveListeners = new Set<(saved: boolean) => void>()
let lastSave: boolean | undefined

export function onPreferenceSave(listener: (saved: boolean) => void) {
  saveListeners.add(listener)
  if (lastSave !== undefined) listener(lastSave)
}

export function saveState() {
  const value = JSON.stringify(state)
  let saved = true
  try {
    localStorage.setItem(KEY, value)
  } catch {
    // Storage may be blocked or full. Keep the running session usable.
    saved = false
  }
  if (lastSave !== saved) {
    lastSave = saved
    for (const listener of saveListeners) listener(saved)
  }
  return saved
}

// runtime (non-persisted) context for the current session
export const runtime = {
  libraryRoot: null as string | null,
  currentFile: null as string | null,
}
