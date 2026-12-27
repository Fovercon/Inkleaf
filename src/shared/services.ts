/** Only public settings and task text cross the preload bridge. Secrets never return. */
export type ModelAction = 'explain' | 'translate' | 'summarize' | 'chat'
export interface ModelMessage { role: 'user' | 'assistant'; content: string }
export type DiagramProvider = 'plantuml' | 'kroki'
export interface ServiceSettings {
  plantumlUrl: string
  diagramProvider?: DiagramProvider
  provider: 'compatible' | 'ollama'
  endpoint: string
  model: string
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
export interface ModelRequest { id: string; action: ModelAction; text: string; language?: string; question?: string; history?: ModelMessage[] }
export interface BoundModelRequest extends ModelRequest {
  destination: ModelDestination
  /** Full-document consent is specific to this turn, even on the same service. */
  confirmedModel?: string
}
export interface ModelChunk { id: string; text: string }
