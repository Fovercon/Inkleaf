/** Keep the native menu, command palette and appearance picker in the same order. */
export const themes = [
  { id: 'auto', label: '跟随系统' },
  { id: 'light', label: '暖白纸面' },
  { id: 'sepia', label: '羊皮纸' },
  { id: 'green', label: '护眼绿' },
  { id: 'xuan', label: '宣纸' },
  { id: 'mist', label: '雾蓝' },
  { id: 'dark', label: '深色' },
  { id: 'midnight', label: '午夜' },
] as const

export type ThemePref = typeof themes[number]['id']
export type ResolvedTheme = Exclude<ThemePref, 'auto'>

export function isThemePreference(value: unknown): value is ThemePref {
  return themes.some(theme => theme.id === value)
}

export function isDarkTheme(theme: ResolvedTheme): boolean {
  return theme === 'dark' || theme === 'midnight'
}
