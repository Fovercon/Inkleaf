import { element } from './toolDialog'
import type { ConfirmedModel } from '../../shared/services'
export const surfaceButton = (label: string, run: () => void, parent: HTMLElement) => {
  const b = element('button', label); b.type = 'button'; b.onclick = run; parent.append(b); return b
}
type ConnectionState = 'configured' | 'missing' | 'error'

export function modelConnectionLabel(node: HTMLElement, changed?: (state: ConnectionState, target?: ConfirmedModel) => void) {
  let revision = 0
  node.setAttribute('role', 'status')
  node.textContent = '正在读取模型配置…'
  const refresh = async () => {
    if (revision < 0) return
    const request = ++revision
    let state: ConnectionState, target: ConfirmedModel | undefined
    try {
      const { provider, endpoint, model } = await window.mdr.serviceSettings()
      if (request !== revision) return
      state = endpoint && model ? 'configured' : 'missing'
      if (state === 'configured') target = { provider, endpoint, model }
      node.textContent = state === 'configured' ? `${model} · ${new URL(endpoint).host}` : '尚未配置模型连接'
    } catch {
      if (request !== revision) return
      state = 'error'
      node.textContent = '模型连接暂不可用'
    }
    changed?.(state, target)
  }
  void refresh()
  // The main process notifies every window, including a chat that was
  // already open before its first model was configured.
  const off = window.mdr.onModelDestinationChanged?.(refresh)
  return () => { revision = -1; off?.() }
}
export function copyModelText(text: string, status: HTMLElement) {
  void navigator.clipboard.writeText(text).then(() => { if (status.isConnected) status.textContent = '已复制' }).catch(() => { if (status.isConnected) status.textContent = '复制失败，请手动选择复制' })
}
