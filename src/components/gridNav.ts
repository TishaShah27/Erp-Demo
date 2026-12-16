// Excel-like movement in the tables of entry rows: ↑ / ↓ in a box goes to the box right above / below it (same column), instead of changing the
// number. Works on every page, in every table that has input boxes in its rows (bags of a dispatch, items of a challan, readings, …).
// A box that uses the arrows for its own list (a type-ahead / drop-down suggestion) keeps them.

const own = (el: HTMLInputElement) => el.hasAttribute('list') || el.getAttribute('role') === 'combobox' || el.hasAttribute('aria-autocomplete') || el.readOnly || el.disabled;

function boxesOf(cell: HTMLElement): HTMLInputElement[] {
  return [...cell.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="file"]):not([type="date"]):not([type="time"]):not([type="datetime-local"])')].filter((b) => b.offsetParent !== null);
}

export function enableGridNav() {
  document.addEventListener('keydown', (e) => {
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const input = e.target as HTMLElement | null;
    if (!(input instanceof HTMLInputElement) || own(input)) return;
    const cell = input.closest('td');
    const row = cell?.parentElement;
    if (!cell || !row || row.parentElement?.tagName !== 'TBODY') return;
    const col = [...row.children].indexOf(cell);
    const inCell = boxesOf(cell);
    const nth = inCell.indexOf(input);
    // the nearest row above / below that has a box in the same column
    let sib = (e.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling) as HTMLElement | null;
    while (sib) {
      const target = sib.children[col] as HTMLElement | undefined;
      const boxes = target ? boxesOf(target) : [];
      const box = boxes[Math.min(nth, boxes.length - 1)];
      if (box && !own(box)) {
        e.preventDefault();
        box.focus();
        box.select?.();
        return;
      }
      sib = (e.key === 'ArrowDown' ? sib.nextElementSibling : sib.previousElementSibling) as HTMLElement | null;
    }
    // at the first / last row: the arrow does nothing (it would otherwise change the number)
    if (input.type === 'number') e.preventDefault();
  });
}
