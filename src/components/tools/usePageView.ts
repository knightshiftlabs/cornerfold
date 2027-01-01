import { useEffect, useRef, useState } from 'react'
import { plain } from '../../lib/bytes'
import { placeImage } from '../../lib/paper'
import { pageFields, pdfPageSize, renderLarge, type FormField } from '../../lib/pdf'
import { useStore, type Page } from '../../lib/store'

/**
 * The page as it will be exported, before any turn added in Cornerfold: its picture and its size in points. While a
 * changed page is drawn, its picture from before stays.
 */
export function usePageView(page: Page | undefined) {
  const sources = useStore((s) => s.sources)
  const paper = useStore((s) => s.paper)
  const [view, setView] = useState<{ url: string; size: [number, number]; of: string; photo?: { x: number; y: number; w: number; h: number } } | null>(null)
  const [fields, setFields] = useState<FormField[]>([])
  const shown = useRef<string | undefined>(undefined)
  // The picture is let go once another has taken its place.
  useEffect(() => () => void (view?.url && URL.revokeObjectURL(view.url)), [view])
  useEffect(() => {
    if (!page) return
    const source = sources[page.sourceId]
    const of = page.sourceId
    let alive = true
    let url: string | null = null
    if (shown.current !== page.id) setView(null)
    shown.current = page.id
    setFields([])
    ;(async () => {
      if (source.kind === 'image') {
        // A photo is shown on the paper chosen for photos, exactly where the export puts it.
        url = URL.createObjectURL(new Blob([plain(source.bytes)], { type: source.mime }))
        const { page: size, box } = placeImage((source.width ?? 1) * 0.75, (source.height ?? 1) * 0.75, paper)
        setView({ url, size, of, photo: { x: box.x / size[0], y: 1 - (box.y + box.height) / size[1], w: box.width / size[0], h: box.height / size[1] } })
        return
      }
      const size = await pdfPageSize(source, page.index)
      url = await renderLarge(source, page.index, 0, Math.min(3000, Math.round(Math.max(innerWidth, innerHeight) * Math.min(devicePixelRatio || 1, 2) * 1.3)))
      const found = await pageFields(source, page.index)
      if (alive) {
        setView({ url, size, of })
        setFields(found)
      } else URL.revokeObjectURL(url)
    })().catch(() => alive && setView({ url: '', size: [595, 842], of }))
    return () => void (alive = false)
  }, [page?.id, page?.sourceId, page?.index, paper])
  return { view, fields }
}
