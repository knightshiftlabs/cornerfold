// Every tool on the start page, as an index: each one a link to its own page. Choosing one shows that tool's page and
// opens the file picker straight away (or the camera, for the scanner), and once a file is in, the tool opens with it.
import type { ComponentType, MouseEvent } from 'react'
import { pickFiles } from '../lib/actions'
import { site } from '../lib/platform'
import { chooseRoute, GROUPS, ROUTES, type Group, type Route } from '../lib/routes'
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
  Shrink,
  Signature,
  SquareSplitHorizontal,
  Tag,
  Droplets,
  FileTable,
  FileWord,
  Flatten,
  Grid,
  Markdown,
  Mask,
  Mend,
  Phone,
  Sheets,
  Slides,
  Type,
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
  '/redact': Redact,
  '/mask-aadhaar': Mask,
  '/page-numbers': Hash,
  '/header-footer': PanelTop,
  '/highlight': Highlighter,
  '/watermark': Droplets,
  '/metadata': Tag,
  '/compress': Shrink,
  '/protect': Lock,
  '/unlock': LockOpen,
  '/repair': Mend,
  '/word-to-pdf': FileText,
  '/excel-to-pdf': Grid,
  '/ppt-to-pdf': Slides,
  '/heic-to-pdf': Phone,
  '/jpg-to-pdf': Images,
  '/pdf-to-jpg': FileImage,
  '/pdf-to-text': Type,
  '/pdf-to-word': FileWord,
  '/pdf-to-excel': FileTable,
  '/pdf-to-markdown': Markdown,
  '/extract-images': ImageDown,
  '/scan': Camera,
  '/ocr': ScanText,
  '/clean-scans': ScanClean,
  '/flatten-photo': Flatten,
  '/compare': GitCompareArrows,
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
  chooseRoute(route)
  window.scrollTo({ top: 0 })
  begin(route)
}

export function ToolList({ current }: { current: Route | null }) {
  return (
    <section id="tools" aria-labelledby="tools-heading" className="mx-auto w-full max-w-6xl scroll-mt-24 pb-14 pt-4 sm:pt-8">
      <h2 id="tools-heading" className="display text-2xl sm:text-3xl">
        {current ? 'Every tool' : `All ${ROUTES.length} tools`}
      </h2>
      <p className="mt-2 max-w-[56ch] text-muted">Pick one and choose your files. Each works on your device, like everything else here.</p>
      <div className="mt-6 gap-x-10 sm:columns-2 lg:columns-3">
        {GROUPS.map((group) => (
          <div key={group} role="group" aria-labelledby={`g-${group}`} className="mb-6 break-inside-avoid">
            <h3 id={`g-${group}`} className="border-b border-line pb-1.5 text-sm font-semibold text-muted">
              {group}
            </h3>
            <ul className="mt-1">
              {ROUTES.filter((r) => r.group === group).map((route) => {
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
