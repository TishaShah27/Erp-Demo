// One definition, two outputs. A document is described once as a SheetSpec (src/export/xlsxSheet.ts: the company form layout — logo,
// form number, title, detail lines, tables, notes, Checked By / Reviewed By); the Excel sheet is written from it, and the PDF (the print
// dialog → "Save as PDF") is drawn from the SAME description, so the two always carry the same content.
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, FileSpreadsheet, FileText } from 'lucide-react';
import { currentUserName } from '../auth/access';
import { printHtml } from '../components/printHtml';
import { ROUTE_CARD_CSS } from '../components/routeCard';
import { useStore } from '../store/StoreContext';
import { dmy, esc, PO_UFLOW_CSS } from '../sales/print';
import { downloadFormSheet, type SheetBlock, type SheetSpec, type SheetValue } from './xlsxSheet';

// ---------------------------------------------------------------- PDF from the same description
export const SPEC_CSS = `
.sp{font-size:11px}
.sp table{width:100%;border-collapse:collapse;table-layout:fixed}
.sp .sp-info td{padding:4px 8px;text-align:left;vertical-align:top;font-size:11.5px;overflow-wrap:anywhere;word-break:break-word}
.sp .sp-info .k{display:block;font-size:9px;font-weight:700;color:#4b5b73;text-transform:uppercase;letter-spacing:.04em;line-height:1.3}
.sp .sp-info .v{display:block;font-size:11.5px;font-weight:600;color:#12338f;line-height:1.35;min-height:1.35em}
.sp .hd td{overflow-wrap:anywhere}
.sp .sp-tbl th,.sp .sp-tbl td{border:1px solid #14284b;padding:4px 5px;vertical-align:middle;line-height:1.25;word-break:break-word}
.sp .sp-tbl th{font-weight:700;background:#eaf0f7;text-align:center}
.sp .sp-tbl tr.b td{font-weight:700;background:#f6f8fb}
.sp .sp-h{font-weight:700;padding:6px 8px;background:#f1f5f9;border:1px solid #14284b;border-bottom:0;margin-top:10px}
.sp .sp-note{border:1px solid #14284b;padding:6px 8px;margin-top:6px;font-size:11px;white-space:pre-wrap}
.sp .sp-sign td{border:1px solid #14284b;padding:10px 8px;font-weight:700;height:38px;vertical-align:bottom}
.sp .sp-foot{margin-top:6px;font-size:9.5px;color:#555;display:flex;justify-content:space-between}
`;

const money = (v: SheetValue) => {
  if (v == null || v === '') return '';
  if (typeof v === 'number') return Number.isInteger(v) ? v.toLocaleString('en-IN') : v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  return String(v);
};

// one <col> per header, as wide as the sheet columns it spans (so the cells need no colspan of their own)
function blockHtml(b: SheetBlock, widths: number[]) {
  const spans = b.spans ?? Array(b.headers.length).fill(1);
  const total = widths.reduce((t, w) => t + w, 0);
  let at = 0;
  const cols = spans.map((sp) => {
    const w = widths.slice(at, at + sp).reduce((t, x) => t + x, 0);
    at += sp;
    return `<col style="width:${((w / total) * 100).toFixed(2)}%"/>`;
  });
  const al = (i: number, v: SheetValue) => b.align?.[i] ?? (typeof v === 'number' ? 'right' : 'left');
  return `${b.heading ? `<div class="sp-h">${esc(b.heading)}</div>` : ''}<table class="sp-tbl"><colgroup>${cols.join('')}</colgroup>
  <thead><tr>${b.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
  <tbody>${b.rows.map((r) => `<tr class="${r.bold ? 'b' : ''}">${b.headers.map((_, i) => `<td style="text-align:${al(i, r.cells[i])};white-space:pre-line">${esc(money(r.cells[i]))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

export function specHtml(spec: SheetSpec) {
  const info = (spec.info ?? [])
    .map((line) => {
      const parts = line.filter(Boolean);
      // "Label :- value": the label on its own small line above the value, so a long value wraps under it and never runs into the
      // next cell (on a narrow page — e.g. printed from the phone — the two used to break into each other)
      const cell = (p: string) => {
        const at = p.indexOf(' :- ');
        if (at < 0) return `<span class="v">${esc(p)}</span>`;
        const v = p.slice(at + 4).trim();
        return `<span class="k">${esc(p.slice(0, at))}</span><span class="v">${v ? esc(v) : '&nbsp;'}</span>`;
      };
      return parts.length ? `<tr>${parts.map((p) => `<td colspan="${Math.floor(12 / parts.length)}">${cell(p)}</td>`).join('')}</tr>` : '';
    })
    .join('');
  return `<div class="rc sd sp">
  <table class="hd">
    <tr><td style="width:34%"><div class="brand"><img class="logo-img" src="/everest-logo.png" alt="Everest Auto Forge"/></div></td>
        <td class="ttl">${esc(spec.title.toUpperCase())}</td>
        <td class="fm" style="width:24%">Form No. : ${esc(spec.form.formNo)}<br/>Rev. No. &amp; Date : ${esc(spec.form.revision)}</td></tr>
  </table>
  ${info ? `<table class="sp-info"><colgroup>${Array.from({ length: 12 }, () => '<col/>').join('')}</colgroup>${info}</table>` : ''}
  ${spec.blocks.map((b) => blockHtml(b, spec.widths)).join('')}
  ${(spec.notes ?? []).map((n) => `<div class="sp-note">${esc(n)}</div>`).join('')}
  <table class="sp-sign" style="margin-top:10px"><tr><td>Checked By : ${esc(spec.checkedBy)}</td><td>Reviewed By : ${esc(spec.reviewedBy ?? '')}</td></tr></table>
  <div class="sp-foot"><span>Everest Auto Forge Pvt. Ltd.</span><span>${esc(spec.title)} · printed ${dmy(new Date().toISOString())}</span></div>
</div>`;
}

/** the same description drawn like the Purchase Order: logo + dark title card, one boxed block of details, a ruled table, notes, the signatures */
export const PO_SPEC_CSS = `${PO_UFLOW_CSS}
.pos-kv{display:grid;grid-template-columns:repeat(3,1fr);gap:8px 18px}
.pos-kv .k{display:block;font-size:9px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:.04em}
.pos-kv .v{display:block;font-size:11.5px;font-weight:700;color:#0f172a;min-height:1.3em;overflow-wrap:anywhere}
.pos-tbl.dense th,.pos-tbl.dense td{font-size:9px!important;padding:5px 4px!important}
.pos-note{margin-top:10px}
`;

export function poSpecHtml(spec: SheetSpec) {
  const pairs = (spec.info ?? []).flat().filter(Boolean).map((p) => {
    const at = p.indexOf(' :- ');
    return at < 0 ? ['', p] : [p.slice(0, at), p.slice(at + 4).trim()];
  });
  const table = (b: SheetBlock) => {
    const spans = b.spans ?? Array(b.headers.length).fill(1);
    const widths = spec.widths;
    const total = widths.reduce((t, w) => t + w, 0);
    let at = 0;
    const cols = spans.map((sp) => {
      const w = widths.slice(at, at + sp).reduce((t, x) => t + x, 0);
      at += sp;
      return `<col style="width:${((w / total) * 100).toFixed(2)}%"/>`;
    });
    const al = (i: number, v: SheetValue) => b.align?.[i] ?? (typeof v === 'number' ? 'right' : 'left');
    return `${b.heading ? `<div class="po-addr-head" style="margin-top:12px">${esc(b.heading)}</div>` : ''}<table class="po-items-table pos-tbl ${b.headers.length > 7 ? 'dense' : ''}"><colgroup>${cols.join('')}</colgroup>
    <thead><tr>${b.headers.map((h) => `<th style="text-align:center">${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${b.rows.map((r) => `<tr>${b.headers.map((_, i) => `<td style="text-align:${al(i, r.cells[i])};${r.bold ? 'font-weight:800;' : ''}white-space:pre-line">${esc(money(r.cells[i]))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  };
  return `<div class="po-doc">
  <table class="po-top-table"><tr>
    <td style="width:62%"><div class="po-header-left"><img src="/everest-logo.png" alt="Everest Auto Forge" class="po-logo" /></div></td>
    <td><div class="po-meta-card"><div class="po-meta-title">${esc(spec.title.toUpperCase())}</div>
      <table class="po-meta-table">
        <tr><td class="po-meta-label">Form No.</td><td class="po-meta-val">${esc(spec.form.formNo)}</td></tr>
        <tr><td class="po-meta-label">Rev. No. &amp; Dt.</td><td class="po-meta-val">${esc(spec.form.revision)}</td></tr>
        <tr><td class="po-meta-label">Printed</td><td class="po-meta-val">${dmy(new Date().toISOString())}</td></tr>
      </table></div></td>
  </tr></table>
  ${pairs.length ? `<div class="po-addr-box" style="margin:6px 0 14px"><div class="po-addr-head">DETAILS</div><div class="po-addr-body"><div class="pos-kv">${pairs.map(([k, v]) => `<div>${k ? `<span class="k">${esc(k)}</span>` : ''}<span class="v">${v ? esc(v) : '&nbsp;'}</span></div>`).join('')}</div></div></div>` : ''}
  ${spec.blocks.map(table).join('')}
  ${(spec.notes ?? []).map((n) => `<div class="po-terms-box pos-note"><div style="font-size:11px;color:#334155;white-space:pre-wrap">${esc(n)}</div></div>`).join('')}
  <div class="po-sig-sec"><table class="po-sig-table"><tr>
    <td><div class="po-sig-space"><div class="po-sig-name">${esc(spec.checkedBy)}</div></div><div class="po-sig-line">Checked by</div></td>
    <td><div class="po-sig-space"><div class="po-sig-name">${esc(spec.reviewedBy ?? '')}</div></div><div class="po-sig-line">Reviewed by</div></td>
  </tr></table></div>
  <div class="po-foot-meta"><span>${esc(spec.title)} · ${esc(spec.form.formNo)}</span><span>Everest Auto Forge Pvt. Ltd.</span></div>
</div>`;
}

export const printSpec = (spec: SheetSpec) =>
  spec.layout === 'po' ? printHtml(spec.title, poSpecHtml(spec), PO_SPEC_CSS) : printHtml(spec.title, specHtml(spec), ROUTE_CARD_CSS + SPEC_CSS);

// ---------------------------------------------------------------- the buttons
type Build = (user: string) => SheetSpec | Promise<SheetSpec>;

/** Excel + PDF for one document. `compact` gives two small icons for a table row. */
export function DocButtons({ build, compact = false, only }: { build: Build; compact?: boolean; only?: 'excel' | 'pdf' }) {
  const { toast } = useStore();
  const [busy, setBusy] = useState(false);
  const go = async (kind: 'excel' | 'pdf') => {
    if (busy) return; // a second push while it is being made does nothing
    setBusy(true);
    try {
      const spec = await build(currentUserName());
      if (kind === 'excel') await downloadFormSheet(spec);
      else printSpec(spec);
    } catch (e) {
      toast({ kind: 'error', title: kind === 'excel' ? 'Could not create the Excel sheet' : 'Could not create the PDF', message: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  const btn = (kind: 'excel' | 'pdf') =>
    compact ? (
      <button key={kind} className="icon-btn" disabled={busy} title={kind === 'excel' ? 'Download Excel' : 'Download PDF'} aria-label={kind === 'excel' ? 'Download Excel' : 'Download PDF'} onClick={(e) => { e.stopPropagation(); void go(kind); }}>
        {kind === 'excel' ? <FileSpreadsheet size={16} /> : <FileText size={16} />}
      </button>
    ) : (
      <button key={kind} className="btn btn-subtle" disabled={busy} onClick={() => void go(kind)}>
        {kind === 'excel' ? <FileSpreadsheet size={15} /> : <FileText size={15} />} {kind === 'excel' ? 'Excel' : 'PDF'}
      </button>
    );
  return <>{(!only || only === 'excel') && btn('excel')}{(!only || only === 'pdf') && btn('pdf')}</>;
}

// ---------------------------------------------------------------- a table (a list page) as a document
export interface ListCol {
  label: string;
  key: string;
  kind?: 'text' | 'num' | 'money' | 'date';
  /** characters wide in the sheet */
  width?: number;
}
export interface ListDoc {
  filename: string;
  title: string;
  form: SheetSpec['form'];
  cols: ListCol[];
  rows: Record<string, unknown>[];
  info?: string[][];
  notes?: string[];
  /** a bold last row with the sums of these keys */
  totals?: string[];
  /** 'po' = print the PDF in the Purchase Order layout */
  layout?: 'po';
}

const val = (v: unknown, kind?: string): SheetValue => {
  if (v == null || v === '') return null;
  if (kind === 'num' || kind === 'money') {
    const x = Number(v);
    return Number.isNaN(x) ? String(v) : Math.round(x * 1000) / 1000;
  }
  if (kind === 'date') return String(v).slice(0, 10).split('-').reverse().join('-');
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return String(v);
};

/** a list page → the same SheetSpec (so the same Excel layout and the same PDF) */
export function listSpec(d: ListDoc, user: string): SheetSpec {
  const rows = d.rows.map((r, i) => ({ cells: [i + 1, ...d.cols.map((c) => val(r[c.key], c.kind))] as SheetValue[] }));
  if (d.totals?.length) rows.push({ cells: ['', 'Total', ...d.cols.slice(1).map((c) => (d.totals!.includes(c.key) ? d.rows.reduce((t, r) => t + (Number(r[c.key]) || 0), 0) : null))] as SheetValue[], bold: true } as never);
  return {
    filename: d.filename,
    sheet: d.title,
    form: d.form,
    title: d.title,
    info: [[`Report :- ${d.title}`, `Date :- ${dmy(new Date().toISOString())}`, `Rows :- ${d.rows.length}`], ...(d.info ?? [])],
    widths: [7, ...d.cols.map((c) => c.width ?? Math.max(12, Math.min(34, c.label.length + 4)))],
    blocks: [{ headers: ['Sr. No.', ...d.cols.map((c) => c.label)], align: ['center', ...d.cols.map((c) => (c.kind === 'num' || c.kind === 'money' ? ('right' as const) : ('left' as const)))], rows }],
    notes: d.notes,
    layout: d.layout,
    checkedBy: user,
  };
}

/** Excel + PDF of a list page (the rows as they are filtered on screen) */
export function ListButtons({ doc, compact }: { doc: () => ListDoc; compact?: boolean }) {
  return <DocButtons compact={compact} build={(u) => listSpec(doc(), u)} />;
}

export interface DocChoice {
  label: string;
  kind: 'excel' | 'pdf';
  build: Build;
}

/**
 * One button that opens a short list of downloads (for example "Detailed — PDF", "Summary — Excel"). The list is placed on the screen itself, so a
 * table that scrolls does not cut it off.
 */
export function DocMenu({ choices, title = 'Download', compact = true, label = 'Download' }: { choices: DocChoice[]; title?: string; compact?: boolean; label?: string }) {
  const { toast } = useStore();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    const down = (e: MouseEvent) => !(e.target as HTMLElement).closest?.('.doc-menu') && !btn.current?.contains(e.target as Node) && close();
    window.addEventListener('keydown', key);
    window.addEventListener('mousedown', down);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('mousedown', down);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [at]);

  const run = async (c: DocChoice) => {
    setAt(null);
    if (busy) return;
    setBusy(true);
    try {
      const spec = await c.build(currentUserName());
      if (c.kind === 'excel') await downloadFormSheet(spec);
      else printSpec(spec);
    } catch (e) {
      toast({ kind: 'error', title: c.kind === 'excel' ? 'Could not create the Excel sheet' : 'Could not create the PDF', message: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        ref={btn}
        className={compact ? 'icon-btn' : 'btn btn-subtle'}
        disabled={busy}
        title={title}
        aria-label={title}
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={(e) => {
          e.stopPropagation();
          const r = e.currentTarget.getBoundingClientRect();
          setAt(at ? null : { x: Math.max(8, Math.min(window.innerWidth - 232, r.right - 224)), y: r.bottom + 4 });
        }}
      >
        <FileText size={16} />
        {!compact && <> {label}</>}
        {!compact && <ChevronDown size={13} />}
      </button>
      {at && (
        <div className="doc-menu" role="menu" style={{ left: at.x, top: at.y }}>
          {choices.map((c) => (
            <button key={c.label} role="menuitem" className="doc-menu-item" onClick={() => void run(c)}>
              {c.kind === 'excel' ? <FileSpreadsheet size={15} /> : <FileText size={15} />} {c.label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
