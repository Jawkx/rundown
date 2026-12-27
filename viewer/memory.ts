const held = new Map<string, string>();

/** Keeps text in this browser between visits, or until the page closes when storage is off. */
export function keep(key: string, text: string | undefined) {
  try {
    if (text === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, text);
    held.delete(key);
  } catch {
    if (text === undefined) held.delete(key);
    else held.set(key, text);
  }
}

export function kept(key: string): string | undefined {
  try {
    return held.get(key) ?? localStorage.getItem(key) ?? undefined;
  } catch {
    return held.get(key);
  }
}

/** Whether text given to `keep` will still be there on the next visit. */
export function lasts(key: string): boolean {
  return !held.has(key);
}

/** `keep`, for yes-or-no choices. */
export function remember(key: string, on: boolean) {
  keep(key, on ? "1" : undefined);
}

export function recall(key: string): boolean {
  return kept(key) !== undefined;
}
