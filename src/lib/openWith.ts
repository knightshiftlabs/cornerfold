// "Open with Cornerfold": once installed as an app, the computer's file menus can open PDFs, Office files and pictures in
// it (file_handlers in the manifest, vite.config.ts). The browser hands over the files themselves, from the disk, and
// they are read like ones dropped on the page. Only Chrome and Edge on computers do this so far; elsewhere this does
// nothing.
interface FileHandle {
  getFile: () => Promise<File>
}
interface LaunchQueue {
  setConsumer: (consumer: (launch: { files?: readonly FileHandle[] }) => void) => void
}

export function startOpenWith(take: (files: File[]) => void, failed: () => void, queue = (globalThis as { launchQueue?: LaunchQueue }).launchQueue) {
  queue?.setConsumer(async ({ files }) => {
    if (!files?.length) return
    const read = await Promise.allSettled(files.map((f) => f.getFile()))
    const got = read.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
    if (got.length) take(got)
    if (got.length < files.length) failed()
  })
}
