import { describe, expect, it } from 'vitest'
import { badRequest, isBrowserNoise, isTesseractNote, isVideoPlayerStyle } from './e2e/guard'

const origin = 'http://127.0.0.1:4173'
const bad = (url: string, method = 'GET', hasBody = false) => badRequest(origin, { url, method, hasBody })

describe('the privacy guard in the browser tests', () => {
  it('lets the site fetch its own files, and blob and data addresses', () => {
    expect(bad(`${origin}/`)).toBeNull()
    expect(bad(`${origin}/assets/index-abc.js`)).toBeNull()
    expect(bad(`${origin}/assets/pdf.worker.min.mjs?url`, 'HEAD')).toBeNull()
    expect(bad('blob:http://127.0.0.1:4173/1234')).toBeNull()
    expect(bad('data:image/png;base64,AAAA')).toBeNull()
  })

  it('fails a request to another site', () => {
    expect(bad('https://evil.example/collect')).toMatch(/left the site/)
  })

  it('fails a look-alike address that only starts like the site (the old check let it through)', () => {
    expect(bad('http://127.0.0.1:4173.evil.example/x')).toMatch(/left the site/)
    expect(bad('http://127.0.0.1:41730/x')).toMatch(/left the site/)
  })

  it('fails anything the site sends to itself: a POST, a PUT, or a request carrying a body', () => {
    expect(bad(`${origin}/log`, 'POST')).toMatch(/POST/)
    expect(bad(`${origin}/log`, 'PUT')).toMatch(/PUT/)
    expect(bad(`${origin}/log`, 'GET', true)).toMatch(/body/)
  })

  it('fails a long query string, the other way to smuggle data out in an address', () => {
    expect(bad(`${origin}/x?d=${'a'.repeat(300)}`)).toMatch(/long query/)
  })

  it('fails data carried in the path of a request to the site, which the query check never saw', () => {
    const data = 'JVBERi0xLjQK'.repeat(20)
    expect(bad(`${origin}/collect/${data}`)).toMatch(/long path/)
    expect(bad(`${origin}/${encodeURIComponent('a b'.repeat(60))}`)).toMatch(/long path/)
  })

  it('with a list of the site’s real paths, fails a short path that is not one of them', () => {
    const known = (p: string) => ['/', '/assets/index-abc.js', '/privacy'].includes(p)
    const check = (url: string) => badRequest(origin, { url, method: 'GET', hasBody: false }, known)
    expect(check(`${origin}/privacy`)).toBeNull()
    expect(check(`${origin}/assets/index-abc.js?v=1`)).toBeNull()
    expect(check(`${origin}/c/Zm9v`)).toMatch(/does not have/)
    expect(check(`${origin}/privacy/Zm9v`)).toMatch(/does not have/)
  })
})

describe('messages from the test browsers themselves', () => {
  const origin = 'http://127.0.0.1:4173'

  it('ignores the known ones, exactly as the browsers word them', () => {
    expect(isBrowserNoise('[JavaScript Error: "NS_BINDING_ABORTED: " {file: "chrome://juggler/content/content/WorkerMain.js" line: 6}]', origin)).toBe(true)
    expect(isBrowserNoise('/127.0.0.1:4173/sw.js due to access control checks.', origin)).toBe(true)
    expect(isBrowserNoise('/127.0.0.1:4173/assets/pdf.worker.min-yatZIOMy.mjs due to access control checks.', origin)).toBe(true)
    expect(isBrowserNoise('[JavaScript Error: "Failed to load ‘http://127.0.0.1:4173/assets/worker-DJNfqoOg.js’. A ServiceWorker intercepted the request and encountered an unexpected error." {file: "http://127.0.0.1:4173/workbox-9c191d2f.js" line: 1}]', origin)).toBe(true)
  })

  it('still counts everything else, including the same words about any other script or site', () => {
    for (const m of [
      'Uncaught TypeError: x is undefined',
      '/127.0.0.1:4173/elsewhere/index.js due to access control checks.',
      '/evil.example/assets/index.js due to access control checks.',
      '/127.0.0.1:4173/assets/../x.js due to access control checks.',
      '[JavaScript Error: "Failed to load ‘https://evil.example/assets/x.js’. A ServiceWorker intercepted the request and encountered an unexpected error." {file: "http://127.0.0.1:4173/workbox-9c191d2f.js" line: 1}]',
      '[JavaScript Error: "Failed to load ‘http://127.0.0.1:4173/assets/x.js’. A ServiceWorker intercepted the request and encountered an unexpected error." {file: "https://evil.example/workbox-1.js" line: 1}]',
      '/evil.example/sw.js due to access control checks.',
      'NS_BINDING_ABORTED',
      'Refused to load https://example.com/x.js because it violates the Content Security Policy',
    ]) {
      expect(isBrowserNoise(m, origin), m).toBe(false)
    }
  })
})

describe('Tesseract notes', () => {
  it('lets through only the notes text recognition prints, word for word', () => {
    for (const m of ['Warning: Parameter not found: language_model_ngram_on', 'Warning. Invalid resolution 0 dpi. Using 70 instead.', 'Too few characters. Skipping this page', 'Estimating resolution as 312'])
      expect(isTesseractNote(m), m).toBe(true)
    for (const m of ['Warning: Parameter not found: x; fetch("https://evil.example")', 'Refused to connect to https://evil.example', 'Too few characters. Skipping this page and sending it'])
      expect(isTesseractNote(m), m).toBe(false)
  })
})

describe('the video player’s own style, in Safari’s engine', () => {
  it('is told apart from any other blocked style', () => {
    expect(isVideoPlayerStyle('security policy: style-src-elem blocked inline on /scan')).toBe(true)
    expect(isVideoPlayerStyle('security policy: style-src-elem blocked inline on /')).toBe(true)
    expect(isVideoPlayerStyle('security policy: style-src-elem blocked inline on /sign')).toBe(false)
    expect(isVideoPlayerStyle('security policy: style-src-elem blocked inline on /scan (/assets/index.js:3)')).toBe(false)
    expect(isVideoPlayerStyle('security policy: script-src-elem blocked inline on /scan')).toBe(false)
    expect(isVideoPlayerStyle('security policy: style-src-elem blocked https://evil.example/a.css on /scan')).toBe(false)
  })
})
