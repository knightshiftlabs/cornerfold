import { useRef, type CSSProperties } from 'react'
import { site } from '../lib/platform'
import { Camera, CloudOff, EyeOff, Plus, UserX, WifiOff } from './icons'
import { MOD, openSample, pickFiles } from '../lib/actions'
import { useMagnet } from '../lib/motion'
import { useStore } from '../lib/store'
import { chooseStart, ROUTES, usePendingRoute } from '../lib/routes'
import { Button } from './ui'
import { begin, ToolList } from './ToolList'

export function EmptyState() {
  const route = usePendingRoute()
  const main = useRef<HTMLDivElement>(null)
  useMagnet(main)
  return (
    <section className="flex min-h-[calc(100dvh-4rem)] flex-col px-6 sm:px-12">
      <div className="mx-auto grid w-full max-w-6xl flex-1 content-center items-center gap-5 py-5 [@media(max-height:700px)]:gap-3 [@media(max-height:700px)]:py-3 sm:gap-8 sm:py-10 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:gap-16 lg:py-16">
        <div>
          {route ? (
            <>
              <a
                href="/"
                onClick={(e) => {
                  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                  e.preventDefault()
                  chooseStart()
                }}
                className="mb-3 inline-block text-sm font-semibold text-link underline-offset-4 hover:underline sm:mb-5"
              >
                All tools
              </a>
              <h1 className="headline is-tool max-w-[17ch]">{route.heading}</h1>
              <p className="mt-4 max-w-[46ch] text-base leading-relaxed text-muted sm:mt-7 sm:text-xl">
                {route.blurb} It all happens here on your device, so your documents are never uploaded, stored or seen by anyone else.
              </p>
            </>
          ) : (
            <>
              <h1 className="headline max-w-[13ch]">PDF tools that never see your files.</h1>
              <p className="mt-4 max-w-[46ch] text-base leading-relaxed text-muted sm:mt-7 sm:text-xl">
                Merge, split, compress, sign, redact and read text in scans, and turn Word, Excel and PowerPoint files into PDFs. Everything runs right here on your device, so your documents are
                never uploaded, stored or seen by anyone else.
              </p>
              <a href="#tools" className="mt-4 inline-block font-semibold text-link underline-offset-4 hover:underline">
                See all {ROUTES.length} tools
              </a>
            </>
          )}
          <ul className="mt-5 grid max-w-md grid-cols-[auto_auto] justify-start gap-x-6 gap-y-2 text-[0.9rem] font-medium max-[380px]:gap-x-4 max-[380px]:text-[0.84rem] sm:mt-7 sm:gap-y-2.5 sm:text-[0.95rem]" aria-label="Privacy">
            {[
              [CloudOff, 'Nothing uploaded'],
              [WifiOff, 'Works offline'],
              [EyeOff, 'No tracking or ads'],
              [UserX, 'No account'],
            ].map(([Icon, label]) => {
              const I = Icon as typeof CloudOff
              return (
                <li key={label as string} className="inline-flex items-center gap-2">
                  <I className="size-[18px] text-link" aria-hidden="true" />
                  {label === 'Nothing uploaded' ? (
                    <a href={site('/verify.html')} className="underline decoration-line underline-offset-4 hover:decoration-current" title="Check our claims">
                      {label as string}
                    </a>
                  ) : (
                    (label as string)
                  )}
                </li>
              )
            })}
          </ul>
          {route && <p className="mt-5 max-w-[46ch] rounded-xl border border-line px-3.5 py-2.5 text-[0.95rem] font-medium">{route.hint}</p>}
          {route?.start ? (
            <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3 sm:mt-10">
              <div ref={main} className="magnet">
                <Button variant="primary" size="lg" onClick={route.start}>
                  <Camera />
                  Open the camera
                </Button>
              </div>
              <span className="max-w-[46ch] text-muted">Your browser asks first. The camera is off again as soon as you’re done, and the microphone is never used.</span>
            </div>
          ) : (
            <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3 sm:mt-10">
              <div ref={main} className="magnet">
                <Button variant="primary" size="lg" onClick={pickFiles}>
                  <Plus />
                  Choose files
                </Button>
              </div>
              {/* Paper is what a phone is handed most often, so its start page offers the camera beside the files. */}
              {!route && (
                <Button size="lg" onClick={() => useStore.getState().openTool('scan')} className="border border-line [@media(pointer:fine)]:hidden">
                  <Camera />
                  Scan paper
                </Button>
              )}
              <span className="text-muted [@media(pointer:coarse)]:hidden">
                or drop them anywhere, press <kbd>{MOD}</kbd> <kbd>O</kbd>, or paste a screenshot
              </span>
              <button type="button" onClick={openSample} className="font-semibold text-link underline-offset-4 hover:underline">
                Try with a sample PDF
              </button>
              <span className="hidden text-muted [@media(pointer:coarse)]:inline">Pick PDFs, photos or Office files from your phone. They stay on it.</span>
            </div>
          )}
        </div>
        <PaperStack begin={() => begin(route)} label={route?.start ? 'Open the camera' : 'Choose files'} />
      </div>
      <ToolList current={route} />
      <footer className="mx-auto flex w-full max-w-6xl flex-wrap gap-x-6 gap-y-1 pb-6 text-sm text-muted">
        <a href={site('/changes.html')} className="hover:text-fg">
          Cornerfold {__APP_VERSION__}
        </a>
        <a href={site('/about.html')} className="hover:text-fg">
          About
        </a>
        <a href={site('/verify.html')} className="hover:text-fg">
          Check our claims
        </a>
        <a href={site('/support.html')} className="hover:text-fg">
          Support
        </a>
        <a href={site('/privacy.html')} className="hover:text-fg">
          Privacy
        </a>
        <a href={site('/terms.html')} className="hover:text-fg">
          Terms
        </a>
        <a href="mailto:hello@cornerfold.org" className="hover:text-fg">
          Contact
        </a>
        <a href="https://github.com/knightshiftlabs/cornerfold" className="hover:text-fg" rel="noopener noreferrer">
          Source
        </a>
        <a href="https://byknightshift.com" className="hover:text-fg" rel="noopener noreferrer">
          KnightShift Labs
        </a>
      </footer>
    </section>
  )
}

/** A small stack of sheets on the desk. It's also a big target that opens the file picker. */
function PaperStack({ begin, label }: { begin: () => void; label: string }) {
  const sheets = [
    { cls: 'is-back', delay: 0 },
    { cls: 'is-middle', delay: 70 },
    { cls: 'is-front', delay: 140 },
  ]
  return (
    <button type="button" onClick={begin} aria-label={label} className="stack order-first lg:order-none">
      {sheets.map(({ cls, delay }) => (
        <span key={cls} className="stack-slot sheet-enter" style={{ '--d': `${200 + delay}ms`, '--tilt': '0deg' } as CSSProperties}>
          <span className={`stack-sheet ${cls}`}>
            <span className="ln t" />
            <span className="ln" />
            <span className="ln" style={{ width: '88%' }} />
            {cls === 'is-front' && <span className="pic" />}
            {cls === 'is-front' ? <span className="redact" /> : <span className="ln" />}
            <span className="ln" style={{ width: '72%' }} />
            <span className="ln" style={{ width: '94%' }} />
            <span className="ln" style={{ width: '60%' }} />
          </span>
        </span>
      ))}
    </button>
  )
}
