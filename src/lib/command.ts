// The command palette's open state, and the key that opens it. Kept tiny and on its own so the key handler, the rail's
// button and the palette itself all share one switch.
import { create } from 'zustand'

interface CommandState {
  open: boolean
  show: () => void
  hide: () => void
  toggle: () => void
}

export const useCommand = create<CommandState>((set, get) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
  toggle: () => set({ open: !get().open }),
}))

/** True if the event is Ctrl-K or ⌘-K, the shortcut that opens the palette. */
export const isPaletteKey = (e: KeyboardEvent) => (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')

/** True while the focus is in a place where typing should not be hijacked (a text box, or a page being edited). */
export const typingInField = () => {
  const el = document.activeElement as HTMLElement | null
  return !!el && (el.isContentEditable || /^(input|textarea|select)$/i.test(el.tagName))
}
