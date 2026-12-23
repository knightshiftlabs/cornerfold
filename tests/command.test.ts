// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { isPaletteKey, typingInField, useCommand } from '../src/lib/command'

const key = (init: Partial<KeyboardEventInit> & { key: string }) => new KeyboardEvent('keydown', init)

describe('the command palette’s switch and its key', () => {
  beforeEach(() => useCommand.setState({ open: false }))

  it('opens, closes and toggles', () => {
    useCommand.getState().show()
    expect(useCommand.getState().open).toBe(true)
    useCommand.getState().hide()
    expect(useCommand.getState().open).toBe(false)
    useCommand.getState().toggle()
    expect(useCommand.getState().open).toBe(true)
  })

  it('is Ctrl-K or ⌘-K, and nothing else', () => {
    expect(isPaletteKey(key({ key: 'k', ctrlKey: true }))).toBe(true)
    expect(isPaletteKey(key({ key: 'K', metaKey: true }))).toBe(true)
    expect(isPaletteKey(key({ key: 'k' }))).toBe(false) // no modifier
    expect(isPaletteKey(key({ key: 'k', ctrlKey: true, shiftKey: true }))).toBe(false) // Ctrl-Shift-K is the browser's
    expect(isPaletteKey(key({ key: 'j', ctrlKey: true }))).toBe(false)
  })

  it('knows when the focus is in a text field, so a key there is left alone', () => {
    const input = document.createElement('input')
    document.body.append(input)
    input.focus()
    expect(typingInField()).toBe(true)
    input.remove()
    expect(typingInField()).toBe(false)
  })
})
