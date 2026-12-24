// The buttons' actions, with the export engine replaced by a recorder.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const runJob = vi.fn()
vi.mock('../src/lib/engine', () => ({ runJob, getWorker: () => {} }))
vi.mock('../src/lib/ingest', () => ({ ingestFiles: vi.fn() }))

let actions: typeof import('../src/lib/actions')
let useStore: typeof import('../src/lib/store').useStore

beforeAll(async () => {
  ;(globalThis as Record<string, unknown>).navigator ??= { platform: 'Win32', userAgent: '' }
  actions = await import('../src/lib/actions')
  ;({ useStore } = await import('../src/lib/store'))
})
beforeEach(() => {
  runJob.mockReset()
  useStore.setState({ sources: {}, pages: [], selected: new Set(), past: [], future: [], toast: null, busy: null })
})

const addPages = () =>
  useStore.getState().addPages(
    [{ id: 'a', name: 'report', kind: 'pdf', bytes: new Uint8Array(1), pageCount: 2 }],
    [
      { id: 'p1', sourceId: 'a', index: 0, rotation: 0 },
      { id: 'p2', sourceId: 'a', index: 1, rotation: 0 },
    ],
  )

describe('empty inputs', () => {
  it('export and split do nothing when there are no pages', async () => {
    await actions.exportPdf()
    await actions.splitPages()
    expect(runJob).not.toHaveBeenCalled()
  })
  it('delete does nothing with an empty selection', () => {
    addPages()
    actions.deleteSelected()
    expect(useStore.getState().pages).toHaveLength(2)
    expect(useStore.getState().toast).toBeNull()
  })
})

describe('what gets exported', () => {
  it('exports only the selected pages when some are selected', async () => {
    addPages()
    useStore.getState().select('p2', 'toggle')
    runJob.mockRejectedValueOnce(new Error('stop here')) // we only care what was asked for
    await actions.exportPdf()
    expect(runJob.mock.calls[0][1].map((p: { id: string }) => p.id)).toEqual(['p2'])
    expect(runJob.mock.calls[0][2]).toBe('report-edited.pdf')
  })

  it('treats splitting a single page as a plain export', async () => {
    addPages()
    useStore.getState().select('p1', 'toggle')
    runJob.mockRejectedValueOnce(new Error('stop'))
    await actions.splitPages()
    expect(runJob.mock.calls[0][0]).toBe('merge')
  })

  it('refuses to start a second export while one is running', async () => {
    addPages()
    useStore.getState().setBusy('Exporting')
    await actions.exportPdf()
    expect(runJob).not.toHaveBeenCalled()
  })
})

describe('failures', () => {
  it('turns the PDF engine’s parser errors into plain language', async () => {
    addPages()
    runJob.mockRejectedValueOnce(new Error('Failed to parse PDF document (line:80 col:204 offset=929): invalid object ref'))
    await actions.exportPdf()
    expect(useStore.getState().toast?.text).toBe('Export failed: one of the files is damaged in a way Cornerfold can’t repair.')
    expect(useStore.getState().busy).toBeNull() // never stuck in a busy state
  })
})

describe('what an export is called once something in the file is redacted', () => {
  const NAME = 'Aadhaar 2345 6789 0124 asha'
  const box = { id: 'm', kind: 'redact' as const, x: 0, y: 0, w: 0.1, h: 0.1 }
  const open = () => {
    addPages()
    useStore.setState((s) => ({ sources: { a: { ...s.sources.a, name: NAME }, b: { ...s.sources.a, id: 'b', name: 'other' } } }))
  }
  const redactFirst = () => useStore.setState((s) => ({ pages: s.pages.map((p) => (p.id === 'p1' ? { ...p, marks: [box] } : p)) }))

  it('its own name while nothing is; no name at all if what cleans names never loaded; and then its name without the number', async () => {
    open()
    expect(actions.baseName([{ sourceId: 'a' }])).toBe(NAME)
    redactFirst()
    expect(actions.baseName([{ sourceId: 'a' }])).toBe('redacted')
    const { nameWithoutNumbers } = await import('../src/lib/personal')
    actions.setNameCleaner(nameWithoutNumbers)
    expect(actions.baseName([{ sourceId: 'a' }])).toBe('Aadhaar asha')
    // A box on one page counts for the whole file: exporting only its other pages must not give the number away either.
    expect(actions.baseName([useStore.getState().pages[1]])).toBe('Aadhaar asha')
    expect(actions.baseName([{ sourceId: 'b' }])).toBe('other')
    expect(actions.baseName([{ sourceId: 'a' }, { sourceId: 'b' }])).toBe('merged')
  })
})
