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
  // What is called what was typed comes first, since Enter opens the first one: then names with all the words in them.
  const typed = words.join(' ')
  const rank = ({ label }: I) => (label.toLowerCase().startsWith(typed) ? 0 : words.every((w) => label.toLowerCase().includes(w)) ? 1 : 2)
  return groups
    .map((g) => ({ ...g, items: g.items.filter((i) => words.every((w) => `${i.label} ${i.hint ?? ''} ${i.keywords ?? ''} ${g.name}`.toLowerCase().includes(w))).sort((a, b) => rank(a) - rank(b)) }))
    .filter((g) => g.items.length)
    .sort((a, b) => rank(a.items[0]) - rank(b.items[0]))
}
