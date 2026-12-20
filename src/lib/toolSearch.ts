// Finding a tool by typing: a tool matches when every word typed appears in its name, its hint, its other words or
// its group's name.
interface Searchable {
  label: string
  hint?: string
  keywords?: string
}

export function filterGroups<G extends { name: string; items: I[] }, I extends Searchable>(groups: G[], query: string): G[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return groups
  return groups
    .map((g) => ({ ...g, items: g.items.filter((i) => words.every((w) => `${i.label} ${i.hint ?? ''} ${i.keywords ?? ''} ${g.name}`.toLowerCase().includes(w))) }))
    .filter((g) => g.items.length)
}
