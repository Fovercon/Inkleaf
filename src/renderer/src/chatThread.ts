import type { ModelDestination, ModelMessage } from '../../shared/services'
import type { SourcePane } from './chatWorkspace'
import type { ModelSelection } from './modelSelection'

export type ChatSource = (ModelSelection & { action: 'selection' }) | { action: 'document'; path: string; text: string; pane?: SourcePane }
export type QuickQuestion = 'explain' | 'summarize'

export interface Turn {
  prompt: string
  output: string
  error?: string
  inserted?: boolean
}

/** Plain window-local data only. No DOM, subscriptions, grants or pending requests. */
export class ChatThread {
  readonly turns: Turn[] = []
  draft = ''
  status = ''
  // Only confirmed offline drafts can survive their first service change.
  // A missing model name never unbinds a previously configured thread.
  connection: 'unknown' | 'offline' | 'connecting' | ModelDestination = 'unknown'
  position?: { messages: number; expanded: boolean; reference: number; start: number; end: number; input: number }

  constructor(readonly source: ChatSource) {}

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
      const { prompt, output, error } = this.turns[i]
      if (error) continue
      if (output.length > 20000) break
      characters += prompt.length + output.length
      if (history.length >= 18 || characters > 40000) { trimmed = true; break }
      history.unshift({ role: 'user', content: prompt }, { role: 'assistant', content: output })
    }
    return { history, trimmed }
  }
}
