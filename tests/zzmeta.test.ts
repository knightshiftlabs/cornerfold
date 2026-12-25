import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { it } from 'vitest'
import { PDFDocument } from '@cantoo/pdf-lib'
import { installBrowserImageApis } from './helpers/canvas'
import { Pen, Pictures } from '../src/lib/paint'
import { Type } from '../src/lib/textSet'
installBrowserImageApis()
it('x', async () => {
  const dir = process.env.DIR ?? '/tmp/m/ox/meta'
  for (const f of readdirSync(dir).filter((f) => /\.(e|w)m[fz]$/i.test(f)).sort()) {
    const t = performance.now()
    const doc = await PDFDocument.create()
    const type = new Type(doc)
    try {
      const i = await new Pictures(doc, type).get('a', new Uint8Array(readFileSync(`${dir}/${f}`)))
      if (!i) { console.log('none', f); continue }
      const k = 300 / Math.max(i.width, i.height)
      const pen = new Pen(doc, doc.addPage([i.width * k, i.height * k]), type)
      pen.picture({ image: i }, { x: 0, y: 0, w: i.width * k, h: i.height * k })
      pen.finish()
      writeFileSync(`${dir}/${f}.pdf`, await doc.save())
      console.log('ok', f, Math.round(performance.now() - t), i.width.toFixed(0), i.height.toFixed(0))
    } catch (e) { console.log('FAIL', f, (e as Error).stack?.slice(0, 300)) }
  }
}, 600000)
