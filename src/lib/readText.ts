// Running the text reader from a panel: shows its progress, says what it found, and what went wrong.
import { isCancelled } from './cancel'
import { languageByCode, type OcrChoice } from './ocrLanguages'
import { SINGLE } from './platform'
import { useStore, type Page } from './store'

export async function readText(choice: OcrChoice, chosen?: Page[]) {
  useStore.getState().setBusy('Getting ready')
  try {
    const { recognizePages, describeOcr } = await import('./ocr')
    const result = await recognizePages(choice, (label) => useStore.getState().setBusy(label), chosen)
    useStore.getState().notify(describeOcr(result))
  } catch (e) {
    if (!isCancelled(e))
      useStore.getState().notify(`Couldn’t read the text: ${e instanceof Error ? e.message : String(e)}. ${SINGLE ? '' : 'If this is the first time with these languages, Cornerfold needs to be online once to fetch them.'}`, { tone: 'error' })
  } finally {
    useStore.getState().setBusy(null)
  }
}

/** The languages it will read, in words: "English and Hindi". */
export const languagesIn = (c: OcrChoice) => (c.auto ? 'language detected' : c.languages.map((l) => languageByCode(l)?.name ?? l).join(' and '))
