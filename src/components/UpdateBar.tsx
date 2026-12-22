import { useStore } from '../lib/store'
import { holdsWork, useUpdate } from '../lib/updates'
import { Button } from './ui'

/**
 * Says so when this page is older than the live site. With files open, reloading is the person's call; with nothing
 * open, the page reloads itself, and this only says what is happening meanwhile.
 */
export function UpdateBar() {
  const { ready, behind, latest, apply, later } = useUpdate()
  const working = useStore(holdsWork)
  if (!ready && !behind) return null
  const name = latest ? `Cornerfold ${latest}` : 'A new version of Cornerfold'
  const title = ready ? `${name} is ready` : `${name} is out`
  return (
    <div role="status" className="solid pointer-events-auto fixed inset-x-3 bottom-3 z-50 flex flex-col gap-3 rounded-[var(--r-panel)] p-4 sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-80">
      <div>
        <p className="font-semibold">{title}</p>
        <p className="mt-1 text-sm text-muted">
          You’re on {__APP_VERSION__}.{' '}
          {working ? 'Reloading closes your open files, so export what you need first.' : 'Getting the new version now.'}
        </p>
      </div>
      <div className="flex justify-end gap-2">
        <Button onClick={later}>Later</Button>
        <Button variant="primary" onClick={apply}>
          Reload now
        </Button>
      </div>
    </div>
  )
}
