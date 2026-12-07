// Redaction, end to end: what a box covers must be gone from the exported file, not just hidden.
import { test, expect } from './fixtures'
import { inkAt, pageSizes, seenText } from './pdf'
import { expectClearLinesKept, expectNoTraceOfPageOne, redactTopOfPageOne } from './redacted'

test('the text under a redaction is gone from the exported file, the rest of the page stays searchable, and the other pages are untouched', async ({ app }) => {
  await redactTopOfPageOne(app)
  const out = (await app.exportPdf()).bytes
  expect(await pageSizes(out)).toEqual(['595x842', '595x842', '595x842', '595x842'])
  const text = await seenText(out)
  // Page 1 is now a picture. The lines under the box are in no layer of the file; the lines well clear of it are
  // written back over the picture as invisible words, so the page can still be searched.
  await expectNoTraceOfPageOne(out, [1], 'export')
  await expectClearLinesKept(out, 1, 'export')
  expect(text[0].items.map((i) => i.str).join(' ')).not.toContain('line 4:') // too close to the box to keep
  // The other pages keep their text, selectable as before.
  expect(text[2].items.map((i) => i.str).join(' ')).toContain('Page 3, line 1')
  // The box is black on the page, and the page is otherwise as it was.
  const [covered, uncovered] = await inkAt(out, [[0.3, 0.1], [0.3, 0.02]])
  expect(covered).toBe(true)
  expect(uncovered).toBe(false)
  // Line 17 sits about 49% down. Its words are still there, as a picture: ink somewhere along it.
  const along = await inkAt(out, Array.from({ length: 40 }, (_, i) => [0.11 + i * 0.01, 0.489] as [number, number]))
  expect(along.some(Boolean)).toBe(true)
})
