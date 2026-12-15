import { useMemo, useState } from 'react';
import { FileSpreadsheet, FileText, Plus, Trash2, Wand2 } from 'lucide-react';
import { currentUserName } from '../auth/access';
import { Field, Modal } from '../components/ui';
import { fmtDate } from '../components/format';
import { printHtml } from '../components/printHtml';
import { ROUTE_CARD_CSS } from '../components/routeCard';
import { SPEC_CSS, specHtml } from '../export/docOutput';
import { FORM_FORMATS, downloadFormSheet, type SheetSpec } from '../export/xlsxSheet';
import { useStore } from '../store/StoreContext';
import { getProduct } from '../store/engine';
import { CHART_TYPES, chartSvg, cleanReadings, type ChartType } from './chart';
import { fmtDateTimeShort, saveHtReport, type FurnaceLoad } from './service';

interface Row {
  h: string;
  temp: string;
}
const blank = (): Row => ({ h: '', temp: '' });

/**
 * The Heat Treatment chart report of one furnace batch: customer, component, challan, quantity and hardness, and an editable table of time against
 * temperature (any intervals: 1, 1.5, 2, 2.5 …). The chart is drawn as the temperatures are typed, in the style you pick. Saved on the batch, and
 * printable (PDF) or downloadable (Excel).
 */
export function ChartReportModal({ load, furnaceName, onClose, onSaved }: { load: FurnaceLoad; furnaceName: string; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { state, toast } = useStore();
  const job = state.jobs.find((j) => j.jobNo === load.jobNo);
  const w = state.jobWork.find((x) => x.jobNo === load.jobNo);
  const r0 = load.report ?? {};
  const [customer, setCustomer] = useState<string>(r0.customer ?? job?.customer ?? '');
  const [component, setComponent] = useState<string>(r0.component ?? (job ? getProduct(state, job.productId).name : ''));
  const [challanNo, setChallanNo] = useState<string>(r0.challanNo ?? w?.challanNo ?? '');
  const [challanDate, setChallanDate] = useState<string>(r0.challanDate ?? w?.challanDate ?? '');
  const [qty, setQty] = useState<string>(r0.qty != null ? String(r0.qty) : load.qty != null ? String(load.qty) : '');
  const [hardness, setHardness] = useState<string>(r0.hardness ?? load.hardness ?? '');
  const [type, setType] = useState<ChartType>((r0.chart as ChartType) ?? 'line');
  const [rows, setRows] = useState<Row[]>(Array.isArray(r0.readings) && r0.readings.length ? r0.readings.map((x: { h: number; temp: number }) => ({ h: String(x.h), temp: String(x.temp) })) : [blank(), blank(), blank()]);
  const [fillFrom, setFillFrom] = useState('0');
  const [fillStep, setFillStep] = useState('1');
  const [fillCount, setFillCount] = useState('8');
  const [busy, setBusy] = useState(false);

  const readings = useMemo(() => cleanReadings(rows), [rows]);
  const svg = useMemo(() => chartSvg(readings, type, { title: `${component || 'Heat treatment'} — temperature vs time` }), [readings, type, component]);
  const setRow = (i: number, patch: Partial<Row>) => setRows((l) => l.map((r, k) => (k === i ? { ...r, ...patch } : r)));

  /** blank rows at an interval: from, step, how many (e.g. 0, 0.5, 9 → 0, 0.5, 1 … 4) */
  const fill = () => {
    const a = Number(fillFrom);
    const s = Number(fillStep);
    const n = Math.min(60, Math.max(1, Math.floor(Number(fillCount))));
    if (!(s > 0) || !Number.isFinite(a)) return;
    setRows(Array.from({ length: n }, (_, k) => ({ h: String(Math.round((a + s * k) * 100) / 100), temp: rows[k]?.temp ?? '' })));
  };

  const report = () => ({ customer, component, challanNo, challanDate, qty: qty === '' ? null : Number(qty), hardness, chart: type, readings });
  const save = async () => {
    setBusy(true);
    try {
      await saveHtReport(load.id, report());
      toast({ kind: 'success', title: 'Chart report saved', message: `${load.jobNo} · ${furnaceName}` });
      await onSaved();
    } catch (e) {
      toast({ kind: 'error', title: 'Could not save the report', message: e instanceof Error ? e.message : String(e) });
      setBusy(false);
    }
  };

  const spec = (): SheetSpec => ({
    filename: `HT-Chart-${load.jobNo}-${load.id}`,
    sheet: 'HT Chart',
    form: FORM_FORMATS.htChart,
    title: 'Heat Treatment Chart Report',
    info: [
      [`Customer :- ${customer}`, `Component :- ${component}`, `Job No :- ${load.jobNo}`],
      [`Challan No :- ${challanNo}`, `Challan Date :- ${challanDate ? fmtDate(challanDate) : ''}`, `Quantity :- ${qty}`],
      [`Furnace :- ${furnaceName}`, `Start :- ${fmtDateTimeShort(load.startedAt)}`, `End :- ${fmtDateTimeShort(load.endsAt)}`],
      [`Hardness :- ${hardness}`, `Cycle :- ${load.cycleNo}`, `Weight :- ${load.weightKg != null ? `${load.weightKg} KG` : ''}`],
    ],
    widths: [14, 24, 24],
    blocks: [{ headers: ['Sr. No.', 'Time (hours)', 'Temperature (°C)'], align: ['center', 'right', 'right'], rows: readings.map((r, i) => ({ cells: [i + 1, r.h, r.temp] })) }],
    checkedBy: currentUserName(),
  });
  /** the table and, under it, a NATIVE Excel chart bound to the Time and Temperature cells (edit a cell in Excel and the chart follows) */
  const excel = async () => {
    try {
      const kind = type === 'smooth' ? 'smooth' : type === 'area' ? 'area' : type === 'bar' ? 'bar' : 'scatter';
      await downloadFormSheet({
        ...spec(),
        chart: { block: 0, xCol: 1, yCol: 2, type: kind, title: `${component || 'Heat treatment'} — temperature vs time`, xTitle: 'Time (hours)', yTitle: 'Temperature (°C)' },
      });
    } catch (e) {
      toast({ kind: 'error', title: 'Could not create the Excel sheet', message: e instanceof Error ? e.message : String(e) });
    }
  };
  const print = () => {
    const chart = `<div style="margin-top:12px;border:1px solid #14284b;padding:8px;page-break-inside:avoid">${chartSvg(readings, type, { width: 900, height: 380, title: `${component || 'Heat treatment'} — temperature vs time` })}</div>`;
    printHtml('Heat Treatment Chart Report', specHtml(spec()).replace('<table class="sp-sign"', `${chart}<table class="sp-sign"`), ROUTE_CARD_CSS + SPEC_CSS);
  };

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={`Heat Treatment chart — ${load.jobNo}`}
      subtitle={`${furnaceName} · ${fmtDateTimeShort(load.startedAt)} → ${fmtDateTimeShort(load.endsAt)}`}
      footer={
        <>
          <button className="btn btn-subtle" disabled={readings.length === 0} onClick={print}>
            <FileText size={15} /> Print / PDF
          </button>
          <button className="btn btn-subtle" disabled={readings.length === 0} onClick={() => void excel()}>
            <FileSpreadsheet size={15} /> Excel
          </button>
          <button className="btn" onClick={onClose}>Close</button>
          <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>Save report</button>
        </>
      }
    >
      <div className="form-grid three">
        <Field label="Customer name"><input className="input" value={customer} onChange={(e) => setCustomer(e.target.value)} /></Field>
        <Field label="Name of component"><input className="input" value={component} onChange={(e) => setComponent(e.target.value)} /></Field>
        <Field label="Qty (nags)"><input className="input num" type="number" min="0" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
        <Field label="Challan number"><input className="input" value={challanNo} onChange={(e) => setChallanNo(e.target.value)} /></Field>
        <Field label="Challan date"><input className="input" type="date" value={challanDate} onChange={(e) => setChallanDate(e.target.value)} /></Field>
        <Field label="Hardness"><input className="input" value={hardness} onChange={(e) => setHardness(e.target.value)} placeholder="e.g. 58 HRC" /></Field>
      </div>

      <div className="section-label">Time and temperature</div>
      <div className="htc-fill">
        <span className="muted text-sm">Rows at an interval:</span>
        <label>from <input className="input num" type="number" step="any" value={fillFrom} onChange={(e) => setFillFrom(e.target.value)} /> h</label>
        <label>every <input className="input num" type="number" step="any" min="0" value={fillStep} onChange={(e) => setFillStep(e.target.value)} /> h</label>
        <label>rows <input className="input num" type="number" min="1" max="60" value={fillCount} onChange={(e) => setFillCount(e.target.value)} /></label>
        <button type="button" className="btn btn-sm btn-soft" onClick={fill}><Wand2 size={14} /> Make rows</button>
      </div>
      <div className="htc-grid">
        <div className="htc-table">
          <table className="tbl compact form-tbl">
            <thead>
              <tr><th style={{ width: 34 }}>#</th><th>Time (hours)</th><th>Temperature (°C)</th><th style={{ width: 36 }} /></tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="center muted">{i + 1}</td>
                  <td><input className="input num" type="number" step="any" min="0" value={r.h} onChange={(e) => setRow(i, { h: e.target.value })} aria-label={`Row ${i + 1} time`} /></td>
                  <td><input className="input num" type="number" step="any" min="0" value={r.temp} onChange={(e) => setRow(i, { temp: e.target.value })} aria-label={`Row ${i + 1} temperature`} /></td>
                  <td><button type="button" className="icon-btn danger" aria-label={`Remove row ${i + 1}`} onClick={() => setRows((l) => (l.length > 1 ? l.filter((_, k) => k !== i) : [blank()]))}><Trash2 size={14} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" className="btn btn-sm btn-subtle" style={{ marginTop: 6 }} onClick={() => setRows((l) => [...l, { h: String((Number(l[l.length - 1]?.h) || 0) + (Number(fillStep) > 0 ? Number(fillStep) : 1)), temp: '' }])}>
            <Plus size={14} /> Add row
          </button>
        </div>
        <div className="htc-chart">
          <div className="htc-types" role="tablist" aria-label="Chart style">
            {CHART_TYPES.map((c) => (
              <button key={c.value} type="button" role="tab" aria-selected={type === c.value} className={`btn btn-sm ${type === c.value ? 'btn-primary' : 'btn-subtle'}`} onClick={() => setType(c.value)}>
                {c.label}
              </button>
            ))}
          </div>
          <div dangerouslySetInnerHTML={{ __html: svg }} />
        </div>
      </div>
    </Modal>
  );
}
