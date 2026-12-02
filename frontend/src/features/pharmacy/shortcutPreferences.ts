export function toggleHiddenShortcut(hidden: string[], id: string): string[] {
  return hidden.includes(id) ? hidden.filter((item) => item !== id) : [...hidden, id];
}

export function addShortcut(added: string[], hidden: string[], id: string) {
  return { added: added.includes(id) ? added : [...added, id], hidden: hidden.filter((item) => item !== id) };
}
