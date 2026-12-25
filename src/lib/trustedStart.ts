// Sets the page's rule for scripts (trusted.ts). main.tsx imports this first, so it runs before any other module.
import { SINGLE } from './platform'
import { setRules } from './trusted'

// The one-file copies start their workers from code inside the page itself, and don't ask the browser for this rule.
if (!SINGLE && import.meta.env.PROD) setRules()
