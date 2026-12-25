// iPhone photos: what the file says about its colours, read from its boxes, and the colours turned into the web's.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { heifColours, iccColours, isHeif, toSrgb } from '../src/lib/heif'

const photo = new Uint8Array(readFileSync('tests/fixtures/photo-p3-turned.heic'))
const clear = new Uint8Array(readFileSync('tests/fixtures/photo-see-through.heic'))
const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
const u32 = (n: number) => String.fromCharCode((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255)
const u16 = (n: number) => u32(n).slice(2)
const box = (type: string, body: string) => u32(body.length + 8) + type + body
/** A file with nothing but what is read here: which picture is the main one, and what belongs to it. */
const file = (o: { main?: number; props: string[]; of: [number, number[]][]; wide?: boolean }) =>
  bytes(
    box('ftyp', 'heic\0\0\0\0mif1') +
      box('meta', '\0\0\0\0' + box('pitm', '\0\0\0\0' + u16(o.main ?? 1)) + box('iprp', box('ipco', o.props.join('')) + box('ipma', `\0\0\0${o.wide ? '\x01' : '\0'}` + u32(o.of.length) + o.of.map(([id, list]) => u16(id) + String.fromCharCode(list.length) + list.map((n) => (o.wide ? u16(n) : String.fromCharCode(n))).join('')).join('')))).replace('iprp', 'iprp'),
  )
const note = (primaries: number) => box('colr', 'nclx' + u16(primaries) + u16(13) + u16(6) + '\x80')
const s15 = (n: number) => u32(Math.round(n * 65536))
/** A colour profile with these red, green and blue, and this curve. */
function profile(curve: string, colours = [[0.4361, 0.2225, 0.0139], [0.3851, 0.7169, 0.0971], [0.1431, 0.0606, 0.7141]], kind = 'RGB XYZ ') {
  const parts: [string, string][] = [...(['rXYZ', 'gXYZ', 'bXYZ'] as const).map((t, i): [string, string] => [t, 'XYZ \0\0\0\0' + colours[i].map(s15).join('')]), ['rTRC', curve]]
  let at = 132 + parts.length * 12
  const list = parts.map(([t, body]) => {
    const entry = t + u32(at) + u32(body.length)
    at += body.length
    return entry
  })
  return bytes('\0'.repeat(16) + kind + '\0'.repeat(104) + u32(parts.length) + list.join('') + parts.map((p) => p[1]).join(''))
}
const para = (kind: number, ...n: number[]) => 'para\0\0\0\0' + u16(kind) + '\0\0' + n.map(s15).join('')
const SRGB = para(3, 2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045)
const shown = (c: Parameters<typeof toSrgb>[1] | null, ...rgb: number[]) => {
  const d = Uint8ClampedArray.from([...rgb, 77])
  if (c) toSrgb(d, c)
  return [...d]
}

describe('which files are HEIC', () => {
  it('goes by what is in them', () => {
    expect([isHeif(photo), isHeif(clear)]).toEqual([true, true])
    for (const brand of ['heic', 'heix', 'heim', 'hevc', 'mif1', 'msf1']) expect(isHeif(bytes(box('ftyp', `${brand}\0\0\0\0`))), brand).toBe(true)
    expect(isHeif(bytes(box('ftyp', 'isom\0\0\0\0mp42')))).toBe(false)
    expect(isHeif(bytes(box('ftyp', 'isomheicmp42')))).toBe(false) // where the version is written, not a kind
    expect(isHeif(new Uint8Array(readFileSync('tests/fixtures/upright.jpg')))).toBe(false)
    expect([isHeif(bytes('')), isHeif(bytes('\0\0\0\x10ftyp'))]).toEqual([false, false])
  })
})

describe('the colours a photo is in', () => {
  it('an iPhone’s wide colours become the web’s, as a colour engine turns them', () => {
    const c = heifColours(photo)
    // From LittleCMS, for the same profile.
    expect(shown(c, 60, 180, 90)).toEqual([0, 183, 78, 77])
    expect(shown(c, 40, 60, 200)).toEqual([34, 61, 208, 77])
    expect(shown(c, 128, 128, 128)).toEqual([128, 128, 128, 77])
    expect(shown(c, 255, 0, 0)).toEqual([255, 0, 0, 77])
    for (const grey of [0, 1, 2, 5, 40, 200, 254, 255]) expect(shown(c, grey, grey, grey)).toEqual([grey, grey, grey, 77])
  })
  it('a photo that only notes them comes out the same', () => {
    const c = heifColours(file({ props: [note(12)], of: [[1, [1]]] }))
    expect(shown(c, 60, 180, 90)).toEqual([0, 183, 78, 77])
    expect(shown(c, 40, 60, 200)).toEqual([34, 61, 208, 77])
  })
  it('the web’s own colours are left alone', () => {
    expect(heifColours(clear)).toBeNull()
    expect(heifColours(file({ props: [note(1)], of: [[1, [1]]] }))).toBeNull()
    expect(iccColours(profile(SRGB))).toBeNull()
  })
  it('only what belongs to the main picture counts, and a full profile before a note', () => {
    const other = box('ispe', '\0\0\0\0' + u32(8) + u32(8))
    expect(heifColours(file({ main: 2, props: [note(12), other, note(1)], of: [[1, [1, 2]], [2, [2, 3]]] }))).toBeNull()
    expect(heifColours(file({ main: 1, props: [note(12), other, note(1)], of: [[1, [1, 2]], [2, [2, 3]]] }))).not.toBeNull()
    expect(heifColours(file({ props: [other, note(12)], of: [[1, [0x81, 0x82]]] }))).not.toBeNull() // marked as essential
    expect(heifColours(file({ props: [other, note(12)], of: [[1, [0x8001, 0x8002]]], wide: true }))).not.toBeNull()
    const srgb = box('colr', 'prof' + String.fromCharCode(...profile(SRGB)))
    expect(heifColours(file({ props: [note(12), srgb], of: [[1, [1, 2]]] }))).toBeNull()
    expect(heifColours(file({ props: [note(12)], of: [[1, []]] }))).toBeNull()
  })
  it('every way a profile writes its curve', () => {
    const at = (curve: string) => iccColours(profile(curve))!.light
    expect(at(para(0, 2))[51]).toBeCloseTo(0.04, 4)
    expect(at(para(1, 2, 0.5, 0.5))[255]).toBeCloseTo(1, 4)
    expect(at(para(2, 2, 0.5, 0.25, 0.1))[255]).toBeCloseTo(0.6625, 3)
    expect(at(para(4, 2, 0.5, 0.25, 0.1, 0.2, 0.05, 0.01))[255]).toBeCloseTo(0.6125, 3)
    expect(at(para(4, 2, 0.5, 0.25, 0.1, 0.2, 0.05, 0.01))[26]).toBeCloseTo(0.1 * (26 / 255) + 0.01, 3)
    expect(at('curv\0\0\0\0' + u32(1) + u16(2 * 256))[51]).toBeCloseTo(0.04, 4)
    expect(at('curv\0\0\0\0' + u32(0))[51]).toBeCloseTo(0.2, 4)
    const table = at('curv\0\0\0\0' + u32(3) + u16(0) + u16(65535 / 4) + u16(65535))
    expect([table[0], table[255]]).toEqual([0, 1])
    expect(table[64]).toBeCloseTo((64 / 127.5) * 0.25, 3)
  })
  it('a profile of another kind, or a broken one, changes nothing', () => {
    expect(iccColours(profile(SRGB, undefined, 'CMYKLab '))).toBeNull()
    expect(iccColours(bytes('short'))).toBeNull()
    expect(() => iccColours(profile(SRGB).subarray(0, 200))).toThrow()
    expect(heifColours(file({ props: [box('colr', 'prof' + String.fromCharCode(...profile(SRGB).subarray(0, 200)))], of: [[1, [1]]] }))).toBeNull()
    expect(iccColours(profile(para(0, 32767)))?.light.every(Number.isFinite) ?? true).toBe(true)
  })
  it('a cut or damaged file never throws or hangs', () => {
    for (let n = 0; n < photo.length; n += 37) expect(() => heifColours(photo.subarray(0, n))).not.toThrow()
    for (let i = 0; i < 1500; i++) {
      const b = photo.slice()
      for (let k = 0; k < 4; k++) b[(i * 7919 + k * 104729) % Math.min(b.length, 1600)] = (i * 31 + k * 97) & 255
      expect(() => [isHeif(b), heifColours(b)]).not.toThrow()
    }
  })
})
