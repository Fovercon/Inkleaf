import fs from 'node:fs/promises'
import path from 'node:path'

export interface DocumentRequest {
  file: string
  realRoot: string
  remainingBytes?: number
}

export interface DocumentReader {
  realpath(file: string): Promise<string>
  document(request: DocumentRequest): Promise<{ raw: string; mtime: number; size: number }>
}

// Resolve and validate in the same process that reads the file. Only the
// application chooses the root, file list and (for search) remaining budget.
export const documentReader: DocumentReader = {
  realpath: file => fs.realpath(file),
  async document({ file, realRoot, remainingBytes }) {
    if (!realRoot || !/\.(md|markdown|mdx)$/i.test(file)) throw new Error('请选择当前书库中的 Markdown 文件')
    const resolved = await fs.realpath(file)
    const relative = path.relative(realRoot, resolved)
    if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
      throw new Error('路径不在当前书库中')
    }
    const info = await fs.stat(resolved)
    if (!info.isFile()) throw new Error('请选择普通文档')
    if (remainingBytes !== undefined && (info.size > 8_000_000 || info.size > remainingBytes)) {
      throw new Error('搜索范围超过 64 MB 或单篇超过 8 MB，请使用路径过滤缩小范围')
    }
    const raw = await fs.readFile(resolved, 'utf8')
    return { raw, mtime: info.mtimeMs, size: info.size }
  },
}
