// The page's one rule for turning text into code. The build tells the browser (in the page's own security policy, see
// vite.config.ts) that text may never become part of the page or a script unless this rule passes it, and that no
// other rule may be made. So even a mistake that put a file's contents where the page expects HTML would be stopped by
// the browser, rather than relying on the mistake never being made. Browsers call this Trusted Types: Chrome and Edge
// have had it since 2020, Safari since version 26, and Firefox since 148; older ones ignore both this and the policy.
//
// Cornerfold never builds HTML or scripts from text, so those are refused outright. What is left is starting its own
// background workers, which must be one of the files it was built with.

/** The scripts a page may start: the built workers, Tesseract's worker, and the service worker. */
export const isOwnScript = (url: string, origin: string) => {
  let u: URL
  try {
    u = new URL(url, `${origin}/`)
  } catch {
    return false
  }
  return u.origin === origin && !u.search && /^\/(assets\/[\w.-]+\.m?js|ocr\/[\w.-]+\/worker\.min\.js|sw\.js)$/.test(u.pathname)
}

interface Rules {
  createHTML: (text: string) => string
  createScript: (text: string) => string
  createScriptURL: (url: string) => string
}
type Factory = { createPolicy(name: string, rules: Rules): unknown }

const refuse = (what: string) => () => {
  throw new TypeError(`Cornerfold never makes ${what} from text`)
}

/** Has to run before anything else on the page. */
export function setRules(factory = (globalThis as { trustedTypes?: Factory }).trustedTypes, origin = location.origin) {
  factory?.createPolicy('default', {
    createHTML: refuse('HTML'),
    createScript: refuse('scripts'),
    createScriptURL: (url) => {
      if (!isOwnScript(url, origin)) throw new TypeError('Not one of Cornerfold’s own scripts')
      return url
    },
  })
}
