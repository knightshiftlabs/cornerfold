// How wide the columns of a table are when it doesn't say: as browsers and Word work it out, from how narrow each can be
// for its longest word and how wide it would be if no line in it broke.

export interface Wanted {
  at: number
  across: number
  least: number
  most: number
}

/** Shares `room` out among the columns. `known` has the width of those that say one, and 0 for the others. */
export function autoWidths(cells: readonly Wanted[], columns: number, room: number, known: readonly number[] = []): number[] {
  const least = new Array<number>(columns).fill(1)
  const most = new Array<number>(columns).fill(1)
  const fixed = Array.from({ length: columns }, (_, i) => known[i] ?? 0)
  for (const c of cells) {
    if (c.across !== 1 || c.at >= columns) continue
    least[c.at] = Math.max(least[c.at], c.least)
    most[c.at] = Math.max(most[c.at], c.most)
  }
  // A cell over several columns needs them to come to enough together.
  const sum = (list: readonly number[], a: number, b: number) => list.slice(a, b).reduce((t, v) => t + v, 0)
  for (const c of [...cells].filter((x) => x.across > 1).sort((a, b) => a.across - b.across)) {
    const end = Math.min(columns, c.at + c.across)
    const free = Array.from({ length: Math.max(0, end - c.at) }, (_, i) => c.at + i).filter((i) => !fixed[i])
    if (!free.length) continue
    for (const [list, want] of [[least, c.least], [most, c.most]] as const) {
      const lacks = want - sum(list, c.at, end)
      if (lacks > 0) for (const i of free) list[i] += lacks / free.length
    }
  }
  for (let i = 0; i < columns; i++) {
    if (fixed[i]) least[i] = most[i] = Math.max(fixed[i], 1)
    most[i] = Math.max(most[i], least[i])
  }
  const [low, high] = [sum(least, 0, columns), sum(most, 0, columns)]
  if (high <= room) return most
  // Not even the longest words fit: each is as narrow as its share of them.
  if (low >= room) return least.map((w) => (w * room) / low)
  const share = (room - low) / (high - low)
  return least.map((w, i) => w + (most[i] - w) * share)
}
