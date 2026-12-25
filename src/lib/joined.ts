/** Scripts whose letters join or change places, so that the shapes drawn aren't the letters typed (see said.ts). Small, as it is in the first download. */
const JOINED = /[\u0900-\u0dff\u0e00-\u0fff\u1000-\u109f\u1780-\u17ff\ua8e0-\ua8ff\ufffd]/
export const isJoined = (items: readonly object[]) => items.some((i) => 'str' in i && JOINED.test(i.str as string))
