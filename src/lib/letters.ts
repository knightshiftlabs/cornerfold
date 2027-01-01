// Which of a text's letters the standard PDF fonts can write, and what becomes of the others.
import type { Notes } from './blocks'

/** Characters the standard PDF fonts can't show, mapped to ones they can; anything left becomes "?". */
const STAND_INS: Record<string, string> = {
  '\t': '    ', '‑': '-', '‐': '-', '−': '-', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ',
  ' ': ' ', '→': '->', '←': '<-', '≤': '<=', '≥': '>=', '≠': '!=', '­': '',
  '​': '', '‌': '', '‍': '', '﻿': '', '⁠': '', '●': '•', '▪': '•', '◦': '•',
  '': '•', '✓': 'v', '✔': 'v',
}

/** Text the standard fonts can show: known stand-ins, then "?" for anything else, counted. */
export function cleanText(text: string, shown: Set<number>, notes: Notes): string {
  let out = ''
  for (const ch of text.normalize('NFC')) {
    if (ch === '\n' || shown.has(ch.codePointAt(0)!)) out += ch
    else if (ch in STAND_INS) out += STAND_INS[ch]
    else {
      out += '?'
      notes.replaced++
    }
  }
  return out
}

/**
 * The text split into what the standard font writes (with stand-ins such as "->" for "→") and what the device's
 * fonts draw instead.
 */
export function runs(text: string, shown: Set<number>): { text: string; device: boolean }[] {
  const out: { text: string; device: boolean }[] = []
  for (const ch of text.normalize('NFC')) {
    const device = !(ch === '\n' || shown.has(ch.codePointAt(0)!) || ch in STAND_INS)
    // Spaces join whichever run they sit in, so a sentence in one script stays one run.
    const t = device ? ch : ch in STAND_INS && !shown.has(ch.codePointAt(0)!) ? STAND_INS[ch] : ch
    const last = out[out.length - 1]
    if (last && (last.device === device || (ch === ' ' && last.device))) last.text += t
    else out.push({ text: t, device })
  }
  return out
}
