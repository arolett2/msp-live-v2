// Finding and filling the page's elements. All text goes in as text.

/** An element of the page contract. Its absence is a mistake in index.html, so it is said at once. */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id)
  if (!element) throw new Error(`The page has no #${id}`)
  return element as T
}

/** Only when it differs: a rewrite every 250 ms would undo a selection made to copy the text. */
export function setText(element: Element, text: string): void {
  if (element.textContent !== text) element.textContent = text
}
export function setTitle(element: HTMLElement, title: string): void {
  if (element.title !== title) element.title = title
}

export function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  if (className) element.className = className
  if (text) element.textContent = text
  return element
}
