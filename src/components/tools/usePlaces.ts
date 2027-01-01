import { useEffect, useState } from 'react'
import { inReadingOrder, peopleIn, whose } from '../../lib/people'
import { pageFields, pagesWithFields, type FormField } from '../../lib/pdf'
import { useStore, type Page } from '../../lib/store'

/** A place on one of the pages that has to be signed or filled in, and who by. */
export interface Place {
  pageId: string
  sourceId: string
  field: FormField
  who?: string
  /** What is asked for, without the person's name. */
  what: string
}

export const placeKey = (f: FormField) => `${f.name}:${f.option ?? ''}:${f.x}:${f.y}`

/** Every place on the pages that is waiting for someone, in the order they come, and the people it asks by name. */
export function usePlaces(pages: readonly Page[]) {
  const sources = useStore((s) => s.sources)
  const [found, setFound] = useState<{ places: Place[]; people: string[] }>({ places: [], people: [] })
  useEffect(() => {
    let alive = true
    void (async () => {
      const on = new Map<string, Set<number>>()
      const places: Place[] = []
      for (const p of pages) {
        const source = sources[p.sourceId]
        if (source?.kind !== 'pdf') continue
        if (!on.has(source.id)) on.set(source.id, await pagesWithFields(source).catch(() => new Set<number>()))
        if (!alive) return
        if (!on.get(source.id)!.has(p.index)) continue
        const fields = (await pageFields(source, p.index).catch(() => [])).filter((f) => !f.readOnly)
        for (const field of inReadingOrder(fields, (f) => f)) places.push({ pageId: p.id, sourceId: source.id, field, what: field.label })
      }
      if (!alive) return
      const people = peopleIn(places.filter((p) => p.field.kind === 'sign').map((p) => p.field.label))
      setFound({ places: places.map((p) => ({ ...p, ...whose(p.field.label, people) })), people })
    })()
    return () => void (alive = false)
  }, [pages.map((p) => `${p.id}:${p.sourceId}:${p.index}`).join()])
  return found
}
