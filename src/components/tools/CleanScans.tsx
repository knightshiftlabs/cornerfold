import { useEffect, useState } from 'react'
import { LoaderCircle } from '../icons'
import { isCancelled } from '../../lib/cancel'
import type { CleanOptions } from '../../lib/scanClean'
import { useStore } from '../../lib/store'
import { Button, Sheet } from '../ui'
import { Choices } from './parts'

type Shown = { before: string; after: string | null; number: number; angle: number }

/** Clean up scans: straighten, whiten grey paper and clear dark edges, with a before and after to judge by. */
export default function CleanScansPanel() {
  const close = useStore((s) => s.closeTool)
  const total = useStore((s) => s.pages.length)
  const chosen = useStore((s) => s.selected.size)
  const busy = useStore((s) => s.busy)
  const [o, setO] = useState<CleanOptions>({ straighten: true, whiten: true, edges: true, look: 'colour' })
  const [shown, setShown] = useState<Shown | 'none' | null>(null)
  const [working, setWorking] = useState(true)
  const n = chosen || total
  const scope = chosen ? `the ${chosen === 1 ? 'page' : `${chosen} pages`} you selected` : total === 1 ? 'your page' : `your ${total} pages`

  useEffect(() => {
    let wanted = true
    let urls: string[] = []
    setWorking(true)
    // A moment's wait, so ticking two boxes quickly draws the page once.
    const timer = setTimeout(async () => {
      try {
        const { previewClean } = await import('../../lib/scanCleanRun')
        const made = await previewClean(o, () => wanted)
        if (!wanted) return
        if (!made) setShown('none')
        else {
          urls = [made.before, ...(made.after ? [made.after] : [])].map((b) => URL.createObjectURL(b))
          setShown({ before: urls[0], after: urls[1] ?? null, number: made.number, angle: made.angle })
        }
      } catch {
        if (wanted) setShown('none')
      }
      if (wanted) setWorking(false)
    }, 120)
    return () => {
      wanted = false
      clearTimeout(timer)
      // Kept a little longer than they are shown: the next pair replaces them only once it is ready.
      setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 10_000)
    }
  }, [o])

  const run = async () => {
    close()
    const st = useStore.getState()
    st.setBusy('Getting ready')
    try {
      const { cleanPages, describeClean } = await import('../../lib/scanCleanRun')
      const result = await cleanPages(o, (label) => useStore.getState().setBusy(label))
      useStore.getState().notify(describeClean(result), result.cleaned ? { action: { label: 'Read their text', run: () => useStore.getState().openTool('ocr') } } : undefined)
    } catch (e) {
      if (!isCancelled(e)) useStore.getState().notify(`Couldn’t clean the pages: ${e instanceof Error ? e.message : String(e)}`, { tone: 'error' })
    } finally {
      useStore.getState().setBusy(null)
    }
  }

  const tick = (key: 'straighten' | 'whiten' | 'edges', label: string, hint: string) => (
    <label className="flex gap-3">
      <input type="checkbox" checked={o[key]} onChange={(e) => setO({ ...o, [key]: e.currentTarget.checked })} className="mt-0.5 size-5 shrink-0 accent-[var(--ink)]" />
      <span>
        <span className="block font-semibold">{label}</span>
        <span className="block text-muted">{hint}</span>
      </span>
    </label>
  )
  const nothing = !o.straighten && !o.whiten && !o.edges && o.look === 'colour'

  return (
    <Sheet
      title="Clean up scans"
      intro={`Makes scans and photos of paper easier to read. Works on ${scope}: ${n === 1 ? 'a clean copy replaces it' : 'clean copies replace the scans'} here, and Undo brings ${n === 1 ? 'the original' : 'the originals'} back.`}
      onClose={close}
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" data-autofocus disabled={!!busy || nothing || shown === 'none'} onClick={() => void run()}>
            Clean up
          </Button>
        </>
      }
    >
      <div className="space-y-5 text-sm">
        {shown === 'none' ? (
          <p role="status" className="rounded-2xl border border-line p-3.5">
            There’s no scan to clean here. Pages with text, links, form fields, or marks you’ve added are left as they are.
          </p>
        ) : (
          <div role="group" aria-label="Before and after" aria-busy={working} className="grid grid-cols-2 gap-3">
            {(['before', 'after'] as const).map((which) => (
              <figure key={which}>
                <div className="flex h-56 items-center justify-center overflow-hidden rounded-xl border border-line bg-desk-2 p-2">
                  {shown && shown[which] ? (
                    <img src={shown[which]!} alt={`Page ${shown.number} ${which === 'before' ? 'as it is' : 'cleaned'}`} className={`max-h-full max-w-full object-contain shadow-sm ${working ? 'opacity-60' : ''}`} />
                  ) : shown ? (
                    <span className="p-2 text-center text-muted">This looks like a picture, not paper, so it’s left alone.</span>
                  ) : (
                    <LoaderCircle className="spin size-5" aria-hidden="true" />
                  )}
                </div>
                <figcaption className="mt-1.5 text-center text-muted">{which === 'before' ? (shown ? `Page ${shown.number}, before` : 'Before') : shown?.angle ? `After, turned ${Math.abs(shown.angle).toFixed(1)}°` : 'After'}</figcaption>
              </figure>
            ))}
          </div>
        )}
        <div className="space-y-3">
          {tick('straighten', 'Straighten', 'Turns a tilted page until its lines are level.')}
          {tick('whiten', 'Whiten the paper', 'Evens out grey paper, shadows and speckle. Very pale shading and pencil may fade.')}
          {tick('edges', 'Clear dark edges', 'Removes the dark strips a scanner leaves around the paper.')}
        </div>
        <div>
          <p className="mb-1.5 font-semibold">Look</p>
          <Choices<CleanOptions['look']> label="Look" value={o.look} onChange={(look) => setO({ ...o, look })} options={[{ value: 'colour', label: 'Keep colours' }, { value: 'grey', label: 'Black and white' }]} />
        </div>
        <p className="text-muted">Cleaning changes how a page looks, so keep the original of anything official. Cornerfold never changes your own file.</p>
      </div>
    </Sheet>
  )
}
