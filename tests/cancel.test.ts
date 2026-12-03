import { beforeEach, describe, expect, it, vi } from 'vitest'

let cancel: typeof import('../src/lib/cancel')
beforeEach(async () => {
  vi.resetModules()
  cancel = await import('../src/lib/cancel')
})

describe('how long a job may run', () => {
  it('is three minutes for an ordinary file, a minute longer for every 20 MB, and never more than twenty', () => {
    const MB = 1024 * 1024
    expect(cancel.jobLimitMs(0)).toBe(3 * 60_000)
    expect(cancel.jobLimitMs(1)).toBe(4 * 60_000)
    expect(cancel.jobLimitMs(20 * MB)).toBe(4 * 60_000)
    expect(cancel.jobLimitMs(21 * MB)).toBe(5 * 60_000)
    expect(cancel.jobLimitMs(100 * MB)).toBe(8 * 60_000)
    expect(cancel.jobLimitMs(5000 * MB)).toBe(20 * 60_000)
    expect(cancel.jobLimitMs(-5)).toBe(3 * 60_000)
  })
})

describe('stopping work', () => {
  it('cancelWork stops every registered kind of work, with a CancelledError, and remembers the press', () => {
    const got: Error[] = []
    cancel.onStop((e) => got.push(e))
    cancel.onStop((e) => got.push(e))
    cancel.cancelWork()
    expect(got).toHaveLength(2)
    expect(got.every(cancel.isCancelled)).toBe(true)
    expect(cancel.cancelRequested()).toBe(true)
    expect(() => cancel.throwIfCancelled()).toThrow('Stopped.')
    cancel.clearCancel()
    expect(cancel.cancelRequested()).toBe(false)
    expect(() => cancel.throwIfCancelled()).not.toThrow()
  })

  it('stopAll stops the work without remembering a press', () => {
    const got: Error[] = []
    cancel.onStop((e) => got.push(e))
    cancel.stopAll()
    expect(got).toHaveLength(1)
    expect(cancel.cancelRequested()).toBe(false)
  })

  it('work that has finished is taken off the list, and is not stopped later', () => {
    const got: Error[] = []
    const forget = cancel.onStop((e) => got.push(e))
    forget()
    cancel.cancelWork()
    expect(got).toHaveLength(0)
  })

  it('one kind of work taking itself off the list while being stopped does not skip the others', () => {
    const got: string[] = []
    let forgetA = () => {}
    forgetA = cancel.onStop(() => {
      got.push('a')
      forgetA()
    })
    cancel.onStop(() => got.push('b'))
    cancel.stopAll()
    expect(got).toEqual(['a', 'b'])
  })

  it('an ordinary error is not mistaken for a cancel', () => {
    expect(cancel.isCancelled(new Error('Stopped.'))).toBe(false)
    expect(cancel.isCancelled('Stopped.')).toBe(false)
  })
})
