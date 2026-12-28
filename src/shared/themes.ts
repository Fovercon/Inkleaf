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
  { id: 'inkstone', label: '松烟' },
] as const

export const accents = [
  { id: 'theme', label: '跟随主题' },
  { id: 'pine', label: '松绿' },
  { id: 'cinnabar', label: '朱砂' },
  { id: 'indigo', label: '靛蓝' },
  { id: 'ochre', label: '赭石' },
] as const

export type Accent = typeof accents[number]['id']
export type ReadingStyle = 'classic' | 'modern'
export type ThemePref = typeof themes[number]['id']
export type ResolvedTheme = Exclude<ThemePref, 'auto'>

export function isThemePreference(value: unknown): value is ThemePref {
  return themes.some(theme => theme.id === value)
}

export function isDarkTheme(theme: ResolvedTheme): boolean {
  return theme === 'dark' || theme === 'midnight' || theme === 'inkstone'
}
