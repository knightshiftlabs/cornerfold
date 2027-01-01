// Every tool on the start page, as an index: each one a link to its own page. Choosing one shows that tool's page and
// opens the file picker straight away (or the camera, for the scanner), and once a file is in, the tool opens with it.
import { useRef, useState, type ComponentType, type MouseEvent } from 'react'
import { pickFiles } from '../lib/actions'
import { site } from '../lib/platform'
import { chooseRoute, GROUPS, ROUTES, type Group, type Route } from '../lib/routes'
import { filterGroups } from '../lib/toolSearch'
import {
  Camera,
  Crop,
  FileImage,
  FileText,
  GitCompareArrows,
  Hash,
  Highlighter,
  ImageDown,
  Images,
  LayoutGrid,
  Lock,
  LockOpen,
  Merge,
  PanelTop,
  Redact,
  RotateCw,
  ScanClean,
  ScanSearch,
  ScanText,
  Search,
  Shrink,
  Signature,
  SquareSplitHorizontal,
  Tag,
  Droplets,
  ArchiveBox,
  Globe,
  FileSlides,
  FileTable,
  FileWord,
  Flatten,
  EditText,
  FormFields,
  Grid,
  Markdown,
  Mask,
  Mend,
  Phone,
  Sheets,
  Slides,
  Type,
  X,
  AskSign,
  Seal,
  SealCheck,
  TextShapes,
} from './icons'

export const ROUTE_ICONS: Record<string, ComponentType<{ className?: string }>> = {
  '/merge': Merge,
  '/split': SquareSplitHorizontal,
  '/organise': LayoutGrid,
  '/rotate': RotateCw,
  '/remove-blank-pages': ScanSearch,
  '/crop': Crop,
  '/pages-per-sheet': Sheets,
  '/sign': Signature,
  '/request-signatures': AskSign,
  '/digital-signature': Seal,
  '/redact': Redact,
  '/mask-aadhaar': Mask,
  '/page-numbers': Hash,
  '/header-footer': PanelTop,
  '/add-text': TextShapes,
  '/highlight': Highlighter,
  '/edit-text': EditText,
  '/make-form': FormFields,
  '/watermark': Droplets,
  '/metadata': Tag,
  '/compress': Shrink,
  '/protect': Lock,
  '/unlock': LockOpen,
  '/repair': Mend,
  '/word-to-pdf': FileText,
  '/excel-to-pdf': Grid,
  '/ppt-to-pdf': Slides,
  '/web-page-to-pdf': Globe,
  '/heic-to-pdf': Phone,
  '/jpg-to-pdf': Images,
  '/pdf-to-jpg': FileImage,
  '/pdf-to-text': Type,
  '/pdf-to-word': FileWord,
  '/pdf-to-excel': FileTable,
  '/pdf-to-pdfa': ArchiveBox,
  '/pdf-to-powerpoint': FileSlides,
  '/pdf-to-markdown': Markdown,
  '/extract-images': ImageDown,
  '/scan': Camera,
  '/ocr': ScanText,
  '/clean-scans': ScanClean,
  '/flatten-photo': Flatten,
  '/compare': GitCompareArrows,
  '/check-signatures': SealCheck,
}

/** Each group's colour, for the small tile behind each icon. The same colours as in the Tools menu. */
export const GROUP_COLOR: Record<Group, string> = {
  Organise: '#d9920b',
  'Edit and sign': '#e0604f',
  'Shrink and secure': '#1f9d7a',
  Convert: '#2f86c4',
  'Read and compare': '#7d5bd0',
}

export const tileStyle = (color: string) => ({ background: `linear-gradient(180deg, color-mix(in srgb, ${color} 80%, #fff), ${color})` })

/** What a tool's button does before there are any pages: asks for files, unless the tool makes its own. */
export const begin = (route: Route | null) => (route?.start ?? pickFiles)()

function choose(e: MouseEvent, route: Route) {
  // A new tab or window (Ctrl-click, middle click) opens the page itself.
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
  e.preventDefault()
  start(route)
}

function start(route: Route) {
  chooseRoute(route)
  window.scrollTo({ top: 0 })
  begin(route)
}

const ALL = GROUPS.map((name) => ({ name, items: ROUTES.filter((r) => r.group === name).map((route) => ({ label: route.name, hint: route.blurb, keywords: route.path.slice(1), route })) }))

/** A round button that opens into a search box over the list below it. */
function Finder({ query, setQuery, first }: { query: string; setQuery: (q: string) => void; first: Route | undefined }) {
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const show = () => {
    setOpen(true)
    input.current?.focus() // straight away, inside the tap: a phone brings its keyboard up for nothing less
  }
  const hide = (refocus = true) => {
    setOpen(false)
    setQuery('')
    if (refocus) opener.current?.focus()
  }
  return (
    <form
      role="search"
      className={`finder ${open ? 'is-open' : ''}`}
      onSubmit={(e) => {
        e.preventDefault()
        if (query.trim() && first) start(first)
      }}
      onKeyDown={(e) => e.key === 'Escape' && open && (e.preventDefault(), hide())}
      onBlur={(e) => open && !query && !e.currentTarget.contains(e.relatedTarget as Node) && hide(false)}
    >
      <button ref={opener} type="button" onClick={() => (open ? input.current?.focus() : show())} aria-label="Search the tools" aria-expanded={open} className="finder-open">
        <Search />
      </button>
      <input
        ref={input}
        type="text"
        value={query}
        onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
        tabIndex={open ? 0 : -1}
        aria-hidden={!open}
        aria-label="Search the tools"
        placeholder="Find a tool"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="go"
      />
      <button type="button" onClick={() => hide()} aria-label="Close the search" tabIndex={open ? 0 : -1} aria-hidden={!open} className="finder-close">
        <X />
      </button>
    </form>
  )
}

export function ToolList({ current }: { current: Route | null }) {
  const [query, setQuery] = useState('')
  const groups = filterGroups(ALL, query)
  const found = groups.reduce((n, g) => n + g.items.length, 0)
  return (
    <section id="tools" aria-labelledby="tools-heading" className="mx-auto w-full max-w-6xl scroll-mt-24 pb-14 pt-4 sm:pt-8">
      <div className="relative flex min-h-11 items-center">
        <h2 id="tools-heading" className="display text-2xl sm:text-3xl">
          {current ? 'Every tool' : `All ${ROUTES.length} tools`}
        </h2>
        <Finder query={query} setQuery={setQuery} first={groups[0]?.items[0]?.route} />
      </div>
      <p className="mt-2 max-w-[56ch] text-muted">Pick one and choose your files. Each works on your device, like everything else here.</p>
      <p className="sr-only" aria-live="polite">
        {query.trim() && `${found} ${found === 1 ? 'tool' : 'tools'} found`}
      </p>
      {!found && <p className="mt-6 text-muted">No tool matches “{query}”.</p>}
      {/* While searching, the results stand in one column, so the first is always at the top left. */}
      <div className={`mt-6 gap-x-10 ${query.trim() ? 'max-w-md' : 'sm:columns-2 lg:columns-3'}`}>
        {groups.map(({ name: group, items }) => (
          <div key={group} role="group" aria-labelledby={`g-${group}`} className="mb-6 break-inside-avoid">
            <h3 id={`g-${group}`} className="border-b border-line pb-1.5 text-sm font-semibold text-muted">
              {group}
            </h3>
            <ul className="mt-1">
              {items.map(({ route }) => {
                const Icon = ROUTE_ICONS[route.path]
                const here = current?.path === route.path
                return (
                  <li key={route.path}>
                    <a
                      href={site(route.path)}
                      onClick={(e) => choose(e, route)}
                      aria-current={here ? 'page' : undefined}
                      className={`group -mx-2 flex items-start gap-3 rounded-[min(var(--r-ctl),14px)] px-2 py-2 outline-none hover:bg-ink hover:text-on-ink focus-visible:bg-ink focus-visible:text-on-ink ${here ? 'bg-[color-mix(in_srgb,var(--ink)_13%,transparent)]' : ''}`}
                    >
                      <span className="tile mt-0.5" style={tileStyle(GROUP_COLOR[group])} aria-hidden="true">
                        <Icon className="size-[15px]" />
                      </span>
                      <span className="min-w-0">
                        <span className="block font-semibold">{route.name}</span>
                        <span className="block text-sm leading-snug text-muted group-hover:text-on-ink group-focus-visible:text-on-ink">{route.blurb}</span>
                      </span>
                    </a>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}
