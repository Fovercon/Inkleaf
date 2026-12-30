import { utilityProcess, type UtilityProcess } from 'electron'
import path from 'node:path'
import type { FsEvent } from '../shared/ipc'
import type { DocumentRequest } from './document-reader'
import type { LibraryReader } from './libraryFiles'

type Method = Exclude<keyof LibraryReader, 'watch'>
type Result<K extends Method> = Awaited<ReturnType<LibraryReader[K]>>
export type LibraryRequest = { id: number; method: Exclude<Method, 'document'> | 'watch'; path: string }
  | { id: number; method: 'document'; path: DocumentRequest }
  | { id: number; method: 'unwatch' }
export type LibraryReply = { id: number; result: Result<Method> }
  | { id: number; error: string } | { id: number; change: FsEvent }

interface Request {
  method: Method
  resolve(value: Result<Method>): void
  reject(error: Error): void
}

/**
 * A stalled scandir can outlive Electron's quit event. Keep library enumeration
 * and recursive watching off the main process's libuv pool. The helper never
 * owns a document or session write.
 */
export class LibraryProcess implements LibraryReader {
  private child?: UtilityProcess
  private nextId = 0
  private requests = new Map<number, Request>()
  private watching?: { id: number; root: string; change: (event: FsEvent) => void }
  private paused = false
  private stopped = false

  private connect() {
    if (this.stopped) throw new Error('书库已停止读取')
    if (this.child) return this.child
    const child = utilityProcess.fork(path.join(__dirname, 'libraryWorker.js'), [], { serviceName: 'Inkleaf Library' })
    this.child = child
    child.on('message', (reply: LibraryReply) => {
      if (child !== this.child) return
      if ('change' in reply) {
        if (this.watching?.id === reply.id) this.watching.change(reply.change)
        return
      }
      if ('error' in reply && this.watching?.id === reply.id) {
        this.watching.change({ event: 'watch-error', path: this.watching.root })
        return
      }
      const pending = this.requests.get(reply.id)
      if (!pending) return
      this.requests.delete(reply.id)
      if ('error' in reply) pending.reject(new Error(reply.error))
      else pending.resolve(reply.result)
    })
    child.once('exit', () => {
      if (child !== this.child) return
      this.child = undefined
      this.rejectAll()
      this.watching?.change({ event: 'watch-error', path: this.watching.root })
    })
    if (this.watching) {
      const { id, root } = this.watching
      child.postMessage({ id, method: 'watch', path: root })
    }
    return child
  }

  private request<K extends Method>(method: K, file: Parameters<LibraryReader[K]>[0]): Promise<Result<K>> {
    return new Promise((resolve, reject) => {
      if (this.paused && method === 'tree') throw new Error('已取消目录扫描')
      const child = this.connect()
      const id = ++this.nextId
      child.postMessage({ id, method, path: file })
      this.requests.set(id, { method, resolve: value => resolve(value as Result<K>), reject })
    })
  }

  tree(root: string) { return this.request('tree', root) }
  list(root: string) { return this.request('list', root) }
  read(file: string) { return this.request('read', file) }
  exists(file: string) { return this.request('exists', file) }
  realpath(file: string) { return this.request('realpath', file) }
  document(request: DocumentRequest) { return this.request('document', request) }

  watch(root: string, change: (event: FsEvent) => void) {
    const id = ++this.nextId
    this.connect().postMessage({ id, method: 'watch', path: root } satisfies LibraryRequest)
    this.watching = { id, root, change }
    return {
      close: async () => {
        if (this.watching?.id !== id) return
        this.watching = undefined
        this.child?.postMessage({ id, method: 'unwatch' } satisfies LibraryRequest)
      },
    }
  }

  // Release the navigation queue before asking it to flush edits. If the user
  // cancels, the library and its existing watch are still valid. Late replies
  // carry retired request IDs and cannot commit a library switch.
  pauseScans(paused: boolean) {
    this.paused = paused
    if (!paused) return
    for (const [id, request] of this.requests) {
      if (request.method !== 'tree') continue
      this.requests.delete(id)
      request.reject(new Error('已取消目录扫描'))
    }
  }

  private rejectAll() {
    for (const request of this.requests.values()) request.reject(new Error('书库读取进程已结束'))
    this.requests.clear()
  }

  resume() { this.stopped = false }

  stop() {
    this.stopped = true
    this.watching = undefined
    this.rejectAll()
    this.child?.kill()
    this.child = undefined
  }
}
