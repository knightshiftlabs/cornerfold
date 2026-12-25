// The page's rule for turning text into code (Trusted Types). Browsers enforcing it is checked in tests/e2e/smoke.spec.ts.
import { describe, expect, it, vi } from 'vitest'
import { isOwnScript, setRules } from '../src/lib/trusted'

const HERE = 'https://cornerfold.org'

describe('scripts a page may start', () => {
  it('its own built workers, Tesseract’s, and the service worker', () => {
    for (const url of ['/assets/worker-Ab_1-2.js', '/assets/pdf.worker.min-CIqJB0yW.mjs', `${HERE}/assets/protect.worker-x.js`, '/ocr/7.0.0-7.0.0-1.0.0/worker.min.js', '/sw.js']) expect(isOwnScript(url, HERE), url).toBe(true)
  })
  it('nothing else, however it is written', () => {
    for (const url of [
      'https://evil.example/assets/worker.js', '//evil.example/assets/worker.js', 'https://cornerfold.org.evil.example/sw.js', 'http://cornerfold.org/sw.js', 'https://cornerfold.org:8443/sw.js',
      'data:text/javascript,alert(1)', 'blob:https://cornerfold.org/1234', 'javascript:alert(1)', '/assets/../evil.js', '/assets/x.js/../../y.js', '/assets/sub/x.js', '/assets/x.js?u=1', '/assets/x.css', '/ocr/x/other.js', '/', '', 'http://[',
      '/assets/%2e%2e/evil.js', '\\\\evil.example\\sw.js',
    ]) expect(isOwnScript(url, HERE), url).toBe(false)
  })
})

describe('the rule', () => {
  it('refuses HTML and scripts made from text, and any script that isn’t Cornerfold’s', () => {
    const createPolicy = vi.fn()
    setRules({ createPolicy }, HERE)
    expect(createPolicy).toHaveBeenCalledTimes(1)
    const [name, rules] = createPolicy.mock.calls[0]
    expect(name).toBe('default')
    expect(() => rules.createHTML('<b>hi</b>')).toThrow(TypeError)
    expect(() => rules.createScript('1')).toThrow(TypeError)
    expect(() => rules.createScriptURL('https://evil.example/x.js')).toThrow(TypeError)
    expect(rules.createScriptURL('/sw.js')).toBe('/sw.js')
  })
  it('does nothing in a browser without Trusted Types', () => {
    expect(() => setRules(undefined, HERE)).not.toThrow()
  })
})
