import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Keyboard, Moon, Search as SearchIcon, X } from 'lucide-react';
import { ROUTE_RESOURCE, useAccess } from '../auth/access';
import { go } from '../components/ui';
import { NAV_SECTIONS } from '../components/Layout';
import { GO_KEYS, MOD, OPEN_HELP, OPEN_PALETTE, ROUTE_KEY, SHORTCUT_GROUPS, TOGGLE_SIDEBAR, TOGGLE_THEME, blockedByOverlay, isTyping } from './keys';

interface Entry {
  id: string;
  label: string;
  group: string;
  /** shown on the right: the shortcut */
  hint?: string[];
  run: () => void;
}

const kbd = (k: string) => (
  <kbd key={k} className="kbd">
    {k}
  </kbd>
);

/**
 * Mounted once, after sign-in. Listens to the keyboard for the whole app:
 *   Ctrl+K quick-go · G then a letter · / search · N add new · ? help · Ctrl+\ side menu · Ctrl+Enter / Ctrl+S save the open form.
 */
export function ShortcutHost() {
  const { canRead, canManageAccess } = useAccess();
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const timer = useRef<number>();
  const allowRef = useRef({ canRead, canManageAccess });
  allowRef.current = { canRead, canManageAccess };
  const openRef = useRef({ palette: false, help: false });
  openRef.current = { palette, help };

  const setGo = (on: boolean) => {
    pendingRef.current = on;
    setPending(on);
    window.clearTimeout(timer.current);
    if (on) timer.current = window.setTimeout(() => setGo(false), 1800);
  };

  /** open a page, or say why not */
  const visit = (route: string) => {
    const { canRead: can, canManageAccess: admin } = allowRef.current;
    const ok = ['settings', 'users', 'lists', 'units'].includes(route) ? admin : can(ROUTE_RESOURCE[route]);
    if (!ok) return false;
    go(route);
    return true;
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key;
      if (key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta' || key === 'CapsLock') return; // a modifier on its own does nothing

      // ---- quick-go: works everywhere, even while typing
      if (mod && !e.altKey && !e.shiftKey && key.toLowerCase() === 'k') {
        e.preventDefault();
        setHelp(false);
        setPalette((p) => !p);
        return;
      }
      if (openRef.current.palette || openRef.current.help) {
        if (key === 'Escape') {
          setPalette(false);
          setHelp(false);
        }
        return; // the window that is open handles its own keys
      }

      // ---- Esc: back. A pop-up closes itself; then a typed-in box lets go, a form page goes Back, and a list page returns to the side menu
      if (key === 'Escape' && !mod && !e.altKey) {
        if (document.querySelector('.overlay, .drawer, [role="dialog"], .fmenu-pop, .doc-menu')) return; // those handle Esc themselves
        const here = document.activeElement as HTMLElement | null;
        if (here?.closest('.sidebar')) return; // the side menu sends Esc back to the page itself
        if (isTyping(e.target)) {
          (e.target as HTMLElement).blur();
          e.preventDefault();
          return;
        }
        const back = [...document.querySelectorAll<HTMLButtonElement>('main.content .page-head button')].find((b) => b.offsetParent !== null && !b.disabled && /^\s*back\b/i.test(b.textContent ?? ''));
        if (back) {
          e.preventDefault();
          back.click();
          return;
        }
        const menu = document.querySelector<HTMLElement>('.sidebar .nav-item.active') ?? document.querySelector<HTMLElement>('.sidebar .nav-head');
        if (menu && menu.offsetParent !== null) {
          e.preventDefault();
          menu.focus();
        } else {
          // the side menu is out of sight (a small screen): open it
          window.dispatchEvent(new Event(TOGGLE_SIDEBAR));
        }
        return;
      }

      // ---- ← → switch the tabs of the page (when nothing in particular has the focus; once a tab has it, the tabs handle the arrows)
      if ((key === 'ArrowLeft' || key === 'ArrowRight') && !mod && !e.altKey && !e.shiftKey && !isTyping(e.target) && !blockedByOverlay()) {
        const here = document.activeElement as HTMLElement | null;
        if (!here || here === document.body || here.matches('main.content')) {
          const tabs = [...document.querySelectorAll<HTMLElement>('main.content [role="tablist"]')].find((l) => l.offsetParent !== null);
          const list = tabs ? [...tabs.querySelectorAll<HTMLElement>('[role="tab"]')] : [];
          const at = list.findIndex((x) => x.getAttribute('aria-selected') === 'true');
          const n = at + (key === 'ArrowRight' ? 1 : -1);
          if (list.length > 1 && list[n]) {
            e.preventDefault();
            list[n].click();
            window.setTimeout(() => tabs?.querySelectorAll<HTMLElement>('[role="tab"]')[n]?.focus(), 0);
          }
          return;
        }
      }

      // ---- side menu
      if (mod && !e.altKey && key === '\\') {
        e.preventDefault();
        window.dispatchEvent(new Event(TOGGLE_SIDEBAR));
        return;
      }

      // ---- save / confirm the open form
      if (mod && !e.altKey && !e.shiftKey && (key === 'Enter' || key.toLowerCase() === 's')) {
        const buttons = [...document.querySelectorAll<HTMLButtonElement>('.modal-foot .btn-primary, .form-actions .btn-primary')].filter((b) => !b.disabled && b.offsetParent !== null);
        const target = buttons[buttons.length - 1];
        if (target) {
          e.preventDefault(); // (Ctrl+S would otherwise offer to save the web page)
          target.click();
        }
        return;
      }

      if (mod || e.altKey) return; // every other combination belongs to the browser

      // ---- help
      if (key === 'F1' || (key === '?' && !isTyping(e.target))) {
        e.preventDefault();
        setHelp(true);
        return;
      }

      // ---- plain keys: only when nothing is being typed and nothing is open
      if (isTyping(e.target) || blockedByOverlay()) {
        if (pendingRef.current) setGo(false);
        return;
      }

      if (pendingRef.current) {
        e.preventDefault();
        setGo(false);
        if (key === 'Escape') return;
        const route = GO_KEYS[key.toLowerCase()];
        if (route) visit(route);
        return;
      }

      if (key === 'g' || key === 'G') {
        e.preventDefault();
        setGo(true);
      } else if (key === '/') {
        const box = document.querySelector<HTMLInputElement>('main.content .search input, main.content .toolbar input, .top-search input');
        if (box) {
          e.preventDefault();
          box.focus();
          box.select();
        }
      } else if (key === 'n' || key === 'N') {
        // the "add" button of this page: only a button that starts something new, never one that approves or deletes
        const add = [...document.querySelectorAll<HTMLButtonElement>('main.content .page-actions .btn-primary, main.content .page-head .btn-primary')].find((b) => !b.disabled && /^\s*(add|new|create|receive|record|start|issue)\b/i.test(b.textContent ?? ''));
        if (add) {
          e.preventDefault();
          add.click();
        }
      }
    };
    const onPalette = () => setPalette(true);
    const onHelp = () => setHelp(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener(OPEN_PALETTE, onPalette);
    window.addEventListener(OPEN_HELP, onHelp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(OPEN_PALETTE, onPalette);
      window.removeEventListener(OPEN_HELP, onHelp);
      window.clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // every page this person may open, exactly as the side menu lists them, plus a few commands
  const entries = useMemo<Entry[]>(() => {
    const out: Entry[] = [];
    for (const sec of NAV_SECTIONS) {
      if (sec.id === 'settings' && !canManageAccess) continue;
      const leaves = sec.items.flatMap((n) => (n.children ? n.children : [n]));
      for (const n of leaves) {
        if (sec.id !== 'settings' && !canRead(ROUTE_RESOURCE[n.route])) continue;
        out.push({ id: n.route, label: n.label, group: sec.title, hint: ROUTE_KEY[n.route] ? ['G', ROUTE_KEY[n.route]] : undefined, run: () => go(n.route) });
      }
    }
    out.push({ id: 'cmd-help', label: 'Keyboard shortcuts', group: 'Commands', hint: ['?'], run: () => setHelp(true) });
    out.push({ id: 'cmd-theme', label: 'Switch light / dark mode', group: 'Commands', run: () => window.dispatchEvent(new Event(TOGGLE_THEME)) });
    out.push({ id: 'cmd-menu', label: 'Show or hide the side menu', group: 'Commands', hint: [MOD, '\\'], run: () => window.dispatchEvent(new Event(TOGGLE_SIDEBAR)) });
    return out;
  }, [canRead, canManageAccess]);

  return (
    <>
      {pending && (
        <div className="ks-pending" role="status">
          <b>G</b> then a key to open a page — D Dashboard · O Overview · W Work Hub · R Raw · Q QC · X Dispatch · <span className="muted">? for all, Esc to cancel</span>
        </div>
      )}
      {palette && <Palette entries={entries} onClose={() => setPalette(false)} />}
      {help && <HelpWindow onClose={() => setHelp(false)} />}
    </>
  );
}

// ------------------------------------------------------------------------------------------------ quick-go
function Palette({ entries, onClose }: { entries: Entry[]; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return entries;
    return entries
      .map((e) => {
        const hay = `${e.label} ${e.group}`.toLowerCase();
        if (!words.every((w) => hay.includes(w))) return null;
        // a label that starts with what was typed comes first
        return { e, rank: e.label.toLowerCase().startsWith(words[0]) ? 0 : e.label.toLowerCase().includes(words[0]) ? 1 : 2 };
      })
      .filter((x): x is { e: Entry; rank: number } => !!x)
      .sort((a, b) => a.rank - b.rank)
      .map((x) => x.e);
  }, [q, entries]);
  useEffect(() => setAt(0), [q]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>('[data-on="1"]')?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const choose = (e?: Entry) => {
    if (!e) return;
    onClose();
    // after the window has closed, so the page and its focus are not fighting it
    window.setTimeout(e.run, 0);
  };
  const onKey = (ev: React.KeyboardEvent) => {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      setAt((i) => Math.min(shown.length - 1, i + 1));
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      setAt((i) => Math.max(0, i - 1));
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      choose(shown[at]);
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      onClose();
    }
  };

  let lastGroup = '';
  return (
    <div className="ks-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ks-pal" role="dialog" aria-modal="true" aria-label="Go to a page">
        <div className="ks-pal-in">
          <SearchIcon size={17} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Go to a page or command — type a few letters…" aria-label="Go to a page or command" />
          <kbd className="kbd">Esc</kbd>
        </div>
        <div className="ks-pal-list" ref={list}>
          {shown.length === 0 && <div className="ks-empty">Nothing matches “{q}”.</div>}
          {shown.map((e, i) => {
            const head = e.group !== lastGroup;
            lastGroup = e.group;
            return (
              <div key={e.id}>
                {head && <div className="ks-group">{e.group}</div>}
                <button className={`ks-item ${i === at ? 'on' : ''}`} data-on={i === at ? '1' : '0'} onMouseMove={() => setAt(i)} onClick={() => choose(e)}>
                  {e.id === 'cmd-theme' && <Moon size={15} />}
                  {e.id === 'cmd-help' && <Keyboard size={15} />}
                  <span className="ks-label">{e.label}</span>
                  <span className="ks-hint">{e.hint?.map(kbd)}</span>
                </button>
              </div>
            );
          })}
        </div>
        <div className="ks-pal-foot">
          <span><kbd className="kbd">↑</kbd> <kbd className="kbd">↓</kbd> move</span>
          <span><CornerDownLeft size={12} /> open</span>
          <span><kbd className="kbd">Esc</kbd> close</span>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ the list
function HelpWindow({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const go2 = Object.entries(GO_KEYS);
  const label = useMemo(() => {
    const m: Record<string, string> = {};
    for (const sec of NAV_SECTIONS) for (const n of sec.items.flatMap((x) => (x.children ? x.children : [x]))) m[n.route] = n.label;
    return m;
  }, []);
  return (
    <div className="ks-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="ks-help" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" ref={ref} tabIndex={-1} onKeyDown={(e) => (e.key === 'Escape' || e.key === '?') && (e.preventDefault(), onClose())}>
        <div className="ks-help-head">
          <Keyboard size={18} />
          <h2>Keyboard shortcuts</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="ks-help-body">
          {SHORTCUT_GROUPS.map((g) => (
            <section key={g.title}>
              <h3>{g.title}</h3>
              {g.rows.map((r) => (
                <div className="ks-row" key={r.keys.join('+') + r.label}>
                  <span className="ks-keys">{r.keys.map((k, i) => (i > 0 && k.startsWith('then') ? <span key={k} className="muted">{k}</span> : kbd(k)))}</span>
                  <span>{r.label}</span>
                </div>
              ))}
            </section>
          ))}
          <section>
            <h3>Open a page: press G, then…</h3>
            <div className="ks-go">
              {go2.map(([k, route]) => (
                <div className="ks-row" key={k}>
                  <span className="ks-keys">{kbd(k.toUpperCase())}</span>
                  <span>{label[route] ?? route}</span>
                </div>
              ))}
            </div>
            <p className="muted" style={{ margin: '10px 0 0', fontSize: 12.5 }}>Every other page: press {MOD}+K and type a few letters of its name. The logo at the top left always takes you to the Dashboard.</p>
          </section>
        </div>
      </div>
    </div>
  );
}
