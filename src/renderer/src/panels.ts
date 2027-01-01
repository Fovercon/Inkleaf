/**
 * 面板注册表：声明式注册左侧和右侧面板，统一管理宽度、折叠与布局。
 * 编辑器/预览不属于侧栏面板体系，仍由总装的专用逻辑管理。
 */
import type { PaneKey } from './state'

export type PanelSlot = 'left' | 'right'

export interface PanelDef {
  /** 对应 UiState.collapsed / widths 的键 */
  id: PaneKey | string
  slot: PanelSlot
  el: HTMLElement
  /** Shared rails resize their container, while each aside keeps its collapse state. */
  widthTarget?: HTMLElement
  resizer: HTMLElement
  min: number
  max: number
  defaultWidth: number
  /** 与另一面板共享宽度（右栏堆叠面板）：不设自身宽度，随容器铺满 */
  sharesWidth?: string
}

const panels = new Map<string, PanelDef>()

export function registerPanel(def: PanelDef): void {
  panels.set(def.id, def)
}

export function getPanel(id: string): PanelDef | undefined {
  return panels.get(id)
}

export function listPanels(): PanelDef[] {
  return [...panels.values()]
}

/** Allocate the document first. An explicitly opened rail takes precedence on
 * small windows. None of the temporary widths is written to UI preferences. */
export function fitWorkspace(width: number, split: boolean, left: number, right: number, preferred?: PanelSlot, reserve?: number) {
  const minimumLeft = Math.min(left, 192)
  const minimumRight = Math.min(right, 166)
  let available = Math.max(0, width - (reserve ?? (split ? 680 : 480)))
  if (preferred && reserve === undefined) {
    const preferredWidth = preferred === 'left' ? left : right
    available = Math.max(available, Math.min(preferredWidth, 240, Math.max(192, width - (split ? 480 : 320))))
  }
  if (left && right && available < minimumLeft + minimumRight) {
    if (preferred === 'right') left = 0
    else right = 0
  }
  if (available < minimumLeft) left = 0
  if (available < minimumRight) right = 0
  if (left + right > available) {
    const minLeft = left ? minimumLeft : 0
    const minRight = right ? minimumRight : 0
    const spare = available - minLeft - minRight
    const wanted = left + right - minLeft - minRight
    left = minLeft + Math.round(spare * (left - minLeft) / wanted)
    right = available - left
  }
  return { left, right, documentWidth: width - left - right }
}

/** One gesture owns the divider until it commits or is cancelled. */
export function attachResizer(
  handle: HTMLElement, target: HTMLElement, { min, max, slot }: Pick<PanelDef, 'min' | 'max' | 'slot'>,
  { preview, commit, signal }: { preview: (width?: number) => void; commit: (width: number) => void; signal?: AbortSignal },
) {
  const direction = slot === 'left' ? 1 : -1
  // Split view can lower the upper bound to reserve room for the preview.
  const clamp = (width: number) => Math.round(Math.min(Number(handle.getAttribute('aria-valuemax')), Math.max(min, width)))
  handle.setAttribute('aria-valuemin', String(min))
  handle.setAttribute('aria-valuemax', String(max))
  const observer = new ResizeObserver(() => {
    if (!target.offsetWidth) return
    handle.setAttribute('aria-valuenow', String(target.offsetWidth))
    handle.setAttribute('aria-valuetext', target.offsetWidth + ' 像素')
  })
  observer.observe(target)
  signal?.addEventListener('abort', () => observer.disconnect(), { once: true })

  handle.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey || handle.classList.contains('active')) return
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const step = (e.shiftKey ? 32 : 8) * (e.key === 'ArrowRight' ? 1 : -1)
    const width = clamp(target.offsetWidth + direction * step)
    if (width !== target.offsetWidth) commit(width)
  }, { signal })
  handle.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !e.isPrimary || handle.classList.contains('active')) return
    e.preventDefault()
    const width = target.offsetWidth
    const gesture = new AbortController()
    const options = { signal: gesture.signal }
    let frame = 0, pending = width, displayed = width
    handle.setPointerCapture(e.pointerId)
    handle.classList.add('active')
    const measure = (x: number) => clamp(width + direction * (x - e.clientX))
    const finish = (final?: number) => {
      gesture.abort()
      cancelAnimationFrame(frame)
      handle.classList.remove('active')
      if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId)
      // A cancelled drag or a simple click never persists a responsive width.
      if (final !== undefined && final !== width) commit(final)
      else if (displayed !== width && !signal?.aborted) preview()
    }
    handle.addEventListener('pointermove', ev => {
      if (ev.pointerId !== e.pointerId) return
      pending = measure(ev.clientX)
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0
        if (pending === displayed) return
        displayed = pending
        preview(pending === width ? undefined : pending)
      })
    }, options)
    handle.addEventListener('pointerup', ev => {
      if (ev.pointerId === e.pointerId) finish(measure(ev.clientX))
    }, options)
    const cancel = (ev: PointerEvent) => { if (ev.pointerId === e.pointerId) finish() }
    handle.addEventListener('pointercancel', cancel, options)
    handle.addEventListener('lostpointercapture', cancel, options)
    signal?.addEventListener('abort', () => finish(), options)
    window.addEventListener('blur', () => finish(), options)
    window.addEventListener('keydown', ev => {
      if (ev.key !== 'Escape') return
      ev.preventDefault()
      ev.stopPropagation()
      finish()
    }, { ...options, capture: true })
  }, { signal })
}
