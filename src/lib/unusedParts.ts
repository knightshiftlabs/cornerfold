// Stands in, in the build, for parts of libraries that only features Cornerfold doesn't have would reach: the PDF
// writer's drawing of SVG pictures and its reading of Adobe-only (XFA) form scripts (node-html-better-parser, culori,
// html-entities), and mammoth's writing of XML (xmlbuilder). They came to about 190 KB. Each says so if it is ever
// called, so a new feature that needs one finds out in its first test; tests/unusedParts.test.ts keeps watch as well.
const missing = (what: string) => (): never => {
  throw new Error(`${what} is left out of this build (src/lib/unusedParts.ts)`)
}

// node-html-better-parser
export const parse = missing('Reading SVG and XFA')
export const NodeType = { ELEMENT_NODE: 1, TEXT_NODE: 3 }
export class HTMLElement {}
// culori: asked for once as the library starts, and called only for colours written in words
export const converter = () => missing('Reading colours written in words')
// html-entities
export const encode = missing('Writing XFA')
export const decode = missing('Reading XFA')
// xmlbuilder
export const create = missing('Writing XML')
export default { create }
