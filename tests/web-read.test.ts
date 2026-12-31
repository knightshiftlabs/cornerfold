// Saved web pages: the .mhtml container, the letters in it, and what is taken from a page. The whole way from file to
// pages is tested in the browser (tests/e2e/web-page.spec.ts).
import { describe, expect, it } from 'vitest'
import { NotWebError, describeWebPage, lettersOf, readParts, readWebPage } from '../src/lib/webRead'

const bytes = (s: string) => new Uint8Array(Buffer.from(s, 'latin1'))
const text = (b: Uint8Array) => Buffer.from(b).toString('utf8')

describe('readParts', () => {
  it('finds the page and its pictures, however they were packed', () => {
    const parts = readParts(
      bytes(
        [
          'From: <Saved by Blink>', 'Subject: x', 'Content-Type: multipart/related;', '\ttype="text/html";', '\tboundary="--b--1"', '',
          '', '----b--1', 'Content-Type: text/html; charset="utf-8"', 'Content-ID: <frame-1@x>', 'Content-Transfer-Encoding: quoted-printable', 'Content-Location: https://example.com/a', '',
          '<p>caf=C3=A9 a=3Db long=', 'er</p>', '', '----b--1', 'Content-Type: image/png', 'Content-Transfer-Encoding: base64', 'Content-Location: https://example.com/p.png', '', 'iVBO', 'Rw==', '----b--1--', 'after',
        ].join('\r\n'),
      ),
    )
    expect(parts.map((p) => [p.type, p.place, p.id, p.charset])).toEqual([['text/html', 'https://example.com/a', 'frame-1@x', 'utf-8'], ['image/png', 'https://example.com/p.png', undefined, undefined]])
    expect(text(parts[0].bytes).trim()).toBe('<p>café a=b longer</p>')
    expect([...parts[1].bytes]).toEqual([0x89, 0x50, 0x4e, 0x47])
  })
  it('comes to an end on nonsense, soon', () => {
    const t = performance.now()
    for (const s of ['', '\n\n', 'Content-Type: multipart/related; boundary=a\n\n' + '--a\n\n'.repeat(200_000), 'Content-Type: multipart/x; boundary=""\n\nx', 'Content-Type: multipart/x; boundary=a\n\n--a\n'.repeat(3000), ' '.repeat(2_000_000), 'a: b;'.repeat(300_000)]) expect(readParts(bytes(s)).length).toBeLessThanOrEqual(5000)
    expect(performance.now() - t).toBeLessThan(4000)
  })
})

describe('lettersOf', () => {
  it('goes by what the page says, or by what its bytes are', () => {
    expect(lettersOf(new TextEncoder().encode('<p>₹ नमस्ते</p>'))).toContain('₹ नमस्ते')
    expect(lettersOf(bytes('<meta charset=windows-1252>\x93caf\xe9\x94'))).toContain('“café”')
    expect(lettersOf(bytes('caf\xe9'))).toBe('café')
    expect(lettersOf(bytes('<meta charset="no-such">caf\xe9'))).toContain('café')
    expect(lettersOf(bytes('\xff\xfeh\0i\0'))).toBe('hi')
  })
})

it('says what was left out, and that nothing was fetched', () => {
  expect(describeWebPage('a.html', 0, 0)).toBeNull()
  expect(describeWebPage('a.html', 1, 0)).toContain('a.html: a picture isn’t in the file')
  expect(describeWebPage('a.html', 3, 2)).toMatch(/3 pictures aren’t.*never fetches.*and 2 characters became/)
})

describe('readWebPage', () => {
  const read = async (html: string) => (await readWebPage(new TextEncoder().encode(html), false, async (b, type) => ({ bytes: b, type, width: 10, height: 10 }))).blocks
  const said = (blocks: Awaited<ReturnType<typeof read>>): string[] => blocks.flatMap((b) => (b.kind === 'para' ? [`${b.heading ? `h${b.heading} ` : ''}${b.marker ? `${b.marker} ` : ''}${b.spans.map((s) => s.text).join('')}`] : b.kind === 'table' ? [b.rows.map((r) => r.map((c) => said(c.blocks).join(' / ')).join(' | ')).join(' ; ')] : [b.kind]))

  it('takes a page apart into headings, paragraphs, lists and tables', async () => {
    expect(await said(await read('<title>T</title><div>loose <i>words</i><div>inner</div>after</div><ul><li>a<ol start=4><li>b</ol><li><h3>c</h3></ul><dl><dt>x<dd>y</dl><table><thead><tr><th>1<th>2</thead><tr><td colspan=2><p>p<p>q</table>'))).toEqual([
      'h1 T', 'loose words', 'inner', 'after', '• a', '4. b', 'h3 c', 'x', 'y', '1 | 2 ; p / q',
    ])
  })
  it('keeps the columns of a table in line under a cell that is several rows tall', async () => {
    expect(said(await read('<table><tr><th>A<th>B<th>C<tr><td rowspan=2>x<td>1<td>2<tr><td>3<td rowspan=2>4<tr><td>y<td>5</table>'))).toEqual(['A | B | C ; x | 1 | 2 ;  | 3 | 4 ; y | 5 | '])
  })
  it('never takes scripts, styles, frames or hidden words, whatever they hide behind', async () => {
    const all = said(await read('<p>ok</p><SCRIPT>bad1</SCRIPT ><style>bad2</style><noscript><p>bad3</noscript><template><p>bad4</template><svg><text>bad5</text></svg><p style="COLOR:red;Display : None">bad6</p><p aria-hidden=true>bad7<iframe srcdoc="bad8"></iframe><textarea>bad9</textarea>')).join(' ')
    expect(all).toBe('ok')
  })
  it('stands up to pages made to break it', async () => {
    const t = performance.now()
    await expect(read(`<p>x${'<b>'.repeat(3000)}y`)).resolves.toBeTruthy()
    await expect(read('<div>'.repeat(50_000) + 'deep')).rejects.toBeInstanceOf(NotWebError)
    await expect(read('<p>a'.repeat(300_000))).rejects.toBeInstanceOf(NotWebError)
    await expect(read(`<table>${'<tr><td colspan=99999999999>x<td>y'.repeat(500)}</table><div style="${';'.repeat(100_000)}">z</div><p __proto__=1 constructor=2>w`)).resolves.toBeTruthy()
    expect(performance.now() - t).toBeLessThan(15_000)
  })
})
