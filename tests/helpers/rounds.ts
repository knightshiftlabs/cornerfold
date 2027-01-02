// What the attack tests share: random numbers that can be had again, files spoilt with them, and rounds with a limit of time.
import { expect } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'

export const ROUNDS = Number(process.env.FUZZ_ITERATIONS ?? 400)
export const SEED = Number(process.env.FUZZ_SEED ?? Math.floor(Math.random() * 2 ** 31))
const SLOW = 15_000
export const latin = (b: Uint8Array) => Buffer.from(b).toString('latin1')
export const bytes = (s: string) => new Uint8Array(Buffer.from(s, 'latin1'))

/** Small, fast, reproducible random numbers (mulberry32). */
export function tools(seed: number) {
  const r = () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (from: number, to: number) => from + Math.floor(r() * (to - from + 1))
  return { r, int, pick: <T>(list: readonly T[]) => list[int(0, list.length - 1)] }
}
export type Tools = ReturnType<typeof tools>

/** Runs `body` many times, each with its own numbers; a failure says which seed it was, and keeps the file that did it. */
export async function rounds(share: number, body: (t: Tools, keep: (file: Uint8Array, type: string) => void, round: number) => Promise<void> | void) {
  for (let i = 0; i < Math.max(5, Math.round(ROUNDS * share)); i++) {
    const seed = (SEED + i * 7919) | 0
    let held: [Uint8Array, string] | null = null
    const began = performance.now()
    // If the process dies, this shows which round did it.
    if (process.env.FUZZ_TRACE) writeFileSync('test-results/fuzz-trace.txt', `seed ${seed} round ${i}`)
    try {
      await body(tools(seed), (file, type) => void (held = [file, type]), i)
      expect(performance.now() - began, 'milliseconds taken').toBeLessThan(SLOW)
    } catch (e) {
      const [file, type] = held ?? [new Uint8Array(0), 'txt']
      mkdirSync('tests/fuzz/failures', { recursive: true })
      writeFileSync(`tests/fuzz/failures/tools-${seed}.${type}`, file)
      throw new Error(`seed ${seed} (round ${i}): ${e instanceof Error ? e.message : String(e)}`, { cause: e })
    }
  }
}
/** Changes a file here and there: its bytes, or its words and numbers for others that could stand there. */
export function spoil(file: string, t: Tools, pieces: readonly string[]) {
  for (let k = t.int(1, 4); k; k--) {
    const at = t.int(0, file.length)
    const kind = t.int(0, 4)
    if (kind === 0) file = file.slice(0, at) + String.fromCharCode(t.int(0, 255)) + file.slice(at + 1)
    else if (kind === 1) file = file.slice(0, at) + t.pick(pieces) + file.slice(at)
    else if (kind === 2) file = file.slice(0, at) + file.slice(at + t.int(1, 200))
    else if (kind === 3) file = file.slice(0, at) + file.slice(at, at + t.int(1, 400)) + file.slice(at)
    else {
      const all = [...file.matchAll(/-?\d+(?:\.\d+)?/g)]
      const m = all.length ? t.pick(all) : null
      if (m) file = file.slice(0, m.index) + t.pick(['0', '-1', '2147483648', '1e308', '99999999999', '0.00001', '']) + file.slice(m.index + m[0].length)
    }
  }
  return file
}
