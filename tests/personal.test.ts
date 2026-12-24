// Finding personal numbers in text. Every number here is made up: the Aadhaar and card numbers pass their check digits
// and belong to nobody (the cards are the test numbers payment companies publish).
import { describe, expect, it } from 'vitest'
import { KINDS, findPersonal, gstin, iban, luhn, nameWithoutNumbers, plainLetters, verhoeff, type Kind } from '../src/lib/personal'

const ALL = new Set(KINDS.map((k) => k.id))
const find = (text: string, kinds: Iterable<Kind> = ALL, keepLast4 = false) => {
  const letters = [...text]
  return findPersonal(letters, { kinds: new Set(kinds), keepLast4 }).map((p) => ({ kind: p.kind, text: letters.slice(p.start, p.end).join(''), sure: p.sure, name: p.name }))
}
const texts = (text: string, kinds?: Iterable<Kind>, keep?: boolean) => find(text, kinds, keep).map((p) => p.text)
/** The last digit that makes a number pass Aadhaar's check. */
const withCheck = (d: string) => d + [...'0123456789'].find((c) => verhoeff(d + c))!
const AADHAAR = withCheck('23456789012')
const spaced = (d: string) => d.replace(/(\d{4})(?=\d)/g, '$1 ')
const wrong = AADHAAR.slice(0, 11) + ((Number(AADHAAR[11]) + 1) % 10)

describe('check digits', () => {
  it('Verhoeff: a known number passes; any wrong digit, or two swapped, fails', () => {
    expect(verhoeff('2363')).toBe(true) // the usual worked example: 236, check digit 3
    for (let i = 0; i < 12; i++) for (let d = 1; d < 10; d++) expect(verhoeff(AADHAAR.slice(0, i) + ((Number(AADHAAR[i]) + d) % 10) + AADHAAR.slice(i + 1))).toBe(false)
    for (let i = 0; i < 11; i++) if (AADHAAR[i] !== AADHAAR[i + 1]) expect(verhoeff(AADHAAR.slice(0, i) + AADHAAR[i + 1] + AADHAAR[i] + AADHAAR.slice(i + 2))).toBe(false)
  })
  it('Luhn, GSTIN and IBAN on published examples', () => {
    expect([luhn('4111111111111111'), luhn('4111111111111112')]).toEqual([true, false])
    expect([gstin('27AAPFU0939F1ZV'), gstin('27AAPFU0939F1ZW')]).toEqual([true, false])
    expect([iban('GB82WEST12345698765432'), iban('GB82WEST12345698765433')]).toEqual([true, false])
  })
})

describe('Aadhaar', () => {
  it('in fours, run together, with hyphens, and one digit to a box', () => {
    for (const t of [spaced(AADHAAR), AADHAAR, spaced(AADHAAR).replace(/ /g, '-'), [...AADHAAR].join(' ')]) expect(texts(`Aadhaar: ${t} issued`), t).toEqual([t])
  })
  it('in Devanagari digits, with its label in Hindi', () => {
    const hindi = spaced(AADHAAR).replace(/\d/g, (d) => '०१२३४५६७८९'[Number(d)])
    expect(find(`आधार संख्या ${hindi}`)).toEqual([{ kind: 'aadhaar', text: hindi, sure: true, name: 'Aadhaar number' }])
  })
  it('is still listed when a digit was misread: as sure when labelled, as unsure in fours, and not at all when neither', () => {
    expect(find(`Aadhaar No. ${spaced(wrong)}`)).toMatchObject([{ kind: 'aadhaar', sure: true }])
    expect(find(spaced(wrong))).toMatchObject([{ kind: 'aadhaar', sure: false }])
    expect(texts(wrong, ['aadhaar'])).toEqual([])
  })
  it('with letters a scan’s reader takes for digits', () => {
    const misread = spaced(AADHAAR).replace('8', 'B').replace('0', 'O')
    expect(misread).not.toBe(spaced(AADHAAR))
    expect(texts(`x ${misread} y`)).toEqual([misread])
  })
  it('with another number straight after it, as in a table', () => {
    expect(texts(`${spaced(AADHAAR)} 42 7`)).toEqual([spaced(AADHAAR)])
  })
  it('the sixteen-digit virtual ID', () => {
    const vid = withCheck('912345678901234')
    expect(texts(`VID : ${spaced(vid)}`)).toEqual([spaced(vid)])
  })
  it('leaves the last four showing when asked, as a masked Aadhaar does', () => {
    expect(texts(`Aadhaar ${spaced(AADHAAR)}`, ALL, true)).toEqual([spaced(AADHAAR).slice(0, 9)])
    expect(texts(`Aadhaar ${AADHAAR}`, ALL, true)).toEqual([AADHAAR.slice(0, 8)])
  })
  it('does not take money, dates or a number already masked for one', () => {
    for (const t of ['Rs 2,345,678,901.24', 'XXXX XXXX 1234', '2024 2025 2026 forecast', '0000 0000 0000', '1111 1111 1111']) expect(texts(t, ['aadhaar']), t).toEqual([])
  })
})

describe('the other kinds', () => {
  const cases: [string, string, Kind, string][] = [
    ['PAN', 'PAN ABCPE1234F, holder', 'pan', 'ABCPE1234F'],
    ['PAN typed small, with its label', 'my pan is abcpe1234f', 'pan', 'abcpe1234f'],
    ['PAN with a digit misread', 'PAN: ABCPE12O4F', 'pan', 'ABCPE12O4F'],
    ['GSTIN', 'GSTIN 27AAPFU0939F1ZV.', 'pan', '27AAPFU0939F1ZV'],
    ['mobile', 'Call 98765 43210 now', 'phone', '98765 43210'],
    ['mobile run together', 'M: 9876543210', 'phone', '9876543210'],
    ['mobile with the country', '+91-98765-43210', 'phone', '+91-98765-43210'],
    ['mobile with a 0', '09876543210', 'phone', '09876543210'],
    ['abroad', 'Ring +44 20 7946 0958 please', 'phone', '+44 20 7946 0958'],
    ['landline', 'Tel: 011-2345 6789', 'phone', '011-2345 6789'],
    ['US phone', 'or (555) 201-9999 there', 'phone', '(555) 201-9999'],
    ['email', 'write to asha.k+work@mail.example.co.in.', 'email', 'asha.k+work@mail.example.co.in'],
    ['UPI', 'Pay asha.k@okhdfcbank today', 'email', 'asha.k@okhdfcbank'],
    ['card', '4111 1111 1111 1111 exp 12/29', 'card', '4111 1111 1111 1111'],
    ['Amex', 'card 3782 822463 10005', 'card', '3782 822463 10005'],
    ['account', 'A/c No.: 50100234567890 IFSC', 'account', '50100234567890'],
    ['account in Hindi', 'खाता संख्या 123456789012345', 'account', '123456789012345'],
    ['IBAN', 'IBAN GB82 WEST 1234 5698 7654 32 bank', 'account', 'GB82 WEST 1234 5698 7654 32'],
    ['passport', 'Passport No. K1234567 issued', 'id', 'K1234567'],
    ['voter ID', 'EPIC No ABC1234567', 'id', 'ABC1234567'],
    ['licence', 'DL No. UP16 20190012345', 'id', 'UP16 20190012345'],
    ['SSN', 'SSN 219-09-9999', 'id', '219-09-9999'],
    ['birth date', 'DOB: 04/07/1996 Male', 'dob', '04/07/1996'],
    ['birth date in words', 'Date of Birth 4 July 1996', 'dob', '4 July 1996'],
    ['birth year, in Hindi', 'जन्म वर्ष / Year of Birth : 1996', 'dob', '1996'],
  ]
  for (const [what, text, kind, hit] of cases)
    it(what, () => {
      expect(find(text)).toMatchObject([{ kind, text: hit, sure: true }])
      // Switched off, it is not found as that kind.
      expect(find(text, [...ALL].filter((k) => k !== kind)).filter((p) => p.kind === kind)).toEqual([])
    })
  it('the code lines at the foot of a passport', () => {
    const [a, b] = ['P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<', 'L898902C36UTO7408122F1204159ZE184226B<<<<<10']
    expect(texts(`${a} ${b}`, ['id']).join(' ')).toContain('ERIKSSON')
    expect(texts(b, ['id'])).toEqual([b])
  })
  it('lists a likely account number further down as unsure', () => {
    expect(find('Account details of the holder Branch Noida 50100234567890')).toMatchObject([{ kind: 'account', sure: false }])
  })
})

describe('what is not personal', () => {
  it('leaves everyday numbers alone', () => {
    for (const t of [
      'Invoice No. 9876543210 dated 12/03/2026', 'Rs. 98,76,543.21 total', 'ISBN 978-3-16-148410-0', 'Pages 10-12, table 4.2', 'HSN 25202010 qty 1200',
      'Order #7890123456', 'version 1.31.0 of 24 December 2026', 'IS 2095 : 2011 Part 1', '12.5 mm x 1220 x 1830', 'UTR 412345678901',
    ])
      expect(texts(t), t).toEqual([])
  })
  it('a date is only a birth date where the page says so', () => {
    expect(texts('Signed 04/07/2026 in Noida')).toEqual([])
  })
})

describe('places in the text', () => {
  it('a row’s own number just before it, as in a table, doesn’t hide part of a number', () => {
    expect(texts('2 4111 1111 1111 1111')).toEqual(['4111 1111 1111 1111'])
    expect(texts('GB82 WEST 1234 5698 7654 32 4111 1111 1111 1111')).toEqual(['GB82 WEST 1234 5698 7654 32', '4111 1111 1111 1111'])
    for (const n of ['1', '3.', '7)']) expect(texts(`${n} ${spaced(AADHAAR)}`), n).toEqual([spaced(AADHAAR)])
  })
  it('stay right after letters that take two units, and odd spaces and dashes', () => {
    expect(texts(`😀𝒳 ${AADHAAR.slice(0, 4)}\u00a0${AADHAAR.slice(4, 8)}\u2009${AADHAAR.slice(8)}`)).toHaveLength(1)
    expect(texts('😀 98765\u201143210')).toEqual(['98765\u201143210'])
    expect(plainLetters([...'a😀٣৪–'])).toBe('a\ufffc34-')
  })
  it('never overlap, and come in order', () => {
    const letters = [...`${AADHAAR} 98765 43210 4111 1111 1111 1111 a@b.co ABCPE1234F ${spaced(AADHAAR)}`]
    const all = findPersonal(letters, { kinds: ALL })
    expect(all).toHaveLength(6)
    for (let i = 1; i < all.length; i++) expect(all[i].start).toBeGreaterThanOrEqual(all[i - 1].end)
  })
})

describe('time', () => {
  it('stays short on long and hostile text', () => {
    for (const unit of ['9', '9 ', 'a', 'a.', 'A<', '1-', '@a.', '+1 ', 'Aadhaar ', '0 1', 'ABCDE1234', '٣']) {
      const letters = [...unit.repeat(Math.ceil(200_000 / unit.length))]
      const t = performance.now()
      findPersonal(letters, { kinds: ALL })
      expect(performance.now() - t, unit).toBeLessThan(4000)
    }
  }, 60_000)
})

describe('file names', () => {
  it('lose the numbers in them, and keep the rest', () => {
    expect(nameWithoutNumbers(`aadhaar_${spaced(AADHAAR)}`)).toBe('aadhaar')
    expect(nameWithoutNumbers(`Asha ${AADHAAR} card`)).toBe('Asha card')
    expect(nameWithoutNumbers('PAN_ABCPE1234F_scan')).toBe('PAN_scan')
    expect(nameWithoutNumbers(AADHAAR)).toBe('redacted')
  })
  it('stay as they are otherwise', () => {
    for (const n of ['Annual report 2026', 'IMG_20261224_103355', 'scan-0042', 'Rent agreement (final)']) expect(nameWithoutNumbers(n)).toBe(n)
  })
})
