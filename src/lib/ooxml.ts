// What Word and Excel files share: both are zip files of XML.
import { strToU8, zipSync, type Zippable } from 'fflate'

/** Text made safe to stand in XML, without the characters XML can't hold at all. */
export const esc = (s: string) =>
  s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
export const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
export interface Rel {
  id: string
  type: string
  target: string
  outside?: boolean
}
export const relsXml = (rels: readonly Rel[]) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.map((r) => `<Relationship Id="${r.id}" Type="${r.type.startsWith('http') ? r.type : `${REL}/${r.type}`}" Target="${esc(r.target)}"${r.outside ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`

/** A zip of the parts given: text, or bytes that are packed already (pictures). Its times are fixed, so they say nothing. */
export function pack(parts: Record<string, string | Uint8Array>): Uint8Array {
  const files: Zippable = {}
  for (const [name, part] of Object.entries(parts)) files[name] = typeof part === 'string' ? [strToU8(part), { level: 6 }] : [part, { level: 0 }]
  return zipSync(files, { mtime: new Date(1980, 0, 1) })
}
