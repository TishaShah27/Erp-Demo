// Keyboard shortcuts, in one place. Rules that keep them safe:
//   · a plain key (G, /, ?, N) works only when no box is being typed in and no pop-up or form is open
//   · combinations that the browser itself uses (Ctrl+N, Ctrl+T, Ctrl+W, Ctrl+P, Ctrl+F, Ctrl+R, Alt+←) are never taken over
//   · every page can be opened with Ctrl+K (type a few letters of its name); the main pages also have a "G then letter" shortcut

/** "G then <key>": opens the page. Keys are single letters or digits. */
export const GO_KEYS: Record<string, string> = {
  d: 'dashboard',
  o: 'workflow-overview',
  w: 'work-hub',
  t: 'task-assignment',
  u: 'follow-ups',
  r: 'raw-inventory',
  c: 'cutting',
  f: 'forging',
  m: 'trimming',
  h: 'heat-treatment',
  n: 'production-planning',
  e: 'furnaces',
  q: 'qc',
  y: 'finished-goods',
  x: 'dispatch',
  i: 'instruction',
  j: 'job-work',
  k: 'job-work-out',
  v: 'traceability',
  l: 'ledger',
  b: 'products',
  a: 'sales-quotation',
  s: 'sales-order',
  '0': 'customers',
  '1': 'purchase-dashboard',
  '2': 'purchase-requisitions',
  '3': 'purchase-orders',
  '4': 'suppliers',
  '5': 'purchase-invoices',
  '6': 'die-master',
  '7': 'cnc',
  '8': 'vmc',
  '9': 'accounting-dashboard',
};

/** route → the key after G, for the tooltips in the menu */
export const ROUTE_KEY: Record<string, string> = Object.fromEntries(Object.entries(GO_KEYS).map(([k, r]) => [r, k.toUpperCase()]));

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform);
export const MOD = isMac ? '⌘' : 'Ctrl';

/** the shortcut list shown in the help window */
export const SHORTCUT_GROUPS: { title: string; rows: { keys: string[]; label: string }[] }[] = [
  {
    title: 'Anywhere',
    rows: [
      { keys: [MOD, 'K'], label: 'Go to any page, or run a command — type a few letters of its name' },
      { keys: ['G', 'then a key'], label: 'Open a main page (the list below)' },
      { keys: ['/'], label: 'Search on this page (the search box at the top of the list)' },
      { keys: ['N'], label: 'Add / New on this page (the green button at the top)' },
      { keys: ['?'], label: 'Show this list' },
      { keys: [MOD, '\\'], label: 'Show or hide the side menu' },
      { keys: ['Esc'], label: 'Go back: closes a pop-up; on a form page it goes Back; on a list page it moves to the side menu' },
      { keys: ['←', '→'], label: 'Switch between the tabs of a page' },
    ],
  },
  {
    title: 'In the side menu',
    rows: [
      { keys: ['↑', '↓'], label: 'Move to the previous / next item' },
      { keys: ['→'], label: 'Open a group, then go into it' },
      { keys: ['←'], label: 'Close a group, or go back to its heading' },
      { keys: ['Enter'], label: 'Open the page — the arrows then switch its tabs' },
      { keys: ['Esc'], label: 'Back to the page' },
    ],
  },
  {
    title: 'In a form or pop-up',
    rows: [
      { keys: [MOD, 'Enter'], label: 'Save / confirm (the main button of the form)' },
      { keys: [MOD, 'S'], label: 'Save / confirm (the main button of the form)' },
      { keys: ['Tab'], label: 'Next box — Shift+Tab goes back' },
      { keys: ['Esc'], label: 'Close without saving' },
    ],
  },
];

/** is the keyboard focus in a place where letters are typed? */
export function isTyping(el: EventTarget | null): boolean {
  const t = el as HTMLElement | null;
  if (!t || !t.tagName) return false;
  if (t.isContentEditable) return true;
  if (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
  if (t.tagName === 'INPUT') return !/^(checkbox|radio|button|submit|reset|file|range|color)$/i.test((t as HTMLInputElement).type);
  return false;
}

/** a pop-up, a full-page form or the job drawer is open: plain-key shortcuts stay quiet so nothing is lost by a stray key */
export const blockedByOverlay = () => !!document.querySelector('.overlay, .page-overlay, .form-page, .drawer, [role="dialog"]');

/** window events the rest of the app uses to talk to the shortcuts (the keyboard button in the top bar, the side menu, the theme) */
export const OPEN_PALETTE = 'ff:palette';
export const OPEN_HELP = 'ff:help';
export const TOGGLE_SIDEBAR = 'ff:toggle-sidebar';
export const TOGGLE_THEME = 'ff:toggle-theme';
