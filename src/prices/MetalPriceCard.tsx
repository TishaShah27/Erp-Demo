import { useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, FileUp, History, Trash2, TrendingUp } from 'lucide-react';
import { currentUserName, useAccess } from '../auth/access';
import { Confirm, Field, Modal } from '../components/ui';
import { fmtDate, todayISO } from '../components/format';
import { usePaged } from '../components/Pager';
import { useStore } from '../store/StoreContext';
import { ListButtons } from '../export/docOutput';
import { FORM_FORMATS } from '../export/xlsxSheet';
import { pdfToText } from './pdf';
import { daysOld, deletePrice, parseCircular, savePrices, useMetalPrices, type MetalPrice, type PriceRow } from './service';

const inr = (v: number, d = 0) => '₹ ' + v.toLocaleString('en-IN', { maximumFractionDigits: d });

/**
 * Dashboard card: every grade of NALCO's latest price circular in one list — grade, what it is, the basic ex-works price per tonne, and how it
 * moved from the price before. The title says which date the prices are effective from and turns amber when the circular is old, so an old price
 * is never shown as current. Click the card for the full table and, for the Director / Plant Head, to enter a new circular.
 */
export function MetalPriceCard() {
  const p = useMetalPrices();
  const [open, setOpen] = useState(false);
  const [hist, setHist] = useState(false);
  const age = p.date ? daysOld(p.date) : null;
  const stale = age !== null && age > 14;

  return (
    <>
      <div className={`kpi kpi-wide np-card tone-${stale ? 'amber' : 'teal'}`}>
        <div className="np-head">
          <span className="kpi-icon">
            <TrendingUp size={20} />
          </span>
          <div className="np-title">
            <div className="kpi-label" style={{ marginTop: 0 }}>NALCO Aluminium Prices</div>
            <div className="kpi-hint" style={{ marginTop: 2 }}>
              {p.date ? `Basic ex-works · ₹ per MT · w.e.f ${fmtDate(p.date)}${age !== null && age > 0 ? ` (${age} day${age === 1 ? '' : 's'} ago)` : ''}` : p.error ? 'Not set up — run migrations 75 and 76' : p.loaded ? 'No prices entered yet' : 'Loading…'}
            </div>
          </div>
          {stale && <span className="chip chip-wait">check for a new circular</span>}
          {p.items.length > 0 && (
            <button className="btn btn-sm btn-subtle" onClick={() => setHist(true)} title="Date-wise NALCO prices">
              <History size={14} /> History
            </button>
          )}
          <button className="btn btn-sm btn-subtle" onClick={() => setOpen(true)}>
            {p.grades.length ? 'All / update' : 'Enter prices'}
          </button>
        </div>
        {p.grades.length > 0 && (
          <div className="np-list" role="table" aria-label="NALCO aluminium prices">
            {p.grades.map(({ now, before }) => {
              const diff = before ? now.pricePerMt - before.pricePerMt : 0;
              return (
                <div className="np-row" role="row" key={now.grade} title={`${now.description || now.grade} — ${inr(now.pricePerMt / 1000, 2)} per kg${now.effectiveDate !== p.date ? ` (from ${fmtDate(now.effectiveDate)})` : ''}`}>
                  <b className="mono">{now.grade}</b>
                  <span className="np-desc">{now.description.replace(/^Aluminium /i, '')}</span>
                  <span className="np-price">{now.pricePerMt.toLocaleString('en-IN')}</span>
                  <span className={`np-diff ${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}`}>
                    {diff > 0 ? <ArrowUpRight size={12} /> : diff < 0 ? <ArrowDownRight size={12} /> : null}
                    {diff !== 0 ? Math.abs(diff).toLocaleString('en-IN') : ''}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
      {hist && <HistoryModal items={p.items} onClose={() => setHist(false)} />}
      {open && <PriceModal items={p.items} error={p.error} onClose={() => setOpen(false)} onChanged={p.reload} />}
    </>
  );
}

// ------------------------------------------------------------------------------------------------ history
/** the date-wise price of one grade: which price was in force from which date, and how it moved — to check an old quotation, sale or inspection */
function HistoryModal({ items, onClose }: { items: MetalPrice[]; onClose: () => void }) {
  const grades = useMemo(() => {
    const m = new Map<string, string>();
    for (const i of items) if (!m.has(i.grade)) m.set(i.grade, i.description);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [items]);
  const [grade, setGrade] = useState(grades.find(([g]) => g === 'IE07')?.[0] ?? grades[0]?.[0] ?? '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const all = useMemo(() => items.filter((i) => i.grade === grade).sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate)), [items, grade]);
  const rows = all.filter((r) => (!from || r.effectiveDate >= from) && (!to || r.effectiveDate <= to)).map((r) => {
    const before = all.find((x) => x.effectiveDate < r.effectiveDate);
    const diff = before ? r.pricePerMt - before.pricePerMt : null;
    return { r, diff, pct: before && before.pricePerMt ? (diff! / before.pricePerMt) * 100 : null };
  });
  const pg = usePaged(rows, [grade, from, to], 12);
  const prices = rows.map((x) => x.r.pricePerMt);
  return (
    <Modal open onClose={onClose} size="lg" icon={History} title="NALCO price history" subtitle="The basic price in force from each date, newest first" footer={
      <>
        {rows.length > 0 && (
          <ListButtons doc={() => ({
            filename: `NALCO-${grade}-price-history`,
            title: `NALCO Price History — ${grade}`,
            form: FORM_FORMATS.report,
            info: [[`Grade :- ${grade}`, `Description :- ${grades.find(([g]) => g === grade)?.[1] ?? ''}`]],
            cols: [{ label: 'Effective from', key: 'date', kind: 'date' }, { label: '₹ per MT', key: 'mt', kind: 'num' }, { label: '₹ per kg', key: 'kg', kind: 'num' }, { label: 'Change (₹/MT)', key: 'diff', kind: 'num' }, { label: 'Change %', key: 'pct', kind: 'num' }, { label: 'Source', key: 'src', width: 22 }],
            rows: rows.map((x) => ({ date: x.r.effectiveDate, mt: x.r.pricePerMt, kg: Math.round(x.r.pricePerMt) / 1000, diff: x.diff ?? '', pct: x.pct == null ? '' : Math.round(x.pct * 100) / 100, src: x.r.source })),
          })} />
        )}
        <button className="btn" onClick={onClose}>Close</button>
      </>
    }>
      <div className="form-grid three" style={{ marginBottom: 12 }}>
        <Field label="Grade">
          <select value={grade} onChange={(e) => setGrade(e.target.value)}>
            {grades.map(([g, d]) => <option key={g} value={g}>{g}{d ? ` — ${d.replace(/^Aluminium /i, '')}` : ''}</option>)}
          </select>
        </Field>
        <Field label="From"><input className="input" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><input className="input" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      {rows.length === 0 ? (
        <div className="muted">No price saved for this grade in these dates.</div>
      ) : (
        <>
          <div className="muted text-sm" style={{ marginBottom: 8 }}>
            {rows.length} price{rows.length === 1 ? '' : 's'} · lowest {Math.min(...prices).toLocaleString('en-IN')} · highest {Math.max(...prices).toLocaleString('en-IN')} (₹ per MT)
          </div>
          <table className="tbl compact">
            <thead><tr><th>Effective from</th><th className="r">₹ per MT</th><th className="r">₹ per kg</th><th className="r">Change</th><th className="r">%</th><th>Entered by</th></tr></thead>
            <tbody>
              {pg.rows.map(({ r, diff, pct }) => (
                <tr key={r.id}>
                  <td className="strong nowrap">{fmtDate(r.effectiveDate)}</td>
                  <td className="r num">{r.pricePerMt.toLocaleString('en-IN')}</td>
                  <td className="r num">{(r.pricePerMt / 1000).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                  <td className="r">{diff === null ? <span className="muted">first</span> : diff === 0 ? <span className="muted">no change</span> : <span className={diff > 0 ? 'loss' : 'good'}>{diff > 0 ? '▲' : '▼'} {Math.abs(diff).toLocaleString('en-IN')}</span>}</td>
                  <td className="r num">{pct == null || diff === 0 ? '' : `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`}</td>
                  <td>{r.createdBy || '—'}<div className="sub">{r.source}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
          {pg.pager}
        </>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ table + entry
function PriceModal({ items, error, onClose, onChanged }: { items: MetalPrice[]; error: string; onClose: () => void; onChanged: () => Promise<void> }) {
  const { canManageAccess } = useAccess();
  const { toast } = useStore();
  const [paste, setPaste] = useState('');
  const [date, setDate] = useState(todayISO());
  const [source, setSource] = useState('NALCO price circular');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const [del, setDel] = useState<MetalPrice | null>(null);
  const dates = useMemo(() => [...new Set(items.map((i) => i.effectiveDate))], [items]);
  const [shown, setShown] = useState('');
  const showDate = shown && dates.includes(shown) ? shown : dates[0] ?? '';
  const rows = items.filter((i) => i.effectiveDate === showDate);
  const pg = usePaged(rows, showDate);

  const parsed = useMemo(() => parseCircular(paste), [paste]);
  const onPaste = (text: string) => {
    setPaste(text);
    const r = parseCircular(text);
    if (r.effective) setDate(r.effective); // the "w.e.f 10.12.2026" of the circular
  };
  /** the circular as a PDF file: its text goes into the same box as a paste, so it is read and checked the same way */
  const readPdf = async (file: File) => {
    setReading(true);
    setPdfError('');
    try {
      onPaste(await pdfToText(file));
    } catch (e) {
      setPdfError(e instanceof Error ? e.message : String(e));
    } finally {
      setReading(false);
    }
  };
  const prev = (r: MetalPrice) => items.find((x) => x.grade === r.grade && x.effectiveDate < r.effectiveDate);
  const validDate = !!date && date <= todayISO();

  const run = async (fn: () => Promise<unknown>, done: string) => {
    if (busy) return false;
    setBusy(true);
    try {
      await fn();
      await onChanged();
      toast({ kind: 'success', title: done });
      return true;
    } catch (e) {
      toast({ kind: 'error', title: 'Could not save', message: e instanceof Error ? e.message : String(e) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open dialog size="lg" icon={TrendingUp} title="NALCO aluminium prices" subtitle="Basic price ex-works, ₹ per MT — as in NALCO's price circular." onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
      {error && <div className="callout warn" style={{ marginBottom: 12 }}>{error}</div>}

      {canManageAccess && !error && (
        <div style={{ marginBottom: 18 }}>
          <div className="section-label">Enter a new circular</div>
          <div className="np-upload">
            <label className={`btn btn-subtle ${reading ? 'disabled' : ''}`}>
              <FileUp size={15} /> {reading ? 'Reading the PDF…' : 'Upload the circular (PDF)'}
              <input type="file" accept="application/pdf,.pdf" hidden disabled={reading} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void readPdf(f); }} />
            </label>
            <span className="muted text-sm">or paste the rows below. Either way you check the prices before they are saved.</span>
          </div>
          {pdfError && <div className="callout warn" style={{ margin: '8px 0' }}>{pdfError}</div>}
          <Field label="Paste the table" hint="Copy the rows from the circular (PDF or Excel) and paste them here — one line per grade, e.g. “11 ALUMINIUM INGOT IE07 323650”.">
            <textarea rows={5} value={paste} onChange={(e) => onPaste(e.target.value)} placeholder={'1\tALUMINIUM ALLOY INGOT\tIA10\t325950\n11\tALUMINIUM INGOT\tIE07\t323650'} />
          </Field>
          {paste.trim() !== '' && (
            <>
              <div className="form-grid three" style={{ marginTop: 8 }}>
                <Field label="Effective from (w.e.f)" required error={!validDate ? 'Enter a date that is not in the future' : null}><input className="input" type="date" max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
                <Field label="Source"><input className="input" value={source} onChange={(e) => setSource(e.target.value)} /></Field>
              </div>
              {parsed.rows.length === 0 ? (
                <div className="callout warn" style={{ marginTop: 8 }}>No grade and price could be read from this text. Each line needs a grade code such as IE07 and the price.</div>
              ) : (
                <>
                  <div className="muted text-sm" style={{ margin: '8px 0 4px' }}>
                    {parsed.rows.length} grade{parsed.rows.length === 1 ? '' : 's'} read{parsed.skipped ? ` · ${parsed.skipped} line${parsed.skipped === 1 ? '' : 's'} could not be read and ${parsed.skipped === 1 ? 'is' : 'are'} left out` : ''}. Check them, then save.
                  </div>
                  <div style={{ maxHeight: 170, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 10 }}>
                    <table className="tbl compact">
                      <thead><tr><th>Grade</th><th>Description</th><th className="r">₹ per MT</th></tr></thead>
                      <tbody>
                        {parsed.rows.map((r: PriceRow) => (
                          <tr key={r.grade}><td className="mono strong">{r.grade}</td><td>{r.description || '—'}</td><td className="r">{r.pricePerMt.toLocaleString('en-IN')}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <button className="btn btn-primary" style={{ marginTop: 10 }} disabled={!validDate || busy} onClick={async () => { if (await run(() => savePrices(date, source, parsed.rows, currentUserName()), `${parsed.rows.length} prices saved`)) { setPaste(''); setShown(date); } }}>
                    Save {parsed.rows.length} price{parsed.rows.length === 1 ? '' : 's'}
                  </button>
                  <span className="muted text-sm" style={{ marginLeft: 10 }}>A grade already saved for the same date is replaced.</span>
                </>
              )}
            </>
          )}
        </div>
      )}

      <div className="section-label" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        Prices from
        <select value={showDate} onChange={(e) => setShown(e.target.value)} style={{ width: 'auto' }} aria-label="Circular date">
          {dates.map((d) => <option key={d} value={d}>{fmtDate(d)}</option>)}
        </select>
      </div>
      {rows.length === 0 ? (
        <div className="muted">No price entered yet.</div>
      ) : (
        <>
          <table className="tbl compact">
            <thead>
              <tr><th>Grade</th><th>Description</th><th className="r">₹ per MT</th><th className="r">₹ per kg</th><th className="r">Change</th><th>Entered by</th>{canManageAccess && <th />}</tr>
            </thead>
            <tbody>
              {pg.rows.map((x) => {
                const b = prev(x);
                const diff = b ? x.pricePerMt - b.pricePerMt : null;
                return (
                  <tr key={x.id}>
                    <td className="mono strong">{x.grade}</td>
                    <td>{x.description || '—'}</td>
                    <td className="r">{x.pricePerMt.toLocaleString('en-IN')}</td>
                    <td className="r">{(x.pricePerMt / 1000).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td className="r">{diff === null ? <span className="muted">—</span> : diff === 0 ? <span className="muted">no change</span> : <span className={diff > 0 ? 'loss' : 'good'}>{diff > 0 ? '▲' : '▼'} {Math.abs(diff).toLocaleString('en-IN')}</span>}</td>
                    <td>{x.createdBy || '—'}<div className="sub">{x.source}</div></td>
                    {canManageAccess && <td className="r"><button className="icon-btn danger" title="Delete this price" aria-label={`Delete ${x.grade}`} onClick={() => setDel(x)}><Trash2 size={15} /></button></td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {pg.pager}
        </>
      )}
      <Confirm open={!!del} title="Delete price" tone="danger" confirmLabel="Delete" message={<>Delete the {del?.grade} price of {del ? del.pricePerMt.toLocaleString('en-IN') : ''} per MT from {del ? fmtDate(del.effectiveDate) : ''}?</>} onClose={() => setDel(null)} onConfirm={() => { const d = del!; setDel(null); void run(() => deletePrice(d.id), 'Price deleted'); }} />
    </Modal>
  );
}
