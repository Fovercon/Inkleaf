/** App-level model capability. UI and trusted bundled features share this client;
 * transport, validation, rate limits and credentials remain in the main process. */
import { sameModelDestination, type ConfirmedModel, type ModelDestination, type ModelRequest, type TokenUsage } from '../../shared/services'

interface Active { id: string; cancelled: boolean; done: Promise<unknown> }
let active: Active | undefined
export function createModelSession() {
  let disposed = false, own: Active | undefined
  let destination: ModelDestination | undefined
  return {
    async run(request: Omit<ModelRequest, 'id'>, onText: (text: string) => void, confirmed?: ConfirmedModel,
      onThinking?: () => void, onUsage?: (usage: TokenUsage) => void): Promise<string> {
      if (disposed) throw new Error('会话已关闭')
      // Allow a closed surface to drain its cancellation before another takes over.
      if (active?.cancelled) await active.done.catch(() => {})
      if (disposed) throw new Error('会话已关闭')
      if (active) throw new Error('另一个模型请求正在进行，请先停止后再试')
      const job: Active = { id: crypto.randomUUID(), cancelled: false, done: Promise.resolve() }
      active = own = job
      let output = ''
      const off = window.mdr.onModelChunk(chunk => {
        if (disposed || job.cancelled || chunk.id !== job.id) return
        if (chunk.thinking) { onThinking?.(); return }
        output += chunk.text; onText(output)
      })
      const completion = (async () => {
        if (!destination) {
          // Bind a confirmed disclosure to the exact endpoint the user reviewed.
          const { provider, endpoint } = confirmed ?? await window.mdr.serviceSettings()
          destination = { provider, endpoint }
        }
        if (confirmed && !sameModelDestination(destination, confirmed)) throw new Error('模型服务已更换，未发送。请重新选择文字或引用全文。')
        if (disposed || job.cancelled) throw new Error('请求已取消')
        return window.mdr.runModel({ ...request, id: job.id, destination, confirmedModel: confirmed?.model }, true)
      })()
      job.done = completion
      try {
        const result = await completion
        if (disposed || job.cancelled) throw new Error('请求已取消')
        if (result.usage) onUsage?.(result.usage)
        return result.text
      } catch (error) {
        throw new Error(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : '模型请求失败，请重试')
      } finally { off(); if (active === job) active = undefined; if (own === job) own = undefined }
    },
    cancel() {
      if (own) { own.cancelled = true; void window.mdr.cancelModel(own.id).catch(() => {}) }
    },
    dispose() { disposed = true; this.cancel() },
  }
}
