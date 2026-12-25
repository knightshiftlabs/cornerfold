import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { it } from 'vitest'
import { installBrowserImageApis } from './helpers/canvas'
import { Package } from '../src/lib/package'
import { regionHere } from '../src/lib/numberFormat'
installBrowserImageApis()
it('x', async () => {
  const out = process.env.OUT ?? '/tmp/m/ox/out'
  mkdirSync(out, { recursive: true })
  for (const f of readFileSync(process.env.LIST ?? '/tmp/m/ox/list.txt', 'utf8').trim().split('\n')) {
    const t = performance.now()
    try {
      const file = new Package(new Uint8Array(readFileSync(f)))
      const name = basename(f).replace(/\.\w+$/, '')
      const { layOutBook } = await import('../src/lib/sheetPage')
      const r = /\.pp|\.pot/i.test(f) ? await (await import('../src/lib/slidePage' as string)).layOutSlides(file, regionHere('en-US', process.env.ZONE ?? 'UTC')) : await layOutBook(file, regionHere('en-US', process.env.ZONE ?? 'UTC'), name, new Date(2026, 11, 25, 9, 5))
      writeFileSync(`${out}/${name}.pdf`, r.bytes)
      console.log(`ok ${basename(f)} ${Math.round(performance.now() - t)} ms ${r.bytes.length} ${JSON.stringify(r.notes)}`)
    } catch (e) { console.log(`FAIL ${basename(f)} ${Math.round(performance.now() - t)} ms ${(e as Error).stack?.split('\n').slice(0, 4).join(' ').slice(0, 400) || e}`) }
  }
}, 3_000_000)
