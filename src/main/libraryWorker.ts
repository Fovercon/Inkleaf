import { libraryFiles } from './libraryFiles'
import type { LibraryRequest, LibraryReply } from './libraryProcess'

const port = process.parentPort
const reply = (message: LibraryReply) => port.postMessage(message)
let watcher: ReturnType<typeof libraryFiles.watch> | undefined

port.on('message', async ({ data }: { data: LibraryRequest }) => {
  const { id, method } = data
  try {
    if (method === 'unwatch') {
      const previous = watcher
      watcher = undefined
      await previous?.close()
    } else if (method === 'watch') {
      watcher = libraryFiles.watch(data.path, change => reply({ id, change }))
    } else if (method === 'document') {
      reply({ id, result: await libraryFiles.document(data.path) })
    } else {
      reply({ id, result: await libraryFiles[method](data.path) })
    }
  } catch (error) {
    reply({ id, error: error instanceof Error ? error.message : String(error) })
  }
})
