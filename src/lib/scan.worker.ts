// The scanner's arithmetic, away from the page: finding the sheet in each look the camera takes, and making pages.
import { lookAt, makePage, type PageJob } from './scanPage'
import type { Pixels } from './scanClean'

export type ScanAsk = { id: number; picture: Pixels } & ({ what: 'look'; book?: boolean; guess?: boolean } | { what: 'page'; job: PageJob })

self.onmessage = (e: MessageEvent<ScanAsk>) => {
  const ask = e.data
  try {
    if (ask.what === 'look') return self.postMessage({ id: ask.id, look: lookAt(ask.picture, ask.book, ask.guess) })
    const page = makePage(ask.picture, ask.job)
    self.postMessage({ id: ask.id, page }, { transfer: [page.data.buffer] })
  } catch (err) {
    self.postMessage({ id: ask.id, error: err instanceof Error ? err.message : String(err) })
  }
}
