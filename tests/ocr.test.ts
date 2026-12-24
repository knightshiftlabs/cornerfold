// The text-recognition run, with Tesseract and the page drawing stood in for (the real ones run in the browser
// tests): which pages are read, in which languages, what automatic detection does when it can and can't tell,
// which pages are swapped for the copy with text, and what the person is told.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** What the stand-in reader sees on each page: the script detection reports, and the words each language reads. */
interface FakePage {
  script?: string | null
  /** By language code: the words read and how sure the reader is of them. */
  reads: Record<string, { text: string; confidence: number }[]>
}
const fake = vi.hoisted(() => ({
  pages: [] as FakePage[],
  hasText: [] as boolean[],
  calls: [] as { langs: string; page: number; small: boolean }[],
  detected: [] as number[],
  terminated: 0,
  workers: 0,
  /** Readers started and not yet stopped, across tests (the first reader is kept between runs). */
  live: 0,
  /** Pages being read at this moment, and the most there were at once. */
  reading: 0,
  mostAtOnce: 0,
  layers: null as unknown[][] | null,
  released: [] as string[],
  onRecognize: null as null | ((page: number) => void),
  onDetect: null as null | ((page: number) => void),
  /** Calls that reached a reader after it was shut down, which the real one fails on where nothing can catch it. */
  late: 0,
}))

vi.mock('tesseract.js', () => ({
  OEM: { TESSERACT_ONLY: 0, LSTM_ONLY: 1 },
  createWorker: async (langs: string) => {
    let current = langs
    fake.workers++
    fake.live++
    let stopped = false
    const never = () => {
      fake.late++
      return new Promise<never>(() => {})
    }
    /** Like the real one, a reader shut down in the middle of a page never answers. */
    const answer = async () => {
      await new Promise((r) => setTimeout(r, 5))
      if (stopped) await new Promise(() => {})
    }
    return {
      setParameters: async () => (stopped ? never() : {}),
      reinitialize: async (l: string) => (stopped ? never() : void (current = l)),
      terminate: async () => {
        stopped = true
        fake.terminated++
        fake.live--
      },
      detect: async ([page]: Uint8Array) => {
        if (stopped) return never()
        fake.detected.push(page)
        fake.onDetect?.(page)
        await answer()
        const script = fake.pages[page].script
        if (script === undefined) throw new Error('Too few characters')
        return { data: { script, script_confidence: script ? 1.4 : 0 } }
      },
      recognize: async ([page, small]: Uint8Array) => {
        if (stopped) return never()
        const pic = { page, small: !!small }
        fake.calls.push({ langs: current, page: pic.page, small: pic.small })
        fake.onRecognize?.(pic.page)
        fake.mostAtOnce = Math.max(fake.mostAtOnce, ++fake.reading)
        await answer().finally(() => fake.reading--)
        const words = current.split('+').flatMap((c) => fake.pages[pic.page].reads[c] ?? [])
        return {
          data: {
            blocks: [{ paragraphs: [{ lines: [{ words: words.map((w, i) => ({ ...w, bbox: { x0: 10 + i * 100, y0: 10, x1: 90 + i * 100, y1: 40 } })) }] }] }],
          },
        }
      },
    }
  },
}))
vi.mock('../src/lib/pdf', () => ({
  openPdf: async () => ({ numPages: fake.pages.length, getPage: async () => ({ getViewport: () => ({ width: 600, height: 800 }) }) }),
  pageText: async (s: { id: string }) => (fake.hasText[Number(s.id.slice(1))] ? 'Some text' : ''), // one file per page: s0, s1, ...
  releaseSource: (id: string) => void fake.released.push(id),
  renderForOcr: async (_id: string, index: number, px: number) => ({ picture: { arrayBuffer: async () => new Uint8Array([index, px < 2000 ? 1 : 0]).buffer }, toPdf: (x: number, y: number) => [x, 800 - y] }),
}))
vi.mock('../src/lib/engine', () => ({
  runJob: async () => ({ files: [{ bytes: new Uint8Array([1, 2, 3]) }] }),
  textLayerInWorker: async (_b: Uint8Array, layers: unknown[][]) => {
    fake.layers = layers
    return new Uint8Array([4, 5, 6])
  },
}))

const { recognizePages, describeOcr, readerCount } = await import('../src/lib/ocr')
const { useStore } = await import('../src/lib/store')
const { cancelWork, clearCancel, CancelledError } = await import('../src/lib/cancel')

const words = (...texts: string[]) => texts.map((text) => ({ text, confidence: 92 }))
const noise = (...texts: string[]) => texts.map((text) => ({ text, confidence: 25 }))

/** One page per fake page, each from its own picture file, all selected by nothing (so all are used). */
function load(pages: FakePage[], hasText: boolean[] = pages.map(() => false)) {
  fake.pages = pages
  fake.hasText = hasText
  const sources = Object.fromEntries(pages.map((_, i) => [`s${i}`, { id: `s${i}`, name: `scan-${i}`, kind: 'pdf' as const, bytes: new Uint8Array(1), pageCount: 1 }]))
  useStore.setState({ sources, pages: pages.map((_, i) => ({ id: `p${i}`, sourceId: `s${i}`, index: 0, rotation: i * 90 })), selected: new Set() })
}

beforeEach(() => {
  fake.calls = []
  fake.detected = []
  fake.terminated = 0
  fake.layers = null
  fake.released = []
  fake.onRecognize = null
  fake.onDetect = null
  fake.late = 0
  fake.workers = 0
  fake.mostAtOnce = 0
  fake.reading = 0
  cores(1) // one page at a time, unless a test says otherwise
  clearCancel()
})

afterEach(async () => {
  await new Promise((r) => setTimeout(r, 10))
  expect(fake.late, 'calls to a reader that was already shut down').toBe(0)
})

const cores = (n: number) => Object.defineProperty(navigator, 'hardwareConcurrency', { value: n, configurable: true })

describe('reading text in scans', () => {
  it('reads only pages without text, in the chosen languages, and points those pages at the copy with text', async () => {
    // The stand-in reader is told pages by their place in the copy made for reading, so the page to read comes first.
    load([{ reads: { hin: words('भारत', 'सरकार'), eng: noise('x') } }, { reads: {} }], [false, true])
    const steps: string[] = []
    const result = await recognizePages({ auto: false, languages: ['hin'] }, (s) => steps.push(s))
    expect(result).toMatchObject({ read: 1, hadText: 1, empty: 0, detected: [] })
    expect(fake.calls).toEqual([{ langs: 'hin', page: 0, small: false }])
    expect(steps).toContain('Reading the page')
    const pages = useStore.getState().pages
    expect(pages[1]).toMatchObject({ sourceId: 's1', rotation: 90 }) // already had text: untouched
    expect(pages[0]).toMatchObject({ index: 0, rotation: 0 })
    expect(pages[0].sourceId).not.toBe('s0')
    expect(useStore.getState().sources[pages[0].sourceId]).toMatchObject({ name: 'scan-0', kind: 'pdf', pageCount: 2 })
    expect(describeOcr(result)).toBe(
      'Read the text on 1 page. You can now select, search and copy it, and Find and redact works on it. 1 page already had text and was left as it was.',
    )
  })

  it('reads several languages together when more than one is chosen', async () => {
    load([{ reads: { eng: words('Total'), hin: words('कुल') } }])
    await recognizePages({ auto: false, languages: ['eng', 'hin'] }, () => {})
    expect(fake.calls.map((c) => c.langs)).toEqual(['eng+hin'])
    expect((fake.layers?.[0] as { text: string }[]).map((w) => w.text)).toEqual(['Total', 'कुल'])
  })

  it('leaves a page where nothing could be read exactly as it was, and drops words it is unsure of', async () => {
    load([{ reads: { eng: noise('~', '.:') } }])
    const result = await recognizePages({ auto: false, languages: ['eng'] }, () => {})
    expect(result).toMatchObject({ read: 0, empty: 1 })
    expect(useStore.getState().pages[0].sourceId).toBe('s0')
    expect(fake.released.length).toBe(2) // the copy with no text, and the one it was made from
    expect(describeOcr(result)).toBe('No words could be made out on 1 page.')
  })

  it('does nothing when every page already has text', async () => {
    load([{ reads: {} }, { reads: {} }], [true, true])
    const result = await recognizePages({ auto: false, languages: ['eng'] }, () => {})
    expect(fake.calls).toEqual([])
    expect(describeOcr(result)).toBe('These 2 pages already have text you can select, so there was nothing to read.')
    load([{ reads: {} }], [true])
    expect(describeOcr(await recognizePages({ auto: false, languages: ['eng'] }, () => {}))).toBe('This page already has text you can select, so there was nothing to read.')
  })
})

describe('automatic detection', () => {
  it('reads each page in the language for its script, and tries the ticked languages where it cannot tell', async () => {
    load([
      { script: 'Han', reads: { chi_sim: words('王小明') } },
      // Detection can't tell (Devanagari on a short page): Hindi reads it surely, English as nonsense.
      { script: 'Common', reads: { hin: words('भारत', 'सरकार', 'खाता'), eng: noise('ATA', 'Al', 'wi') } },
      // Detection fails outright, and nothing reads it well: English, as a last resort.
      { script: undefined, reads: { hin: noise('क', 'ख'), eng: words('Invoice', '48213') } },
      { script: 'Thai', reads: { eng: words('?') } },
    ])
    const steps: string[] = []
    const result = await recognizePages({ auto: true, languages: ['hin'] }, (s) => steps.push(s))
    expect(fake.detected).toEqual([0, 1, 2, 3])
    // Full-size reads: one per page, in the language it was found to be.
    expect(fake.calls.filter((c) => !c.small).map((c) => [c.page, c.langs])).toEqual([
      [0, 'chi_sim'],
      [1, 'hin'],
      [2, 'eng'],
      [3, 'eng'],
    ])
    // Trials on the small copy, only where detection couldn't tell.
    expect(fake.calls.filter((c) => c.small).map((c) => [c.page, c.langs])).toEqual([
      [1, 'hin'],
      [1, 'eng'],
      [2, 'hin'],
      [2, 'eng'],
    ])
    expect(steps).toContain('Working out the language of page 2')
    expect(steps).toContain('Reading page 1 of 4 (Chinese (simplified))')
    expect(result.detected).toEqual(['Chinese (simplified)', 'Hindi', 'English'])
    expect(result.unknownScripts).toEqual(['Thai'])
    expect(describeOcr(result)).toBe(
      'Read the text on 4 pages (found Chinese (simplified), Hindi and English). You can now select, search and copy it, and Find and redact works on it. Some text is in Thai script, which Cornerfold can’t read yet, so it was read as English.',
    )
  })

  it('reads in English when no trial reads well', async () => {
    load([{ script: null, reads: { fra: noise('a', 'b'), eng: noise('c', 'd') } }])
    const result = await recognizePages({ auto: true, languages: ['fra'] }, () => {})
    expect(fake.calls.filter((c) => !c.small).map((c) => c.langs)).toEqual(['eng'])
    expect(result.detected).toEqual([])
  })
})

describe('stopping', () => {
  it('stops between pages when the person cancels, and shuts the reader down', async () => {
    load([{ reads: { eng: words('one') } }, { reads: { eng: words('two') } }, { reads: { eng: words('three') } }])
    fake.onRecognize = (page) => page === 0 && cancelWork()
    await expect(recognizePages({ auto: false, languages: ['eng'] }, () => {})).rejects.toBeInstanceOf(CancelledError)
    expect(fake.calls.map((c) => c.page)).toEqual([0])
    await expect.poll(() => fake.terminated).toBeGreaterThan(0)
    expect(useStore.getState().pages.map((p) => p.sourceId)).toEqual(['s0', 's1', 's2'])
  })
})

describe('stopping in the middle of a page', () => {
  it('ends at once though the reader never answers, changes nothing, cleans up, and the next run works (regression: the app stayed busy for good)', async () => {
    load([{ reads: { eng: words('one') } }, { reads: { eng: words('two') } }])
    fake.released = []
    fake.onRecognize = () => cancelWork()
    await expect(recognizePages({ auto: false, languages: ['eng'] }, () => {})).rejects.toBeInstanceOf(CancelledError)
    expect(fake.released).toHaveLength(1) // the temporary copy
    clearCancel() // as the bar does when it closes
    await new Promise((r) => setTimeout(r, 30))
    expect(fake.calls).toHaveLength(1) // the abandoned run doesn't go on to the next page
    expect(useStore.getState().pages.map((p) => p.sourceId)).toEqual(['s0', 's1'])
    fake.onRecognize = null
    expect(await recognizePages({ auto: false, languages: ['eng'] }, () => {})).toMatchObject({ read: 2 })
    // Leaves no reader waiting for the tests after this one, which count them.
    fake.onRecognize = () => cancelWork()
    load([{ reads: { eng: words('one') } }])
    await expect(recognizePages({ auto: false, languages: ['eng'] }, () => {})).rejects.toBeInstanceOf(CancelledError)
    await expect.poll(() => fake.live).toBe(0)
  })
})

describe('stopping automatic detection', () => {
  it('ends though the detector never answers, and the next automatic run is not left waiting behind it', async () => {
    const scans = [{ script: 'Latin', reads: { eng: words('one') } }, { script: 'Latin', reads: { eng: words('two') } }]
    load(scans)
    fake.onDetect = () => cancelWork()
    await expect(recognizePages({ auto: true, languages: ['eng'] }, () => {})).rejects.toBeInstanceOf(CancelledError)
    clearCancel()
    fake.onDetect = null
    load(scans)
    expect(await recognizePages({ auto: true, languages: ['eng'] }, () => {})).toMatchObject({ read: 2 })
    fake.onRecognize = () => cancelWork()
    load(scans)
    await expect(recognizePages({ auto: true, languages: ['eng'] }, () => {})).rejects.toBeInstanceOf(CancelledError)
    await expect.poll(() => fake.live).toBe(0)
  })

  it('can be stopped at any moment at all without a call reaching a reader that is gone', async () => {
    cores(4)
    for (let ms = 0; ms < 30; ms += 1) {
      load(Array.from({ length: 5 }, () => ({ script: 'Latin', reads: { eng: words('x') } })))
      setTimeout(cancelWork, ms)
      await recognizePages({ auto: ms % 2 === 0, languages: ['eng'] }, () => {}).catch((e) => expect(e).toBeInstanceOf(CancelledError))
      await new Promise((r) => setTimeout(r, 32 - ms))
      clearCancel()
      expect(fake.late, `stopped after ${ms} ms`).toBe(0)
    }
    fake.onRecognize = () => cancelWork()
    load([{ reads: { eng: words('one') } }])
    await expect(recognizePages({ auto: false, languages: ['eng'] }, () => {})).rejects.toBeInstanceOf(CancelledError)
    await expect.poll(() => fake.live).toBe(0)
  })
})

describe('several pages at once', () => {
  it('reads pages in parallel on a machine with cores to spare, keeps them in page order, and stops the extra readers', async () => {
    cores(4)
    load(['one', 'two', 'three', 'four', 'five'].map((w) => ({ reads: { eng: words(w) } })))
    const steps: string[] = []
    const result = await recognizePages({ auto: false, languages: ['eng'] }, (s) => steps.push(s))
    expect(fake.mostAtOnce).toBeGreaterThan(1)
    expect(fake.workers).toBe(4)
    expect(result).toMatchObject({ read: 5, empty: 0 })
    expect((fake.layers as { text: string }[][]).map((l) => l[0].text)).toEqual(['one', 'two', 'three', 'four', 'five'])
    expect(steps).toContain('Reading pages: 5 of 5 done')
    await expect.poll(() => fake.live).toBe(1) // the first reader is kept for next time
  })

  it('reads two pages one at a time: starting a second reader would cost more than it saves', async () => {
    cores(4)
    load([{ reads: { eng: words('one') } }, { reads: { eng: words('two') } }])
    await recognizePages({ auto: false, languages: ['eng'] }, () => {})
    expect(fake.mostAtOnce).toBe(1)
  })

  it('stops every reader when the person cancels', async () => {
    cores(4)
    load(Array.from({ length: 8 }, () => ({ reads: { eng: words('x') } })))
    fake.onRecognize = (page) => page === 0 && cancelWork()
    await expect(recognizePages({ auto: false, languages: ['eng'] }, () => {})).rejects.toBeInstanceOf(CancelledError)
    expect(fake.calls.length).toBeLessThan(8)
    await expect.poll(() => fake.live).toBe(0) // every reader stopped, including the one normally kept
    expect(useStore.getState().pages.map((p) => p.sourceId)).toEqual(Array.from({ length: 8 }, (_, i) => `s${i}`))
  })

  it('uses as many readers as the device has cores and memory for, at most four', () => {
    expect(readerCount(8, 8)).toBe(4)
    expect(readerCount(2, 8)).toBe(2)
    expect(readerCount(8, 4)).toBe(2)
    expect(readerCount(8, 2)).toBe(1)
    expect(readerCount(1, 16)).toBe(1)
    expect(readerCount(0, 8)).toBe(1)
  })
})
