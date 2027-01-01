import type { ModelDestination, ModelMessage, TokenUsage } from '../../shared/services'
import type { UsagePlan } from './tokenUsage'
import type { SourcePane } from './chatWorkspace'
import type { ModelSelection } from './modelSelection'

export type ChatSource = (ModelSelection & { action: 'selection' }) |
  ({ path: string; pane?: SourcePane } & (
    { action: 'none'; text: '' } |
    { action: 'document'; text: string } |
    { action: 'chapter'; text: string; startLine: number; endLine: number }
  ))
export const sourceNames = { none: '不引用', selection: '选文', chapter: '章节', document: '全文' }
export type QuickQuestion = 'explain' | 'summarize'

export interface Turn {
  version: number
  scope: ChatSource['action']
  model: string
  usage?: TokenUsage
  usageExpanded?: boolean
  finished?: boolean
  prompt: string
  output: string
  error?: string
  inserted?: boolean
}

/** Plain window-local data only. No DOM, subscriptions, grants or pending requests. */
export class ChatThread {
  readonly turns: Turn[] = []
  // A session belongs to one provider and endpoint. Changing either discards it.
  readonly plans = new Map<string, UsagePlan>()
  draft = ''
  status = ''
  // Only confirmed offline drafts can survive their first service change.
  // A missing model name never unbinds a previously configured thread.
  connection: 'unknown' | 'offline' | 'connecting' | ModelDestination = 'unknown'
  position?: { messages: number; expanded: boolean; reference: number; start: number; end: number; input: number }

  version = 1
  constructor(public source: ChatSource) {}

  // A scope switch is a hard boundary. Keep answers on screen without
  // retaining the previous document snapshot or replaying it to the service.
  revise(source: ChatSource) {
    if (this.turns.at(-1)?.version === this.version) this.version++
    this.source = source
  }

  matches(selection: ModelSelection) {
    const previous = this.source
    return previous.action === 'selection' && previous.expected === selection.expected &&
      previous.pane === selection.pane && previous.previewLine === selection.previewLine &&
      previous.from === selection.from && previous.to === selection.to && previous.text === selection.text
  }

  // The visible transcript includes interrupted answers. Only completed pairs
  // enter the bounded request context, up to the last oversized reply.
  context() {
    const history: ModelMessage[] = []
    let characters = 0, trimmed = false
    for (let i = this.turns.length - 1; i >= 0; i--) {
      const { prompt, output, error, version } = this.turns[i]
      if (version !== this.version) break
      if (error) continue
      if (output.length > 20000) break
      characters += prompt.length + output.length
      if (history.length >= 18 || characters > 40000) { trimmed = true; break }
      history.unshift({ role: 'user', content: prompt }, { role: 'assistant', content: output })
    }
    return { history, trimmed }
  }
}
