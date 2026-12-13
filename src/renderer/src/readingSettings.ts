import { getState, readingDefaults, saveState, type ReadingFont } from './state'
import { toolDialog, element, input } from './toolDialog'

function applyTypography(target: HTMLElement) {
  const { readingFont, readingLineHeight } = getState()
  if (readingFont === 'theme') target.style.removeProperty('--reading-font')
  else target.style.setProperty('--reading-font', readingFont === 'serif' ? 'var(--font-serif)' : 'var(--font-ui)')
  target.style.setProperty('--reading-line-height', String(readingLineHeight))
}

export function applyReadingSettings() {
  const state = getState(), preview = document.getElementById('preview')!
  preview.style.setProperty('--reading-max-width', state.readingFit ? 'none' : `${state.readingWidth}px`)
  preview.style.setProperty('--reading-padding', `${state.readingPadding}px`)
  applyTypography(preview)
}

function choice(label: string, options: Record<string, string>) {
  const wrap = element('label', label, 'tool-field'), field = element('select')
  field.setAttribute('aria-label', label)
  for (const [value, name] of Object.entries(options)) field.append(new Option(name, value))
  wrap.append(field)
  return { wrap, field }
}

function range(label: string, min: number, max: number, step: number) {
  const { wrap, field } = input(label, '', 'range')
  field.min = String(min); field.max = String(max); field.step = String(step)
  const value = element('output')
  wrap.classList.add('reading-range')
  wrap.append(value)
  return { wrap, field, value }
}

export function openReadingSettings() {
  const d = toolDialog('阅读排版'), state = getState()
  d.dialog.classList.add('reading-settings')
  const excerpt = document.querySelector('#preview > p')?.textContent?.trim().slice(0, 120)
  const sample = element('div', excerpt && excerpt.length >= 32 ? excerpt : '明月松间照，清泉石上流。\n竹喧归浣女，莲动下渔舟。', 'md-preview reading-sample')
  const paper = element('div', '', 'reading-paper')
  paper.append(sample)
  const row = element('div', '', 'tool-row')
  const font = choice('正文字体', { theme: '跟随主题', serif: '衬线体（宋体）', sans: '无衬线体（黑体）' })
  const mode = choice('正文宽度模式', { fixed: '限制最大宽度', fit: '铺满阅读区域' })
  row.append(font.wrap, mode.wrap)
  const spacing = range('正文行距', 1.4, 2.4, 0.1)
  const width = range('最大宽度（像素）', 640, 1600, 20)
  const padding = range('左右留白（像素）', 12, 64, 2)
  d.body.append(paper, row, spacing.wrap, width.wrap, padding.wrap)
  const presets = element('div', '', 'reading-presets')
  const presetButtons = new Map<number, HTMLButtonElement>()
  d.body.append(element('div', '宽度预设', 'reading-caption'), presets)
  const refresh = () => {
    applyTypography(sample)
    font.field.value = state.readingFont
    mode.field.value = state.readingFit ? 'fit' : 'fixed'
    spacing.field.value = String(state.readingLineHeight)
    spacing.value.textContent = `${state.readingLineHeight.toFixed(1)} 倍`
    width.field.value = String(state.readingWidth)
    padding.field.value = String(state.readingPadding)
    width.field.disabled = state.readingFit
    width.value.textContent = state.readingFit ? '自动' : `${state.readingWidth} px`
    padding.value.textContent = `${state.readingPadding} px`
    for (const [n, button] of presetButtons) button.setAttribute('aria-pressed', String(!state.readingFit && n === state.readingWidth))
  }
  const commit = () => { refresh(); applyReadingSettings(); saveState() }
  font.field.onchange = () => { state.readingFont = font.field.value as ReadingFont; commit() }
  mode.field.onchange = () => { state.readingFit = mode.field.value === 'fit'; commit() }
  spacing.field.oninput = () => { state.readingLineHeight = spacing.field.valueAsNumber; commit() }
  width.field.oninput = () => { state.readingWidth = width.field.valueAsNumber; commit() }
  padding.field.oninput = () => { state.readingPadding = padding.field.valueAsNumber; commit() }
  for (const n of [800, 1000, 1200]) {
    const button = element('button', `${n} px`)
    button.onclick = () => { state.readingFit = false; state.readingWidth = n; commit() }
    presetButtons.set(n, button); presets.append(button)
  }
  const reset = element('button', '恢复默认', 'reading-reset')
  reset.onclick = () => { Object.assign(state, readingDefaults); commit() }
  d.footer.querySelector('button')?.classList.add('reading-done')
  d.footer.prepend(reset, element('span', '自动保存在本机', 'tool-hint'))
  refresh()
}
