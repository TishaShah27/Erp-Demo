import { ROUTE_RESOURCE, WRITABLE_PAGES, searchable, useAccess } from '../auth/access';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BarChart3,
  Bell,
  BellRing,
  Briefcase,
  Building2,
  FileBarChart,
  Gauge,
  Landmark,
  Handshake,
  Receipt,
  ReceiptText,
  Ruler,
  ChevronDown,
  ClipboardList,
  Layers,
  LogOut,
  Scissors,
  Hammer,
  FileClock,
  FileSpreadsheet,
  FileText,
  Cog,
  LayoutGrid,
  Moon,
  Package,
  PanelLeft,
  ScrollText,
  Search,
  Send,
  ShoppingBag,
  Sun,
  Waypoints,
  Wallet,
  Workflow,
  KeyRound,
  Settings,
  Eye,
  Users,
  ListOrdered,
  Flame,
  BookOpen,
  Cpu,
  Wrench,
  ShieldCheck,
  Activity,
  ListChecks,
  BadgeIndianRupee,
  ClipboardCheck,
  PieChart,
  Keyboard,
  GraduationCap,
} from 'lucide-react';
import { OPEN_HELP, ROUTE_KEY, TOGGLE_SIDEBAR, TOGGLE_THEME } from '../shortcuts/keys';
import { useStore } from '../store/StoreContext';
import { jobSummary, STAGE_LABEL } from '../store/engine';
import { Badge, FLOW_STEPS, go, type Icon } from './ui';
import { pendingSteps } from './workflow';
import { SALES_PAGES } from '../pages/SalesPages';
import { useFollowups } from '../followups/useFollowups';
import { NotificationBell } from '../tasks/NotificationBell';
import { useResponsiveTables } from './responsiveTables';
import { dueText } from '../followups/types';
import { dueLabel, daysLeft, useJobWorkOut } from '../jobworkout/service';

export interface NavItem {
  /** a group (like Machinery) has no page of its own: it opens and closes a list of pages */
  children?: NavItem[];
  route: string;
  label: string;
  icon: Icon;
}

const flowItem = (s: (typeof FLOW_STEPS)[number]): NavItem => ({ route: s.route, label: s.key === 'forging' ? 'Forging / Manufacturing' : s.label, icon: s.icon });
// the Instruction page sits just above Heat Treatment
const WORKFLOW_NAV: NavItem[] = FLOW_STEPS.flatMap((s) => (s.key === 'heatTreatment' ? [{ route: 'instruction', label: 'Instruction', icon: BookOpen }, flowItem(s)] : [flowItem(s)])).concat([{ route: 'production-planning', label: 'Heat Treatment Planning', icon: ListOrdered }, { route: 'furnaces', label: 'Furnace Management', icon: Flame }]);
// Task Assignment sits under the Work Hub in the Main Menu, so it is not listed here
// (Customers is listed under Accounting)
const SALES_NAV: NavItem[] = SALES_PAGES.filter((p) => p.route !== 'task-assignment').map((p) => ({ route: p.route, label: p.label, icon: p.icon }));
const PURCHASE_NAV: NavItem[] = [
  { route: 'purchase-dashboard', label: 'Purchase Dashboard', icon: LayoutGrid },
  { route: 'purchase-requisitions', label: 'Purchase Requisitions', icon: FileText },
  { route: 'rfqs', label: 'Procurement of Material', icon: Send },
  { route: 'supplier-quotations', label: 'Supplier Quotations', icon: FileSpreadsheet },
  { route: 'purchase-orders', label: 'Purchase Orders', icon: ReceiptText },
  { route: 'purchase-invoices', label: 'Purchase Invoices', icon: Receipt },
  { route: 'purchase-payments', label: 'Payments', icon: Wallet },
  { route: 'supplier-payables', label: 'Supplier Payables', icon: Landmark },
  { route: 'supplier-performance', label: 'Supplier Performance', icon: Gauge },
  { route: 'purchase-reports', label: 'Purchase Reports', icon: FileBarChart },
];
const ACCOUNTING_NAV: NavItem[] = [
  { route: 'accounting-dashboard', label: 'Accounting Dashboard', icon: BadgeIndianRupee },
  { route: 'account-vouchers', label: 'Account Vouchers', icon: BookOpen },
  { route: 'voucher-approvals', label: 'Voucher Approvals', icon: ClipboardCheck },
  { route: 'accounting-report', label: 'Accounting Report', icon: PieChart },
  { route: 'customers', label: 'Customers', icon: Users },
  { route: 'suppliers', label: 'Supplier Master', icon: Building2 },
  // Job Work as its own sub-menu, as it was in Workflow (same routes, so every link to these pages still works)
  { route: 'job-work-group', label: 'Job Work', icon: Handshake, children: [{ route: 'job-work', label: 'Job Work In', icon: Handshake }, { route: 'job-work-out', label: 'Job Work Out', icon: Send }] },
];
const REPORT_NAV: NavItem[] = [
  { route: 'traceability', label: 'Job Traceability', icon: Waypoints },
  { route: 'ledger', label: 'Quantity Ledger', icon: ScrollText },
  { route: 'products', label: 'Product Master', icon: Package },
];
const DIE_NAV: NavItem[] = [
  { route: 'die-master', label: 'Die Master', icon: Layers },
  { route: 'forging-die-master', label: 'Forging Die Master', icon: Hammer },
  { route: 'trimming-die-master', label: 'Trimming Die Master', icon: Scissors },
  { route: 'die-details', label: 'Die Details / History', icon: FileClock },
];
// Machinery sits inside Workflow as its own sub-menu: CNC, VMC and QC (QC is the same page as before, listed here instead of in the main list)
const MACHINERY_ITEMS: NavItem[] = [{ route: 'cnc', label: 'CNC', icon: Cpu }, { route: 'vmc', label: 'VMC', icon: Cog }, { route: 'qc', label: 'QC', icon: ShieldCheck }];
export const ALL_NAV: NavItem[] = [{ route: 'dashboard', label: 'Dashboard', icon: LayoutGrid }, ...WORKFLOW_NAV, ...REPORT_NAV];

// The Workflow list: the process steps, with Heat Treatment (its planning and furnaces) and Machinery as sub-menus (Job Work is under Accounting)
const workflowItems = (): NavItem[] => {
  const by = (r: string) => WORKFLOW_NAV.find((n) => n.route === r)!;
  return [
    by('cutting'),
    by('forging'),
    by('trimming'),
    { route: 'heat-treatment-group', label: 'Heat Treatment', icon: Flame, children: [{ ...by('production-planning'), label: 'Planning' }, { ...by('furnaces'), label: 'Furnace Management' }, { route: 'heat-treatment-reports', label: 'Reports', icon: FileBarChart }] },
    { route: 'machinery', label: 'Machinery', icon: Wrench, children: MACHINERY_ITEMS },
    by('finished-goods'),
    by('dispatch'),
  ];
};

export const SECTIONS: { id: string; title: string; icon: Icon; items: NavItem[] }[] = [
  { id: 'main', title: 'Main Menu', icon: LayoutGrid, items: [ALL_NAV[0], { route: 'workflow-overview', label: 'Workflow Overview', icon: Activity }, { route: 'work-hub-group', label: 'Work Hub', icon: ClipboardList, children: [{ route: 'work-hub', label: 'Overview & My Tasks', icon: ClipboardList }, { route: 'task-assignment', label: 'Task Assignment', icon: ListChecks }] }, ...WORKFLOW_NAV.filter((n) => n.route === 'raw-inventory'), { route: 'follow-ups', label: 'Follow-ups', icon: BellRing }] },
  { id: 'sales', title: 'Sales & Orders', icon: Briefcase, items: SALES_NAV },
  { id: 'purchase', title: 'Purchase & Procurement', icon: ShoppingBag, items: PURCHASE_NAV },
  { id: 'accounting', title: 'Accounting', icon: BookOpen, items: ACCOUNTING_NAV },
  { id: 'flow', title: 'Workflow', icon: Workflow, items: workflowItems() },
  { id: 'dies', title: 'Die Management', icon: Cog, items: DIE_NAV },
  { id: 'reports', title: 'Reports & Masters', icon: BarChart3, items: REPORT_NAV },
  // training and SOPs: its own heading, just above Settings (the Instruction page is no longer in the menu)
  { id: 'sap', title: 'SAP', icon: GraduationCap, items: [{ route: 'sap', label: 'Training & SOP', icon: GraduationCap }] },
];

export const SETTINGS_SECTION = { id: 'settings', title: 'Settings', icon: Settings, items: [{ route: 'settings', label: 'Access Control', icon: KeyRound }, { route: 'users', label: 'Users', icon: Users }, { route: 'lists', label: 'Drop-down Lists', icon: ListOrdered }, { route: 'units', label: 'Units', icon: Ruler }] as NavItem[] };
/** every section of the menu, for the quick-go window (Ctrl+K) */
export const NAV_SECTIONS = [...SECTIONS, SETTINGS_SECTION];

const readLS = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const writeLS = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode — preference just isn't remembered */
  }
};

/** Closes a popover when clicking anywhere outside `ref`. */
function useOutside(ref: React.RefObject<HTMLElement>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close();
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [ref, open, close]);
}

export function Layout({ route, children }: { route: string; children: ReactNode }) {
  const { state } = useStore();
  const { canRead, level, canManageAccess } = useAccess();
  const [mobileOpen, setMobileOpen] = useState(false);
  useResponsiveTables();
  const [mini, setMini] = useState(() => readLS('forgeflow.sidebar') === 'mini');
  // Every menu group (and sub-group) starts CLOSED — on login and on every page refresh — and opens only when its heading is clicked.
  // Kept in memory only (not saved), so a refresh always comes back with everything collapsed.
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [theme, setTheme] = useState(() => document.documentElement.getAttribute('data-theme') ?? 'light');

  useEffect(() => {
    const side = () => toggleSidebarRef.current();
    const dark = () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
    window.addEventListener(TOGGLE_SIDEBAR, side);
    window.addEventListener(TOGGLE_THEME, dark);
    return () => {
      window.removeEventListener(TOGGLE_SIDEBAR, side);
      window.removeEventListener(TOGGLE_THEME, dark);
    };
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    writeLS('forgeflow.theme', theme);
  }, [theme]);

  // Jobs waiting at each stage (sidebar badges)
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const j of state.jobs) {
      const st = FLOW_STEPS.find((f) => f.key === j.currentStage);
      if (st && j.currentStage !== 'dispatched') c[st.route] = (c[st.route] ?? 0) + 1;
    }
    c['dispatch'] = state.dispatches.filter((d) => d.status === 'Ready for Dispatch').length;
    return c;
  }, [state]);

  // a group shows only the pages this role may open, and not at all when there are none
  const visible = (items: NavItem[]): NavItem[] =>
    items
      .map((n) => (n.children ? { ...n, children: n.children.filter((c) => canRead(ROUTE_RESOURCE[c.route])) } : n))
      .filter((n) => (n.children ? n.children.length > 0 : canRead(ROUTE_RESOURCE[n.route])));

  const leaf = (n: NavItem) => (
    <button
      key={n.route}
      className={`nav-item ${route === n.route ? 'active' : ''}`}
      title={ROUTE_KEY[n.route] ? `${n.label} (G then ${ROUTE_KEY[n.route]})` : n.label}
      onClick={(e) => {
        go(n.route);
        setMobileOpen(false);
        if (e.detail === 0) window.setTimeout(() => document.querySelector<HTMLElement>('main.content')?.focus({ preventScroll: true }), 60); // opened with the keyboard: the arrows now work on the page
      }}
    >
      <n.icon size={18} />
      <span className="lbl">{n.label}</span>
      {counts[n.route] ? <span className="nav-count">{counts[n.route]}</span> : null}
    </button>
  );

  // the side menu by keyboard: ↑ ↓ move, → opens a group (or goes into it), ← closes it (or goes to its heading), Enter opens the page, Esc goes back to the page
  const onNavKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('.nav .nav-head, .nav .nav-item')].filter((el) => el.offsetParent !== null);
    const i = all.indexOf(t);
    if (i < 0) return;
    const isGroup = t.classList.contains('nav-head') || t.classList.contains('nav-sub-head');
    const open = t.getAttribute('aria-expanded') === 'true';
    const focusAt = (n: number) => all[Math.max(0, Math.min(all.length - 1, n))]?.focus();
    if (e.key === 'ArrowDown') (e.preventDefault(), focusAt(i + 1));
    else if (e.key === 'ArrowUp') (e.preventDefault(), focusAt(i - 1));
    else if (e.key === 'Home') (e.preventDefault(), focusAt(0));
    else if (e.key === 'End') (e.preventDefault(), focusAt(all.length - 1));
    else if (e.key === 'ArrowRight' && isGroup) {
      e.preventDefault();
      if (!open) t.click();
      else focusAt(i + 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (isGroup && open) t.click();
      else {
        // go to the heading this item is under
        const parent = [...all.slice(0, i)].reverse().find((el) => (t.classList.contains('nav-sub-head') ? el.classList.contains('nav-head') : el.classList.contains('nav-head') || el.classList.contains('nav-sub-head')));
        parent?.focus();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      document.querySelector<HTMLElement>('main.content')?.focus({ preventScroll: true });
    }
  };
  const toggleSidebarRef = useRef<() => void>(() => undefined);
  const toggleSidebar = () => {
    if (window.innerWidth <= 960) return setMobileOpen(true);
    setMini((m) => {
      writeLS('forgeflow.sidebar', m ? 'full' : 'mini');
      return !m;
    });
  };
  toggleSidebarRef.current = toggleSidebar;

  return (
    <div className={`app ${mini ? 'mini' : ''}`}>
      <div className={`scrim ${mobileOpen ? 'open' : ''}`} onClick={() => setMobileOpen(false)} />
      <aside className={`sidebar ${mobileOpen ? 'open' : ''}`} onKeyDown={onNavKey}>
        <div className="brand">
          <button
            type="button"
            className="brand-btn"
            onClick={() => {
              go('dashboard');
              setMobileOpen(false);
            }}
            title="Everest Auto Forge — go to the Dashboard (G then D)"
            aria-label="Go to the Dashboard"
          >
            <img src={mini ? "/everest-icon.png" : "/everest-logo.png"} alt="Everest Auto Forge" className="brand-logo-img" />
          </button>
        </div>
        <nav className="nav">
          {[
            // pages that are Hidden for this role are not in the menu at all
            ...SECTIONS.map((sec) => ({ ...sec, items: visible(sec.items) })).filter((sec) => sec.items.length > 0),
            ...(canManageAccess ? [SETTINGS_SECTION] : []),
          ].map((sec) => {
            const isClosed = !mini && !openGroups[sec.id];
            return (
              <div className="nav-sec" key={sec.id}>
                <button
                  className={`nav-head ${isClosed ? 'closed' : ''}`}
                  onClick={() => setOpenGroups((o) => ({ ...o, [sec.id]: !o[sec.id] }))}
                  title={sec.title}
                  aria-expanded={!isClosed}
                >
                  <span className="gi">
                    <sec.icon size={18} />
                  </span>
                  <span className="t">{sec.title}</span>
                  <ChevronDown size={16} className="chev" />
                </button>
                {!isClosed && (
                  <div className="nav-children">
                    {sec.items.map((n) => {
                      if (!n.children) return leaf(n);
                      const subKey = `sub:${n.route}`;
                      const subClosed = !openGroups[subKey];
                      return (
                        <div className="nav-sub" key={n.route}>
                          <button
                            className={`nav-item nav-sub-head ${subClosed ? 'closed' : ''}`}
                            title={n.label}
                            aria-expanded={!subClosed}
                            onClick={() => setOpenGroups((o) => ({ ...o, [subKey]: !o[subKey] }))}
                          >
                            <n.icon size={18} />
                            <span className="lbl">{n.label}</span>
                            <ChevronDown size={14} className="chev" />
                          </button>
                          {!subClosed && <div className="nav-sub-children">{n.children.map(leaf)}</div>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      </aside>

      <div className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={toggleSidebar} aria-label="Toggle sidebar" title="Toggle sidebar">
            <PanelLeft size={21} />
          </button>
          <JobSearch />
          <div className="top-right">
            <button className="round-btn" onClick={() => window.dispatchEvent(new Event(OPEN_HELP))} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">
              <Keyboard size={18} />
            </button>
            <NotificationBell />
            <ActionBell />
            <button
              className="round-btn"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label="Toggle dark mode"
            >
              {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            {WRITABLE_PAGES.has(ROUTE_RESOURCE[route]) && level(ROUTE_RESOURCE[route]) === 'read' && (
              <span className="view-only" title="You can look at this page but not change anything on it">
                <Eye size={14} /> View only
              </span>
            )}
            <UserCard />
          </div>
        </header>
        <main className="content" tabIndex={-1}>
          {children}
        </main>
      </div>

    </div>
  );
}

/** Bell with every job that is waiting for an operator — one click opens the right form. */
function ActionBell() {
  const { state, openAction } = useStore();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useOutside(ref, open, () => setOpen(false));
  const steps = useMemo(() => pendingSteps(state), [state]);
  const { due } = useFollowups();
  const jwo = useJobWorkOut();
  const total = steps.length + due.length + jwo.due.length;

  return (
    <div className="rel" ref={ref}>
      <button className="round-btn" onClick={() => setOpen((o) => !o)} aria-label="Pending actions" title="Pending actions">
        <Bell size={18} />
        {total > 0 && <span className="ping">{total}</span>}
      </button>
      {open && (
        <div className="pop">
          <div className="pop-head">
            <b>Pending actions</b>
            <div>{total ? [steps.length ? `${steps.length === 1 ? '1 job is' : `${steps.length} jobs are`} waiting for the next step` : '', due.length ? `${due.length} follow-up${due.length === 1 ? '' : 's'} due` : '', jwo.due.length ? `${jwo.due.length} job work out ${jwo.due.length === 1 ? 'is' : 'are'} due` : ''].filter(Boolean).join(' · ') : 'All jobs are up to date'}</div>
          </div>
          <div className="pop-list">
            {due.slice(0, 6).map((f) => (
              <button key={f.key} className="pop-item" onClick={() => { setOpen(false); go(f.route); }}>
                <span className="ic"><BellRing size={17} /></span>
                <span>
                  <span className="tt"><span className="mono">{f.ref}</span> · {f.what}</span>
                  <div className="ss">{f.party ? `${f.party} · ` : ''}{dueText(f.due)}</div>
                </span>
                <span className="go">Open →</span>
              </button>
            ))}
            {jwo.due.slice(0, 6).map((j) => (
              <button key={`jwo-${j.id}`} className="pop-item" onClick={() => { setOpen(false); go('job-work-out'); }}>
                <span className="ic"><Send size={17} /></span>
                <span>
                  <span className="tt"><span className="mono">{j.outNo}</span> · {j.item}</span>
                  <div className="ss">Job work out · {dueLabel(daysLeft(j) ?? 0)}</div>
                </span>
                <span className="go">Open →</span>
              </button>
            ))}
            {due.length > 0 && (
              <button className="pop-item" onClick={() => { setOpen(false); go('follow-ups'); }}>
                <span className="ic"><ClipboardList size={17} /></span>
                <span><span className="tt">See all follow-ups</span></span>
                <span className="go">Open →</span>
              </button>
            )}
            {steps.map((n) => {
              const I = FLOW_STEPS.find((f) => f.key === n.stageKey)?.icon ?? ClipboardList;
              return (
                <button
                  key={n.jobNo}
                  className="pop-item"
                  onClick={() => {
                    setOpen(false);
                    if (n.action) openAction(n.action);
                    else if (n.route) go(n.route);
                  }}
                >
                  <span className="ic">
                    <I size={17} />
                  </span>
                  <span>
                    <span className="tt">
                      <span className="mono">{n.jobNo}</span> · {n.label}
                    </span>
                    <div className="ss">{n.detail}</div>
                  </span>
                  <span className="go">Open →</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function JobSearch() {
  const { state, openTrace } = useStore();
  const [q, setQ] = useState('');
  const [focus, setFocus] = useState(false);
  const [hl, setHl] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  const results = useMemo(() => {
    const n = q.trim().toLowerCase();
    if (!n) return state.jobs.slice(-6).reverse();
    return state.jobs
      .filter((j) => {
        const p = state.products.find((x) => x.id === j.productId);
        return [j.jobNo, p?.name, searchable(j.customer)].some((f) => f?.toLowerCase().includes(n));
      })
      .slice(0, 8);
  }, [q, state]);

  const pick = (jobNo: string) => {
    openTrace(jobNo);
    setQ('');
    setFocus(false);
    ref.current?.blur();
  };

  return (
    <div className="top-search">
      <Search size={17} />
      <input
        ref={ref}
        placeholder="Search or trace a job — e.g. EAF-2026-0001"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setHl(0);
        }}
        onFocus={() => setFocus(true)}
        onBlur={() => setTimeout(() => setFocus(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setHl((h) => Math.min(h + 1, results.length - 1));
          if (e.key === 'ArrowUp') setHl((h) => Math.max(h - 1, 0));
          if (e.key === 'Enter' && results[hl]) pick(results[hl].jobNo);
        }}
      />
      {focus && (
        <div className="search-pop">
          {results.length === 0 && <div className="muted" style={{ padding: 10 }}>No matching jobs</div>}
          {results.map((j, i) => {
            const s = jobSummary(state, j.jobNo);
            return (
              <button key={j.jobNo} className={i === hl ? 'hl' : ''} onMouseDown={() => pick(j.jobNo)}>
                <ClipboardList size={15} className="muted" />
                <span>
                  <span className="mono strong">{j.jobNo}</span>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {s.product.name} · {STAGE_LABEL[j.currentStage]}
                  </div>
                </span>
                <span style={{ marginLeft: 'auto' }}>
                  <Badge status={s.status} />
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** The signed-in user (from the login) and the way out. */
function UserCard() {
  const { user, logout } = useAccess();
  if (!user) return null;
  const words = user.name.split(/[s/]+/).filter(Boolean);
  const initials = (words.length > 1 ? words[0][0] + words[1][0] : user.name.slice(0, 2)).toUpperCase();
  return (
    <>
      <div className="user" title={user.email}>
        <div className="avatar">{initials}</div>
        <div className="meta">
          <div className="name">{user.name}</div>
          <div className="role">{user.email}</div>
        </div>
      </div>
      <button className="round-btn" onClick={logout} title="Sign out" aria-label="Sign out">
        <LogOut size={17} />
      </button>
    </>
  );
}
