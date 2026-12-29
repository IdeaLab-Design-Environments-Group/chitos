const FOCUSABLE = ["a[href]", "button", "input", "select", "textarea", '[tabindex]:not([tabindex="-1"])'].map((one) => `${one}:not(:disabled)`).join(",");

/** What can take the focus inside `root` now, in order */
function focusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((node) => node.getClientRects().length > 0);
}

/**
 * Moves the focus into `root`, which was just shown, to `initial` or the first control.
 * `trap` keeps Tab inside, for a dialog; a page beside the header has none.
 * Returns a function that lets go and gives the focus back to `opener`.
 */
export function enterFocusScope(
  root: HTMLElement,
  opener: HTMLElement,
  { initial, trap = false }: { initial?: HTMLElement | null; trap?: boolean } = {},
): () => void {
  (initial ?? focusable(root)[0])?.focus();

  const onTab = (e: KeyboardEvent): void => {
    if (e.key !== "Tab") return;
    const controls = focusable(root);
    const [first, last] = [controls[0], controls.at(-1)];
    const active = document.activeElement;
    const outside = !root.contains(active);
    if (first && !outside && active !== (e.shiftKey ? first : last)) return;
    e.preventDefault();
    (e.shiftKey && !outside ? last : first)?.focus();
  };
  // in the capture phase on the document: with the focus on the page body the dialog never sees the key
  if (trap) document.addEventListener("keydown", onTab, true);
  return () => {
    document.removeEventListener("keydown", onTab, true);
    opener.focus();
  };
}
