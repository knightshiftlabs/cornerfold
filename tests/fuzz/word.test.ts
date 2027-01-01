// Fuzzing the Word reader: real .docx files with their insides changed at random, through the same code the app uses.
// Refusing a broken file is fine. Hanging, or producing a PDF that can't be opened, is not.
import { expect, it } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { unzipSync, zipSync } from 'fflate'
import { PDFDocument } from '@cantoo/pdf-lib'
import { installBrowserImageApis } from '../helpers/canvas'
import { converted, docx, plainStyles, run, sect, wp, wtbl, wtc, wtr } from '../helpers/office'
import { sampleDocx, sectionedDocx } from '../helpers/word'

const ITERATIONS = Math.ceil(Number(process.env.FUZZ_ITERATIONS ?? 400) / 2)
const SEED = Number(process.env.FUZZ_SEED ?? Math.floor(Math.random() * 2 ** 31))
const SLOW = 15_000

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const EXTREME = ['0', '-1', '99999999', '-99999999', '1e308', 'NaN', '']
/** What the library that writes the other two can't: notes, boxes, frames, merged cells, fields, columns and a formula. */
function everything() {
  const E = 12_700
  const box = `<w:r><w:drawing><wp:anchor distT="0" distB="0" distL="9000" distR="9000" relativeHeight="2" behindDoc="0"><wp:positionH relativeFrom="column"><wp:posOffset>${40 * E}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>${10 * E}</wp:posOffset></wp:positionV><wp:extent cx="${120 * E}" cy="${40 * E}"/><wp:wrapSquare wrapText="bothSides"/><a:graphic><a:graphicData uri="x"><wps:wsp><wps:spPr><a:prstGeom prst="ellipse"/><a:solidFill><a:srgbClr val="FFF2CC"/></a:solidFill></wps:spPr><wps:txbx><w:txbxContent>${wp('in a box')}</w:txbxContent></wps:txbx><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>`
  const field = (code: string) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`
  const lines = 'Words enough to go over several lines of this page, and then some more of them. '.repeat(4)
  const item = (level: number) => wp(`item ${level}`, `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="1"/></w:numPr>`)
  const inner = wtbl([wtr([wtc('in', 40), wtc('side', 40)])], [40, 40])
  const table = wtbl([wtr([wtc('head', 100), wtc('over two', 200, '<w:gridSpan w:val="2"/>')], '<w:tblHeader/>'), wtr([wtc('tall', 100, '<w:vMerge w:val="restart"/>'), wtc(inner + wp(), 100), wtc(lines, 100, '<w:textDirection w:val="btLr"/>')]), wtr([wtc('', 100, '<w:vMerge/>'), wtc(lines, 100), wtc('x', 100, '<w:vAlign w:val="bottom"/>')], '<w:cantSplit/><w:trHeight w:val="900" w:hRule="exact"/>')], [100, 100, 100])
  const r = (t: string) => `<m:r><m:t>${t}</m:t></m:r>`
  const math = `<m:oMathPara><m:oMath>${r('x=')}<m:f><m:num>${r('a')}</m:num><m:den><m:rad><m:deg>${r('3')}</m:deg><m:e>${r('b')}</m:e></m:rad></m:den></m:f><m:nary><m:naryPr><m:chr m:val="∑"/></m:naryPr><m:sub>${r('i')}</m:sub><m:sup>${r('n')}</m:sup><m:e>${r('i')}</m:e></m:nary></m:oMath></m:oMathPara>`
  const body = [
    wp(`<w:bookmarkStart w:id="1" w:name="a"/>${run('Title', '<w:b/><w:sz w:val="40"/>')}`, '<w:keepNext/><w:jc w:val="center"/><w:outlineLvl w:val="0"/>'), wp(box + run(lines)), item(0), item(1), item(0),
    wp(run('D', '<w:sz w:val="88"/>'), '<w:framePr w:dropCap="drop" w:lines="3" w:wrap="around" w:vAnchor="text" w:hAnchor="text"/>'), wp(lines, '<w:jc w:val="both"/><w:pBdr><w:top w:val="double" w:sz="6" w:space="4" w:color="FF0000"/></w:pBdr><w:shd w:val="pct20" w:color="auto" w:fill="DDEEFF"/>'),
    wp(`${run('noted')}<w:r><w:footnoteReference w:id="1"/></w:r><w:r><w:tab/></w:r>${field('PAGEREF a \\h')}<w:r><w:tab/></w:r>${field('NUMPAGES')}`, `<w:tabs><w:tab w:val="right" w:leader="dot" w:pos="4000"/><w:tab w:val="decimal" w:pos="5000"/></w:tabs>`), table, wp(math), wp('', sect('<w:type w:val="continuous"/>')),
    wp(lines + lines), wp(run('שלום', '<w:rtl/>'), '<w:bidi/>'), wp('', sect('<w:type w:val="continuous"/><w:cols w:num="2" w:space="300" w:sep="1"/>')), wp(lines),
  ].join('')
  const level = (i: number, fmt: string) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="%${i + 1}."/><w:pPr><w:ind w:left="${(i + 1) * 720}" w:hanging="360"/></w:pPr></w:lvl>`
  return docx(body + sect('<w:headerReference w:type="default" r:id="h"/>'), {
    styles: plainStyles(undefined, '<w:spacing w:after="160" w:line="259" w:lineRule="auto"/>'), numbering: `<w:abstractNum w:abstractNumId="0">${level(0, 'decimal')}${level(1, 'lowerRoman')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>`,
    links: [['f', 'footnotes', 'footnotes.xml'], ['h', 'header', 'header1.xml']], parts: { 'word/footnotes.xml': `<w:footnote w:id="1">${wp(`<w:r><w:footnoteRef/></w:r>${run(lines)}`)}</w:footnote>`, 'word/header1.xml': wp(`${run('Page ')}${field('PAGE')}`, '<w:jc w:val="right"/>') },
  }) // prettier-ignore
}

const PIECES = ['<w:p>', '</w:p>', '<w:tbl>', '</w:tbl>', '<w:tr/>', '<w:numId w:val="99999"/>', '<w:ilvl w:val="99"/>', '<w:cols w:num="100000"/>', '<w:pgSz w:w="0" w:h="0"/>', '<w:pgMar w:left="99999" w:right="99999"/>', '&#0;', '&bogus;', '<!DOCTYPE a [<!ENTITY b "bb">]>', ']]>', '<w:br w:type="page"/>'.repeat(20), '<w:vMerge/>', '<w:gridSpan w:val="70"/>', '<w:keepNext/><w:keepLines/>', '<w:fldChar w:fldCharType="begin"/>', '<w:footnoteReference w:id="1"/>', '<w:framePr w:wrap="around"/>', '<w:bidi/>', '<w:br w:type="column"/>']

/** Changes the text inside one of the parts, or the bytes of the zip itself. */
function mutate(src: Uint8Array, r: () => number) {
  const pick = (n: number) => Math.floor(r() * n)
  if (pick(5) === 0) {
    const b = src.slice()
    for (let i = 0, n = 1 + pick(30); i < n; i++) b[pick(b.length)] = pick(256)
    return pick(3) === 0 ? b.subarray(0, 1 + pick(b.length)) : b
  }
  const parts = unzipSync(src)
  const names = Object.keys(parts).filter((n) => n.endsWith('.xml') || n.endsWith('.rels'))
  for (let k = 0, n = 1 + pick(4); k < n; k++) {
    // The document itself most of the time, since most of the reading is there.
    const name = pick(3) ? 'word/document.xml' : names[pick(names.length)]
    let s = new TextDecoder().decode(parts[name])
    const at = pick(s.length)
    switch (pick(5)) {
      case 0:
        s = s.slice(0, at) + PIECES[pick(PIECES.length)] + s.slice(at)
        break
      case 1:
        s = s.slice(0, at) + s.slice(at + 1 + pick(300))
        break
      case 2: {
        const chunk = s.slice(at, at + pick(800))
        s = s.slice(0, at) + chunk + s.slice(at)
        break
      }
      case 3: {
        const nums = [...s.matchAll(/="(\d+)"/g)]
        if (!nums.length) break
        const m = nums[pick(nums.length)]
        s = `${s.slice(0, m.index)}="${EXTREME[pick(EXTREME.length)]}"${s.slice(m.index + m[0].length)}`
        break
      }
      default:
        if (pick(4) === 0 && name !== 'word/document.xml') delete parts[name]
    }
    if (parts[name]) parts[name] = new TextEncoder().encode(s)
  }
  return zipSync(parts, { level: 1 })
}

it(`the Word reader survives ${ITERATIONS} broken files (seed ${SEED})`, async () => {
  installBrowserImageApis()
  const seeds = [await sampleDocx(), everything(), await sectionedDocx(), everything()]
  const r = rng(SEED)
  let opened = 0
  const failures: string[] = []
  for (let i = 0; i < ITERATIONS; i++) {
    const file = mutate(seeds[i % seeds.length], r)
    const keep = (why: string) => {
      mkdirSync('tests/fuzz/failures', { recursive: true })
      writeFileSync(`tests/fuzz/failures/word-${SEED}-${i}.docx`, file)
      failures.push(`#${i}: ${why}`)
    }
    const began = Date.now()
    let out: Uint8Array | null = null
    try {
      out = (await converted('word', file)).bytes
    } catch (e) {
      if (e instanceof RangeError && /memory|array length|call stack/i.test(e.message)) keep(String(e))
    }
    if (Date.now() - began > SLOW) keep(`took ${Date.now() - began} ms`)
    if (!out) continue
    opened++
    const pages = await PDFDocument.load(out).then((d) => d.getPageCount()).catch((e) => (keep(`unreadable PDF: ${e}`), 1))
    if (pages < 1) keep('a PDF with no pages')
  }
  console.log(`Word fuzz: seed ${SEED}, ${opened} of ${ITERATIONS} opened, ${failures.length} failures`)
  expect(failures).toEqual([])
  expect(opened).toBeGreaterThan(0) // a fuzzer whose every file is refused at the door tests nothing
}, 1_200_000)
