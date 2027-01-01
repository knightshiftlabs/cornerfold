// The outside of a Word, Excel or PowerPoint file: a zip of XML parts that point to one another. Everything is unpacked
// under limits (safeZip.ts), and links to anywhere outside the file are never followed.
import { strFromU8 } from 'fflate'
import { ZipTooLargeError, unzipBounded } from './safeZip'
import { kids, parseXml, type Node } from './xml'

/** The file isn't what its name says, or is damaged. */
export class BadOfficeError extends Error {}
/** An older format (.xls, .ppt), or a file locked with a password: both are kept in another kind of container. */
export class OldOrLockedError extends Error {
  constructor(readonly locked: boolean) {
    super()
  }
}

export interface Link {
  /** What it points to is: the last part of its type ("worksheet", "image", "chart"). */
  type: string
  target: string
  outside: boolean
}

/** The mark of the container older Office files, and password-protected new ones, are kept in. */
const OLD = [0xd0, 0xcf, 0x11, 0xe0]
export function isOldOffice(b: Uint8Array): { locked: boolean } | null {
  if (!OLD.every((x, i) => b[i] === x)) return null
  // A locked file holds a part named "EncryptedPackage", written in two bytes to a letter.
  const name = [...'EncryptedPackage'].flatMap((c) => [c.charCodeAt(0), 0])
  for (let at = b.indexOf(name[0]); at >= 0 && at < b.length; at = b.indexOf(name[0], at + 1)) if (name.every((x, i) => b[at + i] === x)) return { locked: true }
  return { locked: false }
}

export class Package {
  private parts: Record<string, Uint8Array>
  private links = new Map<string, Map<string, Link>>()
  /** Names as they are asked for, however the zip spells them. */
  private names = new Map<string, string>()
  constructor(bytes: Uint8Array) {
    const old = isOldOffice(bytes)
    if (old) throw new OldOrLockedError(old.locked)
    try {
      this.parts = unzipBounded(bytes)
    } catch (e) {
      throw e instanceof ZipTooLargeError ? e : new BadOfficeError()
    }
    for (const name of Object.keys(this.parts)) this.names.set(name.replace(/\\/g, '/').replace(/^\//, '').toLowerCase(), name)
  }
  /** Everything in it that is written in letters, as it stands in the file. */
  texts(): string[] {
    return Object.keys(this.parts).filter((n) => /\.xml$/i.test(n) && this.parts[n].length < 30_000_000).map((n) => this.text(n) ?? '')
  }
  bytes(name: string): Uint8Array | undefined {
    const real = this.names.get(name.toLowerCase())
    return real === undefined ? undefined : this.parts[real]
  }
  text(name: string): string | undefined {
    const b = this.bytes(name)
    if (!b) return undefined
    // Nearly always UTF-8; a few programs write UTF-16.
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b)
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b)
    return strFromU8(b[0] === 0xef && b[1] === 0xbb ? b.subarray(3) : b)
  }
  xml(name: string | undefined, knows?: ReadonlySet<string>): Node | undefined {
    const text = name === undefined ? undefined : this.text(name)
    return text === undefined ? undefined : parseXml(text, knows)
  }
  /** Where a part points, by the number it gives each. */
  rels(part: string): Map<string, Link> {
    let made = this.links.get(part)
    if (!made) {
      this.links.set(part, (made = new Map()))
      const cut = part.lastIndexOf('/') + 1
      for (const r of kids(this.xml(`${part.slice(0, cut)}_rels/${part.slice(cut)}.rels`), 'Relationship')) {
        const outside = r.attrs.TargetMode === 'External'
        made.set(r.attrs.Id, { type: (r.attrs.Type ?? '').split('/').at(-1)!, target: outside ? r.attrs.Target ?? '' : resolve(part.slice(0, cut), r.attrs.Target ?? ''), outside })
      }
    }
    return made
  }
  /** The part a number points to, when it is in the file. */
  linked(part: string, id: string | undefined): string | undefined {
    const link = id === undefined ? undefined : this.rels(part).get(id)
    return link && !link.outside && this.bytes(link.target) ? link.target : undefined
  }
  /** The first part of a kind that `part` points to. */
  first(part: string, type: string): string | undefined {
    for (const l of this.rels(part).values()) if (l.type === type && !l.outside && this.bytes(l.target)) return l.target
    return undefined
  }
}

/** `target` as seen from the folder `from`, with "." and ".." worked out; never above the file itself. */
export function resolve(from: string, target: string) {
  const out: string[] = target.startsWith('/') ? [] : from.split('/').filter(Boolean)
  for (const step of target.split('/')) {
    if (step === '..') out.pop()
    else if (step && step !== '.') out.push(step)
  }
  return out.join('/')
}
