export function element<K extends keyof HTMLElementTagNameMap>(tag: K, name: string, text = ""): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = name;
  el.textContent = text;
  return el;
}

export function button(text: string, onClick: () => void): HTMLButtonElement {
  const el = element("button", "", text);
  el.type = "button";
  el.addEventListener("click", onClick);
  return el;
}
