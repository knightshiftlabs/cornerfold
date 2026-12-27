// Builds public/changes.html from CHANGELOG.md so the public release history
// and the changelog in the repo are always the same text.
import { readFileSync, writeFileSync } from 'node:fs'

const md = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const inline = (s) =>
  esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|\/[^)\s]*)\)/g, '<a href="$2" rel="noreferrer">$1</a>')

/**
 * The releases in the changelog as HTML, newest first. Only released versions are shown: "Unreleased" and any version
 * still marked "TBD" (not yet dated by `npm version`) are left out, so a release that stopped half-way never appears on
 * the public page without a date.
 */
export function releasesHtml(md) {
  const out = []
  let inRelease = false
  let skipping = false
  let listOpen = false
  const closeList = () => listOpen && (out.push('</ul>'), (listOpen = false))

  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trimEnd()
    const release = line.match(/^## \[([^\]]+)\](?:\s*-\s*(\d{4}-\d{2}-\d{2}))?/)
    if (release) {
      closeList()
      if (inRelease) out.push('</section>')
      skipping = release[1].toLowerCase() === 'unreleased' || !release[2]
      inRelease = !skipping
      if (inRelease) {
        const date = release[2]
          ? new Date(release[2] + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
          : ''
        out.push(`<section id="v${esc(release[1])}"><h2>Version ${esc(release[1])}</h2>${date ? `<p class="date">${date}</p>` : ''}`)
      }
      continue
    }
    if (!inRelease || skipping) continue
    if (/^\[[^\]]+\]:/.test(line)) continue // link reference definitions
    const heading = line.match(/^### (.+)/)
    if (heading) {
      closeList()
      out.push(`<h3>${inline(heading[1])}</h3>`)
    } else if (/^\s*[-*] /.test(line)) {
      if (!listOpen) out.push('<ul>'), (listOpen = true)
      out.push(`<li>${inline(line.replace(/^\s*[-*] /, ''))}</li>`)
    } else if (line.trim()) {
      closeList()
      out.push(`<p>${inline(line)}</p>`)
    }
  }
  closeList()
  if (inRelease) out.push('</section>')
  return out.join('\n  ')
}

const html = `<!doctype html>
<!-- Generated from CHANGELOG.md by scripts/changelog.mjs. Edit the changelog, not this file. -->
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>What’s new: Cornerfold</title>
<meta name="description" content="Every Cornerfold release, newest first: what changed in each version, and when." />
<link rel="canonical" href="https://cornerfold.org/changes.html" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Cornerfold" />
<meta property="og:title" content="What’s new: Cornerfold" />
<meta property="og:description" content="Every Cornerfold release, newest first: what changed in each version, and when." />
<meta property="og:url" content="https://cornerfold.org/changes.html" />
<meta property="og:image" content="https://cornerfold.org/og.png" />
<meta name="twitter:card" content="summary_large_image" />
<link rel="icon" href="/icon.svg" type="image/svg+xml" />
<link rel="stylesheet" href="/look.css" />
<link rel="stylesheet" href="/pages.css" />
<script src="/theme.js"></script>
</head>
<body>
<header class="bar">
  <a class="brand" href="/"><img src="/icon.svg" alt="" width="26" height="26" />Cornerfold</a>
  <nav aria-label="Site"><a href="/about.html">About</a><a href="/changes.html" aria-current="page">What’s new</a><a href="/privacy.html">Privacy</a><a href="/verify.html">Check our claims</a><a href="/built.html">How it’s built</a><a href="/terms.html">Terms</a></nav>
  <a class="open" href="/">Open Cornerfold</a>
</header>
<main>
  <h1>What’s new</h1>
  <p class="muted">You’re on version ${esc(version)}. Every release is listed here, newest first.</p>
  ${releasesHtml(md)}
  <footer>
    <a href="/">Cornerfold</a>
    <a href="/about.html">About</a>
    <a href="/changes.html">What’s new</a>
    <a href="/privacy.html">Privacy</a>
    <a href="/verify.html">Check our claims</a>
    <a href="/built.html">How it’s built</a>
    <a href="/terms.html">Terms</a>
    <a href="/support.html">Support</a>
    <a href="/licenses.txt">Open-source licenses</a>
    <a href="https://github.com/knightshiftlabs/cornerfold">Source code</a>
    <a href="https://byknightshift.com" rel="noopener noreferrer">KnightShift Labs</a>
  </footer>
</main>
</body>
</html>
`
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  writeFileSync(new URL('../public/changes.html', import.meta.url), html)
  console.log(`changes.html generated (v${version})`)
}
