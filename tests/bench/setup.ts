// Makes the benchmark files once per run, into test-results/bench/files/ (not committed: the biggest is tens of MB).
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib'
import { scanPdf } from '../helpers/fixtures'

export const BENCH_FILES = join(process.cwd(), 'test-results', 'bench', 'files')

/** Pages of ordinary text: 40 lines each, like a report. */
async function textPdf(pages: number, label = 'Report') {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let n = 1; n <= pages; n++) {
    const page = doc.addPage([595, 842])
    for (let line = 1; line <= 40; line++) page.drawText(`${label}, page ${n}, line ${line}: an ordinary sentence of text, as a report would have.`, { x: 50, y: 800 - line * 18, size: 10, font })
  }
  return doc.save()
}

export default async function setup() {
  mkdirSync(BENCH_FILES, { recursive: true })
  rmSync(join(BENCH_FILES, '..', 'rows.jsonl'), { force: true }) // results of an earlier run
  const make = async (name: string, bytes: () => Promise<Uint8Array>) => {
    if (!existsSync(join(BENCH_FILES, name))) writeFileSync(join(BENCH_FILES, name), await bytes())
  }
  await make('text-5.pdf', () => textPdf(5))
  await make('text-100.pdf', () => textPdf(100))
  await make('text-500.pdf', () => textPdf(500))
  await make('scans-20.pdf', () => scanPdf(20)) // 20 full-page photos, as from a phone scanner
  await make('scans-60.pdf', () => scanPdf(60)) // the same, three times as many: a large scanned document
  for (let i = 1; i <= 10; i++) await make(`part-${String(i).padStart(2, '0')}.pdf`, () => textPdf(20, `Part ${i}`))
}
