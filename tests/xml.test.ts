// The reader of the XML inside Office files: what it takes, what it refuses, and that nothing in a file makes it grow.
import { describe, expect, it } from 'vitest'
import { flag, kid, kids, num, parseXml, within } from '../src/lib/xml'
import { BadOfficeError, OldOrLockedError, Package, isOldOffice, resolve } from '../src/lib/package'
import { rels, zip } from './helpers/office'

describe('XML', () => {
  it('reads names without their prefixes, attributes in either quotes, and text with its entities', () => {
    const n = parseXml(`<?xml version="1.0"?><!-- a > b --><x:a one='1 &gt; 0' xmlns:x="u" r:id="rId3" x:two="&quot;"><x:b>fish &amp; chips &#8377;&#x20B9;</x:b><b><![CDATA[<c> & d]]></b></x:a>`)
    expect(n.name).toBe('a')
    expect({ ...n.attrs }).toEqual({ one: '1 > 0', 'r:id': 'rId3', two: '"' })
    expect(kids(n, 'b').map((b) => b.text)).toEqual(['fish & chips ₹₹', '<c> & d'])
  })
  it('leaves an entity it doesn’t know as it is written, and drops one for a character that can’t be', () => {
    expect(parseXml('<a>&nbsp;&#0;&#x110000;x</a>').text).toBe('&nbsp;x')
  })
  it('knows a ">" inside quotes from the end of a tag', () => {
    expect(parseXml('<a f="IF(A1>2,&quot;>&quot;,0)" g="1"/>').attrs).toMatchObject({ f: 'IF(A1>2,">",0)', g: '1' })
  })
  it('refuses a document type, which is how a small file is made to grow without end', () => {
    expect(() => parseXml('<!DOCTYPE a [<!ENTITY b "x">]><a>&b;</a>')).toThrow(/document type/)
  })
  it('refuses a file nested deeper than any real one, before the browser runs out of room', () => {
    expect(() => parseXml('<a>'.repeat(5000))).toThrow(/nested/)
  })
  it('takes the plain half of alternate content, or the other when that is all there is', () => {
    expect(parseXml('<a><AlternateContent><Choice Requires="x"><new/></Choice><Fallback><old/><older/></Fallback></AlternateContent><z/></a>').kids.map((k) => k.name)).toEqual(['old', 'older', 'z'])
    expect(parseXml('<a><mc:AlternateContent><mc:Choice><new/></mc:Choice><mc:Fallback/></mc:AlternateContent></a>').kids.map((k) => k.name)).toEqual(['new'])
  })
  it('reads a damaged file as far as it makes sense', () => {
    expect(kid(parseXml('<a><b><c>1</b><d>2</d>'), 'd')?.text).toBe('2')
    expect(parseXml('<a><b x="1></b>').kids).toEqual([])
    expect(parseXml('').kids).toEqual([])
    expect(parseXml('</a></b><c/>').name).toBe('c')
  })
  it('a name such as "constructor" is only a name', () => {
    const n = parseXml('<a constructor="1" __proto__="2"/>')
    expect(n.attrs.constructor).toBe('1')
    expect(n.attrs.toString).toBeUndefined()
  })
  it('finds things inside, near and far', () => {
    const n = parseXml('<a><b><c i="1"/></b><c i="2"/></a>')
    expect(kid(n, 'b', 'c')?.attrs.i).toBe('1')
    expect(kid(n, 'x', 'c')).toBeUndefined()
    expect([...within(n, 'c')].map((c) => c.attrs.i)).toEqual(['1', '2'])
  })
  it('reads numbers and yes or no as Office writes them, whatever they say', () => {
    expect([num('12.5'), num('x'), num(undefined, 7), num('1e400', 3)]).toEqual([12.5, 0, 7, 3])
    expect([flag('1'), flag('true'), flag('0', true), flag(undefined, true), flag('off')]).toEqual([true, true, false, true, false])
  })
})

describe('the outside of an Office file', () => {
  it('follows links between its parts, and never one that leads outside', () => {
    const p = new Package(zip({ 'xl/a.xml': '<a/>', 'xl/media/One.PNG': 'x', 'xl/_rels/a.xml.rels': rels(['r1', 'image', 'media/one.png'], ['r2', 'image', 'https://example.com/a.png', true], ['r3', 'image', '../../../etc/passwd'], ['r4', 'theme', '/xl/a.xml']) }))
    expect(p.linked('xl/a.xml', 'r1')).toBe('xl/media/one.png')
    expect(p.linked('xl/a.xml', 'r2')).toBeUndefined()
    expect(p.linked('xl/a.xml', 'r3')).toBeUndefined()
    expect(p.linked('xl/a.xml', undefined)).toBeUndefined()
    expect(p.first('xl/a.xml', 'theme')).toBe('xl/a.xml')
    expect(p.first('xl/a.xml', 'chart')).toBeUndefined()
    expect(p.bytes('xl/media/ONE.png')).toEqual(new Uint8Array([120]))
  })
  it('works out where a link leads from', () => {
    expect(resolve('ppt/slides/', '../media/a.png')).toBe('ppt/media/a.png')
    expect(resolve('ppt/slides/', '/ppt/./b.xml')).toBe('ppt/b.xml')
    expect(resolve('a/', '../../../b.xml')).toBe('b.xml')
  })
  it('reads parts written two bytes to a letter', () => {
    const wide = new Uint8Array([0xff, 0xfe, ...[...'<a>₹</a>'].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])])
    expect(new Package(zip({ 'a.xml': wide })).xml('a.xml')?.text).toBe('₹')
  })
  it('knows an older file, or one locked with a password, from a damaged one', () => {
    const old = new Uint8Array(600)
    old.set([0xd0, 0xcf, 0x11, 0xe0])
    expect(isOldOffice(old)).toEqual({ locked: false })
    old.set([...'EncryptedPackage'].flatMap((c) => [c.charCodeAt(0), 0]), 300)
    expect(isOldOffice(old)).toEqual({ locked: true })
    expect(() => new Package(old)).toThrow(OldOrLockedError)
    expect(isOldOffice(zip({ a: 'b' }))).toBeNull()
    expect(() => new Package(new Uint8Array([1, 2, 3]))).toThrow()
    expect(new BadOfficeError()).toBeInstanceOf(Error)
  })
})
