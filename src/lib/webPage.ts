// What the page on screen needs to know of a saved web page once the engine has read it (webRead.ts): its pictures are made
// ready here, where the browser's own picture readers are, and then the engine sets the whole as a PDF.
import { fingerprint } from './bytes'
import type { Block, Setup } from './wordRead'

type Picture = Extract<Block, { kind: 'image' }>
export interface WebPage {
  blocks: Block[]
  setup: Setup
  /** Pictures that are somewhere on the web or in a folder beside the file, not in it. */
  absent: number
  /** The pictures that are in the file, as they were found, each with its (still empty) place among the blocks. */
  wanted: { block: Picture; bytes: Uint8Array; type: string; size: [number, number] | null }[]
}
/** What an Error says when a file holds no page to read. Only its words come back from the engine. */
export const NOT_WEB = 'Not a web page.'
export class NotWebError extends Error {
  constructor() {
    super(NOT_WEB)
  }
}

/** Puts the pictures in their places. `picture` makes each a PNG or JPEG, or null when it can't be read; those leave no gap. */
export async function withPictures(page: WebPage, picture: (bytes: Uint8Array, type: string) => Promise<{ bytes: Uint8Array; type: string; width: number; height: number } | null>): Promise<Omit<WebPage, 'wanted'>> {
  const same = new Map<string, Awaited<ReturnType<typeof picture>>>()
  for (const w of page.wanted) {
    const key = fingerprint(w.bytes)
    if (!same.has(key)) same.set(key, await picture(w.bytes, w.type))
    const p = same.get(key)
    if (!p) continue
    w.block.bytes = p.bytes
    w.block.type = p.type
    w.block.size = w.size ?? [p.width * 0.75, p.height * 0.75]
  }
  const lost = page.wanted.filter((w) => !w.block.bytes.length).length
  const keep = (list: Block[]): Block[] => list.filter((b) => b.kind !== 'image' || b.bytes.length).map((b) => (b.kind === 'table' ? { ...b, rows: b.rows.map((r) => r.map((c) => ({ ...c, blocks: keep(c.blocks) }))) } : b))
  const blocks = keep(page.blocks)
  if (!blocks.length) throw new NotWebError()
  return { blocks, setup: page.setup, absent: page.absent + lost }
}

export function describeWebPage(name: string, absent: number, replaced: number): string | null {
  const parts = [
    absent && `${absent === 1 ? 'a picture isn’t' : `${absent} pictures aren’t`} in the file, or can’t be read, and ${absent === 1 ? 'was' : 'were'} left out (Cornerfold never fetches them from the web; saving the page as .mhtml keeps them)`,
    replaced && `${replaced} ${replaced === 1 ? 'character' : 'characters'} became “?”`,
  ].filter(Boolean)
  return parts.length ? `${name}: ${parts.join(', and ')}.` : null
}
