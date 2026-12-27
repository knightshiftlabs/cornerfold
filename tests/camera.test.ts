// The camera, on a stand-in for the browser's: what is asked for, what can go wrong, and that it is switched off.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CameraError, openCamera } from '../src/lib/camera'

function standIn({ torch = false, more = {} }: { torch?: boolean; more?: object } = {}) {
  const track = Object.assign(new EventTarget(), { stop: vi.fn(), getCapabilities: () => ({ torch, ...more }), getSettings: () => ({ zoom: 1, deviceId: 'b' }), applyConstraints: vi.fn(async () => {}) })
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream
  const getUserMedia = vi.fn(async (_: MediaStreamConstraints) => stream)
  return { track, getUserMedia, devices: { getUserMedia, enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'm' }, { kind: 'videoinput', deviceId: 'a' }, { kind: 'videoinput', deviceId: 'b' }] } as unknown as MediaDevices }
}
/** A browser's ImageCapture, whose camera has `max` dots along each side. */
const stills = (max: number, takePhoto: () => Promise<Blob>) =>
  vi.stubGlobal('ImageCapture', class { getPhotoCapabilities = async () => ({ imageWidth: { max }, imageHeight: { max: max * 0.75 } }); takePhoto = takePhoto })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the camera', () => {
  it('asks for the back camera and never the microphone', async () => {
    const s = standIn()
    await openCamera(() => {}, undefined, s.devices)
    const asked = s.getUserMedia.mock.calls[0][0]
    expect(asked.audio).toBe(false)
    expect((asked.video as MediaTrackConstraints).facingMode).toEqual({ ideal: 'environment' })
  })
  it('says what went wrong in terms a person can act on', async () => {
    const fails = (name: string) => openCamera(() => {}, undefined, { getUserMedia: () => Promise.reject(Object.assign(new Error(), { name })) } as unknown as MediaDevices).catch((e: CameraError) => e.problem)
    expect(await fails('NotAllowedError')).toBe('denied')
    expect(await fails('NotFoundError')).toBe('none')
    expect(await fails('NotReadableError')).toBe('busy')
    expect(await fails('SomethingNew')).toBe('unsupported')
    expect(await openCamera(() => {}, undefined, undefined).catch((e: CameraError) => e.problem)).toBe('unsupported')
  })
  it('stops every track when closed, and doesn’t call that losing the camera', async () => {
    const [s, lost] = [standIn(), vi.fn()]
    const c = await openCamera(lost, undefined, s.devices)
    c.stop()
    s.track.dispatchEvent(new Event('ended'))
    expect(s.track.stop).toHaveBeenCalledOnce()
    expect(lost).not.toHaveBeenCalled()
  })
  it('says when it is taken away', async () => {
    const [s, lost] = [standIn(), vi.fn()]
    await openCamera(lost, undefined, s.devices)
    s.track.dispatchEvent(new Event('ended'))
    expect(lost).toHaveBeenCalledOnce()
  })
  it('switches the light on where there is one', async () => {
    const s = standIn({ torch: true })
    const c = await openCamera(() => {}, undefined, s.devices)
    expect(c.hasLight).toBe(true)
    await c.setLight(true)
    expect(s.track.applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] })
    expect((await openCamera(() => {}, undefined, standIn().devices)).hasLight).toBe(false)
  })
})

describe('what some phones can do', () => {
  it('comes closer, no further than the camera can', async () => {
    const s = standIn({ more: { zoom: { min: 1, max: 2.5 } } })
    const c = await openCamera(() => {}, undefined, s.devices)
    expect(c.mostZoom).toBe(2.5)
    await c.setZoom(3)
    expect(s.track.applyConstraints).toHaveBeenLastCalledWith({ advanced: [{ zoom: 2.5 }] })
    expect((await openCamera(() => {}, undefined, standIn().devices)).mostZoom).toBe(1)
  })
  it('looks sharply at one spot, then goes on by itself, unless it is closed first', async () => {
    vi.useFakeTimers()
    const s = standIn({ more: { focusMode: ['continuous', 'single-shot'] } })
    const c = await openCamera(() => {}, undefined, s.devices)
    await c.focusAt!(0.2, 0.7)
    expect(s.track.applyConstraints).toHaveBeenLastCalledWith({ advanced: [{ pointsOfInterest: [{ x: 0.2, y: 0.7 }], focusMode: 'single-shot' }] })
    await vi.advanceTimersByTimeAsync(4100)
    expect(s.track.applyConstraints).toHaveBeenLastCalledWith({ advanced: [{ focusMode: 'continuous' }] })
    await c.focusAt!(0.5, 0.5)
    c.stop()
    await vi.advanceTimersByTimeAsync(4100)
    expect(s.track.applyConstraints).toHaveBeenCalledTimes(3)
    expect((await openCamera(() => {}, undefined, standIn().devices)).focusAt).toBeNull()
  })
  it('lists the cameras, and opens the one asked for', async () => {
    const s = standIn()
    const c = await openCamera(() => {}, 'b', s.devices)
    expect((s.getUserMedia.mock.calls[0][0].video as MediaTrackConstraints).deviceId).toEqual({ exact: 'b' })
    expect(await c.others()).toEqual({ ids: ['a', 'b'], at: 1 })
  })
})

describe('a full-size picture', () => {
  const photo = new Blob(['photo'])
  it('is used only when it is clearly larger than the video', async () => {
    stills(4000, async () => photo)
    const c = await openCamera(() => {}, undefined, standIn().devices)
    expect(await c.still(1920)).toBe(photo)
    expect(await c.still(3840)).toBeNull()
  })
  it('is given up when the browser can’t, fails, or takes too long', async () => {
    expect(await (await openCamera(() => {}, undefined, standIn().devices)).still(1920)).toBeNull()
    stills(4000, () => Promise.reject(new Error('no')))
    expect(await (await openCamera(() => {}, undefined, standIn().devices)).still(1920)).toBeNull()
    vi.useFakeTimers()
    stills(4000, () => new Promise(() => {}))
    const never = (await openCamera(() => {}, undefined, standIn().devices)).still(1920)
    await vi.advanceTimersByTimeAsync(4100)
    expect(await never).toBeNull()
  })
})
