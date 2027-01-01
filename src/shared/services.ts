/** Only public settings and task text cross the preload bridge. Secrets never return. */
export type ModelAction = 'explain' | 'translate' | 'summarize' | 'chat'
export interface ModelMessage { role: 'user' | 'assistant'; content: string }
export type DiagramProvider = 'plantuml' | 'kroki'
export const REFERENCE_LIMIT = 20000
export const MAX_OUTPUT_TOKENS = 131072
export function validateOutputLimit(value?: number): number | undefined {
  if (value !== undefined && (!Number.isInteger(value) || value < 1 || value > MAX_OUTPUT_TOKENS)) {
    throw new Error(`输出上限须为 1–${MAX_OUTPUT_TOKENS} 的整数，留空使用服务默认值。`)
  }
  return value
}
export interface ServiceSettings {
  plantumlUrl: string
  diagramProvider?: DiagramProvider
  provider: 'compatible' | 'ollama'
  endpoint: string
  model: string
  maxTokens?: number
  hasKey: boolean
  keyStorage: 'encrypted' | 'session' | 'none'
  secureStorage: boolean
}
export interface ServiceSettingsInput {
  /** Scope prevents an open dialog overwriting unrelated settings saved elsewhere. */
  scope?: 'diagram' | 'model' | 'credential'
  plantumlUrl: string
  diagramProvider?: DiagramProvider
  provider: 'compatible' | 'ollama'
  endpoint: string
  model: string
  /** Omitted to let the provider choose its output limit. */
  maxTokens?: number
  key?: string
  clearKey?: boolean
  rememberKey?: boolean
}
export type ModelConnectionInput = Pick<ServiceSettingsInput, 'provider' | 'endpoint' | 'model' | 'key'>
export type ModelDestination = Pick<ServiceSettings, 'provider' | 'endpoint'>
export type ConfirmedModel = Pick<ServiceSettings, 'provider' | 'endpoint' | 'model'>
export function sameModelDestination(a: ModelDestination, b: ModelDestination): boolean {
  return a.provider === b.provider && a.endpoint === b.endpoint
}
/** Only an explicit empty string in chat mode omits the reference message. */
export interface ModelRequest {
  id: string
  action: ModelAction
  text: string
  language?: string
  question?: string
  history?: ModelMessage[]
  /** Ask compatible chat endpoints for a usage chunk only when explicitly enabled. */
  includeUsage?: boolean
}
export interface BoundModelRequest extends ModelRequest {
  destination: ModelDestination
  /** Chat requests must match the model approved for the selection or document. */
  confirmedModel?: string
}
export interface ModelChunk { id: string; text: string; thinking?: boolean }
// Counts are optional. Cache and reasoning counts are subsets of input and output.
export interface TokenUsage {
  input?: number
  output?: number
  total?: number
  cacheHit?: number
  cacheMiss?: number
  reasoning?: number
}
export interface ModelCompletion { text: string; usage?: TokenUsage }
