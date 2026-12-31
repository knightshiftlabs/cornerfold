// Adding files, through the same code the app runs when you drop or pick them.
// pdf.js runs for real (its Node build); only the browser-only bits are stood in for.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { installBrowserImageApis } from './helpers/canvas'
import { contains } from '../src/lib/bytes'
import { fixture, formPdf, textPdf, unsupportedProtectionPdf } from './helpers/fixtures'
import { PASSWORD, lockedPdf } from './helpers/lockedSamples'
import { sampleDocx } from './helpers/word'
import { rowsOf, xlsx } from './helpers/office'
import { askPassword, askRestricted } from '../src/lib/passwords'
import { stem } from '../src/lib/ingest'

vi.mock('../src/lib/pdf', async () => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  class EngineError extends Error {}
  return {
    EngineError,
    openPdf: (_id: string, bytes: Uint8Array) => pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, verbosity: 0 }).promise,
    releaseSource: () => {},
  }
})
vi.mock('../src/lib/engine', async () => {
  const { unlockPdf } = await import('../src/lib/unlock') // the real unlocking and layout, without the worker around them
  const { layOut } = await import('../src/lib/wordLayout')
  const { officeToPdf } = await import('../src/lib/officeToPdf')
  const { unlockOffice } = await import('../src/lib/officeLock')
  return { getWorker: () => {}, runJob: vi.fn(), unlockInWorker: unlockPdf, layoutInWorker: layOut, officeInWorker: officeToPdf, unlockOfficeInWorker: unlockOffice }
})
// The person's answers, scripted per test. A file's questions go through questionsFor, which here passes
// each one to the same scripted askPassword and askRestricted.
vi.mock('../src/lib/passwords', () => {
  const askPassword = vi.fn()
  const askRestricted = vi.fn()
  return {
    askPassword,
    askRestricted,
    questionsFor: (name: string, task: (ask: unknown) => Promise<unknown>) =>
      task({ password: (wrong: boolean) => askPassword(name, wrong), restricted: () => askRestricted(name) }),
  }
})

let ingestFiles: typeof import('../src/lib/ingest').ingestFiles
let jpegOrientation: typeof import('../src/lib/ingest').jpegOrientation
let useStore: typeof import('../src/lib/store').useStore
const file = (bytes: Uint8Array, name: string, type = 'application/pdf') => new File([bytes], name, { type })
const toast = () => useStore.getState().toast?.text ?? ''
const pageCount = () => useStore.getState().pages.length

beforeAll(async () => {
  installBrowserImageApis()
  ;(globalThis as Record<string, unknown>).matchMedia = () => ({ matches: false })
  ;({ ingestFiles, jpegOrientation } = await import('../src/lib/ingest'))
  ;({ useStore } = await import('../src/lib/store'))
})
beforeEach(() => useStore.setState({ sources: {}, pages: [], past: [], future: [], toast: null, busy: null }))

describe('files that should be added', () => {
  it('adds every page of a valid PDF, with no warning', async () => {
    await ingestFiles([file(await textPdf(3), 'notes.pdf')])
    expect(pageCount()).toBe(3)
    expect(useStore.getState().sources[useStore.getState().pages[0].sourceId].name).toBe('notes')
    expect(toast()).toBe('')
  })

  it('adds the pages of Excel and PowerPoint files, and says what was left out of them', async () => {
    await ingestFiles([file(fixture('office/deck.pptx'), 'deck.pptx', ''), file(fixture('office/invoice.xlsx'), 'Invoice 42.xlsx', '')])
    expect(pageCount()).toBe(10)
    expect(Object.values(useStore.getState().sources).map((x) => x.name)).toEqual(['deck', 'Invoice 42'])
    expect(toast()).toBe('')
    await ingestFiles([file(fixture('office/sales.xlsx'), 'sales.xlsx', '')])
    expect(toast()).toBe('sales.xlsx: 1 hidden sheet was left out.')
  })

  it('recognises a PDF by its name even when the browser gives no type', async () => {
    await ingestFiles([file(await textPdf(1), 'scan.PDF', '')])
    expect(pageCount()).toBe(1)
  })

  it('adds PNG and JPEG images as one page each, at their real size', async () => {
    const png = new Uint8Array(readFileSync(new URL('./fixtures/not-a-pdf.pdf', import.meta.url))) // a real PNG inside
    await ingestFiles([file(png, 'shot.png', 'image/png'), file(fixture('upright.jpg'), 'photo.jpg', 'image/jpeg')])
    const sources = Object.values(useStore.getState().sources)
    expect(pageCount()).toBe(2)
    expect(sources.map((s) => [s.kind, s.mime, s.width, s.height])).toEqual([
      ['image', 'image/png', 400, 300],
      ['image', 'image/jpeg', 300, 200],
    ])
  })

  it('recognises a picture by its ending when the browser gives no type, as Safari’s engine does for .webp', async () => {
    const png = new Uint8Array(readFileSync(new URL('./fixtures/not-a-pdf.pdf', import.meta.url)))
    await ingestFiles([file(png, 'shot.PNG', ''), file(fixture('upright.jpg'), 'photo.jpeg', 'application/octet-stream')])
    expect(pageCount()).toBe(2)
    expect(Object.values(useStore.getState().sources).map((s) => [s.mime, s.width, s.height])).toEqual([
      ['image/png', 400, 300],
      ['image/jpeg', 300, 200],
    ])
  })

  it('keeps going when one file of several is bad, and says which', async () => {
    await ingestFiles([file(await textPdf(2), 'good.pdf'), file(fixture('corrupted.pdf'), 'broken.pdf')])
    expect(pageCount()).toBe(2)
    expect(toast()).toMatch(/broken\.pdf.*damaged/)
  })

  it('adds a fillable form without complaint', async () => {
    await ingestFiles([file(await formPdf(), 'form.pdf')])
    expect(pageCount()).toBe(1)
    expect(toast()).toBe('')
  })
})

describe('files that need a warning', () => {
  it('adds a signed PDF but warns that changes will break the signature', async () => {
    await ingestFiles([file(fixture('signed.pdf'), 'contract.pdf')])
    expect(pageCount()).toBe(1)
    expect(toast()).toMatch(/contract\.pdf is digitally signed/)
  })
})

describe('files that must be refused, each with its own explanation', () => {
  it.each([
    ['corrupted.pdf', 'broken.pdf', /damaged beyond what Cornerfold can repair, or it isn’t really a PDF/],
    ['not-a-pdf.pdf', 'fake.pdf', /damaged beyond what Cornerfold can repair, or it isn’t really a PDF/],
  ])('%s', async (fixtureName, name, message) => {
    await ingestFiles([file(fixture(fixtureName), name)])
    expect(pageCount()).toBe(0)
    expect(toast()).toMatch(new RegExp(name.replace('.', '\\.')))
    expect(toast()).toMatch(message)
  })

  it('an empty file', async () => {
    await ingestFiles([file(new Uint8Array(), 'empty.pdf')])
    expect(pageCount()).toBe(0)
    expect(toast()).toBe('empty.pdf is empty.')
  })

  it('a broken iPhone photo, with a way round it', async () => {
    await ingestFiles([file(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), 'IMG_0001.HEIC', 'image/heic')])
    expect(pageCount()).toBe(0)
    expect(toast()).toMatch(/IMG_0001.HEIC couldn’t be opened as a HEIC photo.*Share it as a JPEG/)
  })

  it('a picture whose ending says image but whose bytes are not one gets the same notice as any undecodable picture', async () => {
    await ingestFiles([file(new Uint8Array([1, 2, 3, 4]), 'fake.webp', '')])
    expect(toast()).toMatch(/image format this browser can’t open/)
  })

  it('an image format the browser can’t decode', async () => {
    await ingestFiles([file(new Uint8Array([1, 2, 3, 4]), 'weird.webp', 'image/webp')])
    expect(toast()).toMatch(/image format this browser can’t open/)
  })

  it('files that aren’t PDFs or images at all', async () => {
    await ingestFiles([file(new TextEncoder().encode('hello'), 'notes.txt', 'text/plain')])
    expect(pageCount()).toBe(0)
    expect(toast()).toBe('notes.txt isn’t a PDF, an image, a Word, Excel or PowerPoint file or a saved web page.')
    await ingestFiles([file(await textPdf(1), 'ok.pdf'), file(new Uint8Array(3), 'a.pages', 'application/octet-stream')])
    expect(pageCount()).toBe(1)
    expect(toast()).toBe('a.pages isn’t a PDF, an image, a Word, Excel or PowerPoint file or a saved web page.')
  })

  it('names the files it couldn’t use, so a person who dropped a folder knows which (regression)', async () => {
    const junk = (name: string) => file(new Uint8Array(3), name, 'application/octet-stream')
    await ingestFiles([junk('a.pages'), junk('b.odt')])
    expect(toast()).toBe('a.pages and b.odt aren’t PDFs, images, Word, Excel or PowerPoint files or saved web pages.')
    await ingestFiles([junk('a.pages'), junk('b.odt'), junk('c.zip'), junk('d.mp4')])
    expect(toast()).toBe('a.pages and 3 more files aren’t PDFs, images, Word, Excel or PowerPoint files or saved web pages.')
  })

  it('turns a Word file into pages, with nothing to report when everything came across', async () => {
    const before = pageCount()
    await ingestFiles([file(await sampleDocx(), 'report.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')])
    expect(pageCount()).toBe(before + 2)
    expect(toast()).toBe('')
  })

  it('explains a damaged Word file and the older .doc format', async () => {
    await ingestFiles([file(new Uint8Array(3), 'broken.docx', 'application/octet-stream')])
    expect(toast()).toBe('Couldn’t read broken.docx as a Word document. It may be damaged, or saved by a program that writes .docx differently.')
    await ingestFiles([file(new Uint8Array(3), 'old.doc', 'application/msword')])
    expect(toast()).toBe('old.doc is in Word’s older .doc format, which Cornerfold can’t read. Open it in Word and save it as .docx, then add it again.')
  })

  it('explains why an Excel or PowerPoint file can’t be opened: older, locked, damaged, or with nothing in it', async () => {
    const container = (inside = '') => { const b = new Uint8Array(700); b.set([0xd0, 0xcf, 0x11, 0xe0]); b.set([...inside].flatMap((c) => [c.charCodeAt(0), 0]), 200); return b } // prettier-ignore
    for (const [bytes, name, said] of [
      [container(), 'accounts.xls', 'accounts.xls is in Excel’s older .xls format, which Cornerfold can’t read. Open it in Excel and save it as .xlsx, then add it again.'],
      [container(), 'talk.ppt', 'talk.ppt is in PowerPoint’s older .ppt format'],
      [container('EncryptedPackage'), 'pay.xlsx', 'pay.xlsx is protected in a way Cornerfold can’t open'],
      [container('EncryptedPackage'), 'pay.docx', 'pay.docx is protected in a way Cornerfold can’t open'],
      [new Uint8Array([1, 2, 3]), 'bad.pptx', 'Couldn’t read bad.pptx as a PowerPoint presentation'],
      [xlsx(['<sheetData/>']), 'empty.xlsx', 'empty.xlsx has nothing in it to print'],
      [xlsx([rowsOf([[1]])]), 'wrong.pptx', 'Couldn’t read wrong.pptx as a PowerPoint presentation'],
    ] as const) {
      await ingestFiles([file(bytes, name)])
      expect(toast(), name).toContain(said)
      expect(pageCount()).toBe(0)
    }
  })
})

describe('empty inputs', () => {
  it('does nothing when given no files', async () => {
    await ingestFiles([])
    expect(pageCount()).toBe(0)
    expect(toast()).toBe('')
    expect(useStore.getState().busy).toBeNull()
  })
})

describe('phone photo orientation', () => {
  it('reads the rotation a phone stores in a JPEG, and treats everything else as upright', () => {
    const buf = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
    expect(jpegOrientation(buf(fixture('sideways-exif.jpg')))).toBe(6)
    expect(jpegOrientation(buf(fixture('upright.jpg')))).toBe(1)
    expect(jpegOrientation(new ArrayBuffer(0))).toBe(1) // empty
    expect(jpegOrientation(buf(new Uint8Array([0xff, 0xd8, 0xff])))).toBe(1) // truncated header
    expect(jpegOrientation(buf(fixture('signed.pdf')))).toBe(1) // not a JPEG at all
  })
})

describe('protected PDFs are opened with the person’s password', () => {
  const ask = vi.mocked(askPassword)
  const confirm = vi.mocked(askRestricted)
  beforeEach(() => {
    ask.mockReset()
    confirm.mockReset()
  })
  const sourceBytes = () => Object.values(useStore.getState().sources)[0].bytes

  it.each(['aes256', 'aes128', 'rc4_128', 'rc4_40', 'objstm'] as const)('asks for the password and adds an unprotected copy (%s)', async (kind) => {
    ask.mockResolvedValueOnce(PASSWORD)
    await ingestFiles([file(lockedPdf(kind), 'statement.pdf')])
    expect(ask).toHaveBeenCalledWith('statement.pdf', false)
    expect(pageCount()).toBe(2)
    expect(contains(sourceBytes(), '/Encrypt')).toBe(false)
    expect(toast()).toBe('')
  })

  it('asks again after a wrong password, and says it was wrong', async () => {
    ask.mockResolvedValueOnce('nope').mockResolvedValueOnce(PASSWORD)
    await ingestFiles([file(lockedPdf('aes256'), 'statement.pdf')])
    expect(ask).toHaveBeenNthCalledWith(1, 'statement.pdf', false)
    expect(ask).toHaveBeenNthCalledWith(2, 'statement.pdf', true)
    expect(pageCount()).toBe(2)
  })

  it('opens a locked Word or Excel file the same way', async () => {
    const office = (name: string) => file(new Uint8Array(readFileSync(`tests/fixtures/office/${name}`)), name, '')
    ask.mockResolvedValueOnce('nope').mockResolvedValueOnce('पास word1').mockResolvedValueOnce(PASSWORD).mockResolvedValueOnce(null)
    await ingestFiles([office('locked-2010.xlsx')])
    await ingestFiles([office('locked-2007.docx')])
    expect(ask.mock.calls).toEqual([['locked-2010.xlsx', false], ['locked-2010.xlsx', true], ['locked-2007.docx', false]])
    expect(pageCount()).toBe(2)
    await ingestFiles([office('locked-2007.docx')])
    expect(toast()).toBe('locked-2007.docx was skipped because it’s still locked.')
  })

  it('keeps asking, however many wrong tries it takes', async () => {
    ask.mockResolvedValueOnce('a').mockResolvedValueOnce('b').mockResolvedValueOnce('c').mockResolvedValueOnce(PASSWORD)
    await ingestFiles([file(lockedPdf('aes128'), 'statement.pdf')])
    expect(ask).toHaveBeenCalledTimes(4)
    expect(pageCount()).toBe(2)
  })

  it('skips the file when the person declines, with a plain notice and no error', async () => {
    ask.mockResolvedValueOnce(null)
    await ingestFiles([file(lockedPdf('aes256'), 'statement.pdf')])
    expect(pageCount()).toBe(0)
    expect(toast()).toBe('statement.pdf was skipped because it’s still locked.')
    expect(useStore.getState().toast?.tone).toBe('ok')
  })

  it('a file that opens freely but restricts editing: asks first, then adds an editable copy', async () => {
    confirm.mockResolvedValueOnce(true)
    await ingestFiles([file(lockedPdf('restricted'), 'statement.pdf')])
    expect(confirm).toHaveBeenCalledWith('statement.pdf')
    expect(ask).not.toHaveBeenCalled() // there is no password to ask for
    expect(pageCount()).toBe(2)
    expect(contains(sourceBytes(), '/Encrypt')).toBe(false)
  })

  it('a restricted file is skipped when the person says no', async () => {
    confirm.mockResolvedValueOnce(false)
    await ingestFiles([file(lockedPdf('restricted'), 'statement.pdf')])
    expect(pageCount()).toBe(0)
    expect(toast()).toMatch(/statement\.pdf was skipped because it’s still locked/)
  })

  it('a file that is encrypted but restricts nothing opens without asking anything', async () => {
    await ingestFiles([file(lockedPdf('unrestricted'), 'plain-looking.pdf')])
    expect(confirm).not.toHaveBeenCalled()
    expect(ask).not.toHaveBeenCalled()
    expect(pageCount()).toBe(2)
  })

  it('explains a protection nobody can open, instead of asking for a password that would never work', async () => {
    await ingestFiles([file(await unsupportedProtectionPdf(), 'certificate.pdf')])
    expect(ask).not.toHaveBeenCalled()
    expect(pageCount()).toBe(0)
    expect(toast()).toMatch(/certificate\.pdf uses a kind of protection Cornerfold can’t open/)
  })

  it('adds the ordinary files in the same drop, whatever happens to the locked one', async () => {
    ask.mockResolvedValueOnce(null)
    await ingestFiles([file(lockedPdf('aes256'), 'locked.pdf'), file(await textPdf(3), 'notes.pdf')])
    expect(pageCount()).toBe(3)
  })

  it('never keeps the password: it is in no file, source or notice', async () => {
    ask.mockResolvedValueOnce(PASSWORD)
    await ingestFiles([file(lockedPdf('aes256'), 'statement.pdf')])
    const kept = JSON.stringify(Object.values(useStore.getState().sources).map((s) => ({ ...s, bytes: undefined }))) + toast()
    expect(kept).not.toContain(PASSWORD)
    expect(contains(sourceBytes(), PASSWORD)).toBe(false)
  })
})

describe('the name a file keeps for its exports', () => {
  it('drops the extension and leaves an everyday name, in any script, alone', () => {
    expect(stem('Quarterly report.pdf')).toBe('Quarterly report')
    expect(stem('वार्षिक-रिपोर्ट.pdf')).toBe('वार्षिक-रिपोर्ट')
    expect(stem('scan 2026_final.PDF')).toBe('scan 2026_final')
  })

  it('takes out anything that could escape a folder or break an archive or a save dialog', () => {
    // A path can't end up inside one of our file names, or inside a zip entry.
    expect(stem('../../../etc/passwd.pdf')).toBe('etc passwd')
    expect(stem('..\\..\\secret.pdf')).toBe('secret')
    expect(stem('a/b/c.pdf')).toBe('a b c')
    expect(stem('....pdf')).toBe('file') // nothing but dots
    expect(stem('.hidden.pdf')).toBe('hidden') // no leading dot to hide the file
    expect(stem('name <>:"|?*.pdf')).toBe('name') // control and forbidden characters
    expect(stem('report   with    spaces.pdf')).toBe('report with spaces')
  })

  it('never comes back empty, and never runs long', () => {
    expect(stem('.pdf')).toBe('file')
    expect(stem('   .pdf')).toBe('file')
    expect(stem(`${'x'.repeat(500)}.pdf`).length).toBeLessThanOrEqual(100)
  })
})
