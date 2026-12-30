/** Electron adapter; the index itself is independently testable filesystem code. */
import path from 'node:path'
import { app } from 'electron'
import type { DocumentReader } from './document-reader'
import { DocumentIndex } from './document-index'
export type { IndexLink, DocIndexEntry, TagCount, Backlink } from './document-index'

let index: DocumentIndex
export function initializeIndex(reader: DocumentReader) {
  index = new DocumentIndex(path.join(app.getPath('userData'), 'index.json'), reader)
}
export const buildIndex = (root: string, files: string[] | Promise<string[]>) => index.build(root, files)
export const clearIndex = () => index.clear()
export const indexFile = (p: string, saved?: string) => index.update(p, saved)
export const unindexPath = (p: string) => index.remove(p)
export const resolveName = (name: string, from?: string) => index.resolve(name, from)
export const queryTags = () => index.tags()
export const queryBacklinks = (name: string) => index.backlinks(name)
export const listNames = () => index.names()
export const queryFilesByTag = (tag: string) => index.filesByTag(tag)
export const peekDoc = (p: string, maxChars = 240) => index.peek(p, maxChars)

export const queryRelations = (target: string, scanMentions: boolean, signal: AbortSignal) => index.relations(target, scanMentions, signal)
