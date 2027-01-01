import { beforeEach, describe, expect, it } from 'vitest'
import { MOST_HELD, onRelease, useStore, type Page, type Source } from '../src/lib/store'

const src = (id: string): Source => ({ id, name: id, kind: 'pdf', bytes: new Uint8Array(1), pageCount: 1 })
const page = (id: string, sourceId: string): Page => ({ id, sourceId, index: 0, rotation: 0 })
let released: string[] = []

beforeEach(() => {
  useStore.setState({ sources: {}, pages: [], selected: new Set(), anchor: null, past: [], future: [] })
  released = []
  onRelease((ids) => released.push(...ids))
  useStore.getState().addPages([src('a'), src('b')], [page('p1', 'a'), page('p2', 'b'), page('p3', 'b')])
})

describe('editing and undo', () => {
  it('undoes and redoes every kind of edit', () => {
    const s = useStore.getState
    s().rotate(new Set(['p2']), 90)
    s().reorder('p3', 'p1')
    s().remove(new Set(['p1']))
    expect(s().pages.map((p) => p.id)).toEqual(['p3', 'p2'])
    s().undo()
    s().undo()
    expect(s().pages.map((p) => p.id)).toEqual(['p1', 'p2', 'p3'])
    expect(s().pages[1].rotation).toBe(90)
    s().redo()
    expect(s().pages.map((p) => p.id)).toEqual(['p3', 'p1', 'p2'])
  })

  it('keeps rotation cumulative so animations never spin backwards', () => {
    for (let i = 0; i < 5; i++) useStore.getState().rotate(new Set(['p1']), 90)
    expect(useStore.getState().pages[0].rotation).toBe(450)
  })

  it('selects ranges with shift-click', () => {
    useStore.getState().select('p1', 'toggle')
    useStore.getState().select('p3', 'range')
    expect([...useStore.getState().selected].sort()).toEqual(['p1', 'p2', 'p3'])
  })

  it('drops deleted pages from the selection', () => {
    useStore.getState().select('p1', 'toggle')
    useStore.getState().remove(new Set(['p1']))
    expect(useStore.getState().selected.size).toBe(0)
  })
})

describe('freeing memory (regression: deleted files were kept forever)', () => {
  it('keeps a deleted file while it can still be undone', () => {
    useStore.getState().remove(new Set(['p1']))
    expect(released).toEqual([])
    expect(useStore.getState().sources.a).toBeDefined()
  })

  it('releases it once no undo step can bring it back', () => {
    useStore.getState().remove(new Set(['p1']))
    for (let i = 0; i < 101; i++) useStore.getState().rotate(new Set(['p2']), 90)
    expect(released).toEqual(['a'])
    expect(Object.keys(useStore.getState().sources)).toEqual(['b'])
  })

  it('lets go of the oldest steps once the copies only they need come to too much, and never of the last one', () => {
    // Each change of text on a page of photos puts a new copy of it in place of the old one.
    const heavy = (id: string, megabytes: number) => ({ ...src(id), bytes: { length: megabytes * 1024 * 1024 } as Uint8Array })
    const swap = (n: number, megabytes: number) => useStore.getState().swapPages([heavy(`copy${n}`, megabytes)], { p1: { sourceId: `copy${n}`, index: 0 } })
    for (let n = 1; n <= 12; n++) swap(n, 30)
    const s = useStore.getState
    expect(Object.keys(s().sources)).toEqual(['b', ...[6, 7, 8, 9, 10, 11, 12].map((n) => `copy${n}`)]) // six to go back to, 180 MB, and the one shown
    expect(s().past).toHaveLength(6)
    expect(released).toEqual(['a', 'copy1', 'copy2', 'copy3', 'copy4', 'copy5'])
    swap(13, MOST_HELD / 1024 / 1024 + 50)
    swap(14, 1)
    expect(s().past).toHaveLength(1)
    s().undo()
    expect(s().pages[0].sourceId).toBe('copy13')
  })

  it('never releases a file that is still on the page', () => {
    for (let i = 0; i < 150; i++) useStore.getState().rotate(new Set(['p1']), 90)
    expect(released).toEqual([])
  })
})

describe('letting go of signatures and form answers that nothing uses', () => {
  const sig = (id: string) => ({ id, bytes: new Uint8Array(4), mime: 'image/png' as const, width: 10, height: 5 })
  const mark = (imageId: string) => ({ id: `m-${imageId}`, kind: 'image' as const, x: 0.1, y: 0.1, w: 0.2, h: 0.1, imageId })
  const ids = () => Object.keys(useStore.getState().markImages).sort()
  beforeEach(() => {
    useStore.setState({ markImages: {}, fieldValues: {} })
    for (const id of ['one', 'two', 'three', 'four']) useStore.getState().addMarkImage(sig(id))
  })

  it('keeps a signature that a page uses, and the two newest for reuse, and lets the rest go', () => {
    useStore.getState().setMarks('p1', [mark('one')])
    expect(ids()).toEqual(['four', 'one', 'three'])
  })

  it('keeps a signature that only an undo step still uses, and drops it once no step can bring it back', () => {
    useStore.getState().setMarks('p1', [mark('one')])
    useStore.getState().setMarks('p1', [])
    expect(ids()).toContain('one')
    for (let i = 0; i < 101; i++) useStore.getState().rotate(new Set(['p2']), 90)
    expect(ids()).toEqual(['four', 'three'])
  })

  it('undo brings back a page with its signature after the signature was removed', () => {
    useStore.getState().setMarks('p1', [mark('one')])
    useStore.getState().setMarks('p1', [])
    useStore.getState().undo()
    expect(useStore.getState().pages[0].marks?.[0]).toMatchObject({ imageId: 'one' })
    expect(ids()).toContain('one')
  })

  it('drops the form answers of a file that nothing can bring back', () => {
    useStore.getState().setField('a', 'name', 'Ada')
    useStore.getState().setField('b', 'name', 'Bo')
    useStore.getState().remove(new Set(['p1']))
    for (let i = 0; i < 101; i++) useStore.getState().rotate(new Set(['p2']), 90)
    expect(Object.keys(useStore.getState().fieldValues)).toEqual(['b'])
  })
})

describe('adding marks to several pages at once', () => {
  it('is one undo step', () => {
    const s = useStore.getState
    const mark = (id: string) => ({ id, kind: 'redact' as const, x: 0.1, y: 0.1, w: 0.2, h: 0.05 })
    s().addMarks({ p1: [mark('m1')], p3: [mark('m2'), mark('m3')] })
    const count = () => s().pages.map((p) => p.marks?.length ?? 0)
    expect(count()).toEqual([1, 0, 2])
    s().undo()
    expect(count()).toEqual([0, 0, 0])
    s().redo()
    expect(count()).toEqual([1, 0, 2])
  })
})

describe('after the person presses Cancel', () => {
  // The job that was stopped fails with an error; telling the person "export failed" right after they cancelled would be wrong.
  it('the stopped job’s failure message is not shown, and messages work again once its bar closes', async () => {
    const { cancelWork, cancelRequested } = await import('../src/lib/cancel')
    const s = useStore.getState
    s().setBusy('Exporting')
    cancelWork()
    s().notify('Export failed: Stopped.', { tone: 'error' })
    expect(useStore.getState().toast).toBeNull()
    s().notify('Cancelled')
    expect(useStore.getState().toast?.text).toBe('Cancelled') // ordinary messages still show
    s().setBusy(null)
    expect(cancelRequested()).toBe(false)
    s().notify('Export failed: something else', { tone: 'error' })
    expect(useStore.getState().toast?.text).toBe('Export failed: something else')
  })

  it('a changed busy label mid-job (one step to the next) does not forget the press', async () => {
    const { cancelWork, cancelRequested } = await import('../src/lib/cancel')
    const s = useStore.getState
    s().setBusy('Saving page 1 of 9')
    cancelWork()
    s().setBusy('Saving page 2 of 9')
    expect(cancelRequested()).toBe(true)
    s().setBusy(null)
    expect(cancelRequested()).toBe(false)
  })

  it('starting a new job clears a press left over from a window that was not a job (no job bar, so nothing closed it)', async () => {
    const { cancelWork, cancelRequested } = await import('../src/lib/cancel')
    cancelWork()
    useStore.getState().setBusy('Exporting')
    expect(cancelRequested()).toBe(false)
    useStore.getState().setBusy(null)
  })
})
