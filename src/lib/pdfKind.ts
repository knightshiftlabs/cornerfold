import type { PDFDocumentProxy } from 'pdfjs-dist'

/**
 * What makes a PDF one that Cornerfold can show only in part. `form`: an XFA form that only Adobe's own reader can fill
 * in or even show; elsewhere its one page says to wait or to use another program. `portfolio`: a cover page with the real
 * documents attached to it.
 */
export async function specialKind(doc: PDFDocumentProxy): Promise<'form' | 'portfolio' | null> {
  const { info } = (await doc.getMetadata()) as { info: { IsXFAPresent?: boolean; IsAcroFormPresent?: boolean; IsCollectionPresent?: boolean } }
  return info.IsXFAPresent && !info.IsAcroFormPresent ? 'form' : info.IsCollectionPresent ? 'portfolio' : null
}
