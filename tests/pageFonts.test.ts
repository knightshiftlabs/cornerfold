// Fonts are waited for: pdf.js can list a page's drawing steps before the browser has taken its fonts in.
import { expect, it } from 'vitest'
import { fontsOf } from '../src/lib/pageFonts'

const OPS = { setFont: 1, setGState: 2 }
const steps = { fnArray: [1, 2, 9], argsArray: [['f1', 12], [[['Font', ['f2', 9]], ['ca', 1]]], null] }
function store(ready: Record<string, object>) {
  const waiting: Record<string, [(f: unknown) => void, () => void]> = {}
  return {
    page: { commonObjs: { has: (id: string) => id in ready, get: (id: string, done?: (f: unknown) => void, failed?: () => void) => (done ? void (waiting[id] = [done, failed!]) : ready[id]) } } as never,
    arrive: (id: string, font: object) => ((ready[id] = font), waiting[id][0](font)),
    fail: (id: string) => waiting[id][1](),
  }
}

it('waits for every font the page asks for, also one set by a graphics state', async () => {
  const s = store({ f1: { name: 'One' } })
  setTimeout(() => s.arrive('f2', { name: 'Two' }), 20)
  const font = await fontsOf(s.page, steps, OPS)
  expect([font('f1'), font('f2'), font('f3')]).toEqual([{ name: 'One' }, { name: 'Two' }, null])
})
it('goes on without one that fails, or never comes', async () => {
  const s = store({ f1: {} })
  setTimeout(() => s.fail('f2'), 5)
  expect((await fontsOf(s.page, steps, OPS))('f2')).toBeNull()
  expect((await fontsOf(store({}).page, steps, OPS, 30))('f1')).toBeNull()
})
