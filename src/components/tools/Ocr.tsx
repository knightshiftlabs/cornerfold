import { isCancelled } from '../../lib/cancel'
import { useStore } from '../../lib/store'
import { Button, Sheet } from '../ui'

/** Read text in scans: OCR for the chosen pages that are pictures, so their words can be searched and redacted. */
export default function OcrPanel() {
  const close = useStore((s) => s.closeTool)
  const total = useStore((s) => s.pages.length)
  const chosen = useStore((s) => s.selected.size)
  const busy = useStore((s) => s.busy)
  const scope = chosen ? `the ${chosen} ${chosen === 1 ? 'page' : 'pages'} you selected` : total === 1 ? 'the page' : `all ${total} pages`

  const run = async () => {
    close()
    const st = useStore.getState()
    st.setBusy('Getting ready')
    try {
      const { recognizePages, describeOcr } = await import('../../lib/ocr')
      const result = await recognizePages((label) => useStore.getState().setBusy(label))
      useStore.getState().notify(describeOcr(result))
    } catch (e) {
      if (!isCancelled(e))
        useStore.getState().notify(`Couldn’t read the text: ${e instanceof Error ? e.message : String(e)}. If this is the first time, Cornerfold needs to be online once to fetch its text reader.`, { tone: 'error' })
    } finally {
      useStore.getState().setBusy(null)
    }
  }

  return (
    <Sheet
      title="Read text in scans"
      intro={`Reads the words on scanned pages and photos among ${scope}, so you can select, search and copy them, and find and redact them. The pages look exactly as before.`}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" data-autofocus disabled={!!busy} onClick={() => void run()}>
            Read text
          </Button>
        </>
      }
    >
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted">
        <li>English text only for now. Clean, straight scans read best; handwriting and photos taken at an angle read poorly.</li>
        <li>Pages that already have text are left as they are.</li>
        <li>It takes a few seconds a page on a computer, longer on a phone.</li>
        <li>The first time, Cornerfold downloads its text reader from this site, about 4.5 MB, and keeps it so it works offline after that. Your files never leave your device.</li>
      </ul>
    </Sheet>
  )
}
