/**
 * The little squares of something that is a QR code in every way that can be seen (its targets, timing lines and the
 * small alignment squares), filled with noise instead of a message. `size` is 21, 25, 29 … 177.
 */
export function qrLike(size: number, seed = 7): boolean[][] {
  const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) < 0.5
  const m = Array.from({ length: size }, () => Array.from({ length: size }, rnd))
  const square = (cx: number, cy: number, rings: (d: number) => boolean, reach: number) => {
    for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) if (m[cy + y]?.[cx + x] !== undefined) m[cy + y][cx + x] = rings(Math.max(Math.abs(x), Math.abs(y)))
  }
  if (size > 21) {
    const step = size > 45 ? 24 : size - 13
    for (let y = size - 7; y > 6; y -= step) for (let x = size - 7; x > 6; x -= step) square(x, y, (d) => d !== 1, 2)
  }
  for (let i = 8; i < size - 8; i++) m[6][i] = m[i][6] = i % 2 === 0
  for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]]) square(x, y, (d) => d < 2 || d === 3, 4)
  return m
}
