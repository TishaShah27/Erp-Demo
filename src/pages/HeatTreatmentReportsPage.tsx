import { useMemo, useState } from 'react';
import { Flame, LineChart } from 'lucide-react';
import { ChartReportModal } from '../furnaces/ChartReport';
import { Conf, canSee, searchable } from '../auth/access';
import { Empty, FilterMenu, JobLink, PageHeader, Search } from '../components/ui';
import { fmtDate, fmtNum, matches } from '../components/format';
import { useFurnaces, fmtDateTimeShort, type FurnaceLoad } from '../furnaces/service';
import { getProduct } from '../store/engine';
import { useStore } from '../store/StoreContext';
import { ListButtons } from '../export/docOutput';
import { FORM_FORMATS } from '../export/xlsxSheet';
import { usePaged } from '../components/Pager';

const hoursText = (mins: number) => (mins >= 60 ? `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ''}` : `${mins} min`);

/**
 * Workflow → Heat Treatment → Reports: every furnace batch with its full traceability — which furnace, which job and customer, the date, the start and
 * end time, shift, cycle, pieces, weight, temperature and hardness. Filter by furnace and date, search, and download.
 */
export function HeatTreatmentReportsPage() {
  const { state } = useStore();
  const fu = useFurnaces();
  const names = canSee('party_names');
  const [q, setQ] = useState('');
  const [furnaceF, setFurnaceF] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [chart, setChart] = useState<FurnaceLoad | null>(null);

  const rows = useMemo(
    () =>
      fu.loads
        .map((l) => {
          const job = state.jobs.find((j) => j.jobNo === l.jobNo);
          return { l, job, product: job ? getProduct(state, job.productId).name : '', customer: job?.customer ?? '', furnace: fu.furnaces.find((f) => f.id === l.furnaceId)?.name ?? '', day: l.startedAt.slice(0, 10) };
        })
        .filter((x) => furnaceF === 'all' || String(x.l.furnaceId) === furnaceF)
        .filter((x) => (!from || x.day >= from) && (!to || x.day <= to))
        .filter((x) => matches(q, x.l.jobNo, x.product, x.l.cycleNo, x.l.hardness, x.furnace, searchable(x.customer)))
        .sort((a, b) => b.l.startedAt.localeCompare(a.l.startedAt)),
    [fu.loads, fu.furnaces, state, furnaceF, from, to, q],
  );
  const pg = usePaged(rows, `${q}|${furnaceF}|${from}|${to}`);
  const totalQty = rows.reduce((t, x) => t + (x.l.qty ?? 0), 0);
  const totalKg = Math.round(rows.reduce((t, x) => t + (x.l.weightKg ?? 0), 0) * 1000) / 1000;

  return (
    <>
      <PageHeader
        eyebrow="Workflow · Heat Treatment"
        title="Reports"
        subtitle="Heat treatment traceability: furnace, temperature, date, start and end time of every batch."
        actions={
          rows.length > 0 ? (
            <ListButtons
              doc={() => ({
                filename: 'Heat-Treatment-Report',
                title: 'Heat Treatment Report',
                form: FORM_FORMATS.report,
                rows: rows.map((x) => ({ date: x.day, job: x.l.jobNo, product: x.product, customer: names ? x.customer : '', furnace: x.furnace, shift: x.l.shift, cycle: x.l.cycleNo, start: fmtDateTimeShort(x.l.startedAt), end: fmtDateTimeShort(x.l.endsAt), qty: x.l.qty ?? '', weight: x.l.weightKg ?? '', temp: x.l.temperature ?? '', hardness: x.l.hardness })),
                cols: [{ label: 'Date', key: 'date', kind: 'date' }, { label: 'Job No.', key: 'job' }, { label: 'Component', key: 'product', width: 24 }, { label: 'Customer', key: 'customer', width: 24 }, { label: 'Furnace', key: 'furnace' }, { label: 'Shift', key: 'shift' }, { label: 'Cycle', key: 'cycle' }, { label: 'Start', key: 'start', width: 16 }, { label: 'End', key: 'end', width: 16 }, { label: 'Qty (nags)', key: 'qty', kind: 'num' }, { label: 'Weight (KG)', key: 'weight', kind: 'num' }, { label: 'Temp. (°C)', key: 'temp', kind: 'num' }, { label: 'Hardness', key: 'hardness' }],
                totals: ['qty', 'weight'],
              })}
            />
          ) : undefined
        }
      />
      <div className="card">
        <div className="toolbar">
          <Search value={q} onChange={setQ} placeholder={names ? 'Search job, component, customer, cycle…' : 'Search job, component, cycle…'} />
          <FilterMenu groups={[{ label: 'Furnace', value: furnaceF, onChange: setFurnaceF, options: [{ value: 'all', label: 'All furnaces' }, ...fu.furnaces.map((f) => ({ value: String(f.id), label: f.name }))] }]} />
          <label className="inline-date">
            <span className="muted text-sm">From</span>
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="inline-date">
            <span className="muted text-sm">To</span>
            <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <span className="muted" style={{ marginLeft: 'auto', fontSize: 12.5 }}>
            {rows.length} batch{rows.length === 1 ? '' : 'es'} · {fmtNum(totalQty)} pcs{totalKg ? ` · ${fmtNum(totalKg)} KG` : ''}
          </span>
        </div>
        {rows.length === 0 ? (
          <Empty icon={Flame} title="No batches" text="Every furnace batch loaded from Planning appears here, with its times and temperature." />
        ) : (
          <div className="table-wrap">
            <table className="tbl compact">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Job</th>
                  <Conf g="party_names">
                    <th>Customer</th>
                  </Conf>
                  <th>Furnace</th>
                  <th>Start → End</th>
                  <th className="r">Qty (nags)</th>
                  <th className="r">Weight</th>
                  <th className="r">Temp.</th>
                  <th>Hardness</th>
                  <th>Cycle / shift</th>
                  <th className="act">Chart</th>
                </tr>
              </thead>
              <tbody>
                {pg.rows.map((x) => (
                  <tr key={x.l.id}>
                    <td className="nowrap">{fmtDate(x.day)}</td>
                    <td>
                      <JobLink jobNo={x.l.jobNo} />
                      <div className="sub">{x.product}</div>
                    </td>
                    <Conf g="party_names">
                      <td>{x.customer || '—'}</td>
                    </Conf>
                    <td className="strong">{x.furnace}</td>
                    <td className="nowrap">
                      {fmtDateTimeShort(x.l.startedAt)} → {fmtDateTimeShort(x.l.endsAt)}
                      <div className="sub">{hoursText(x.l.durationMinutes)}</div>
                    </td>
                    <td className="r num">{x.l.qty != null ? fmtNum(x.l.qty) : '—'}</td>
                    <td className="r num">{x.l.weightKg != null ? `${fmtNum(x.l.weightKg)} KG` : '—'}</td>
                    <td className="r num">{x.l.temperature != null ? `${x.l.temperature} °C` : '—'}</td>
                    <td>{x.l.hardness || '—'}</td>
                    <td className="nowrap">{[x.l.cycleNo, x.l.shift].filter(Boolean).join(' · ') || '—'}</td>
                    <td className="r nowrap">
                      <button className="btn btn-subtle btn-sm" onClick={() => setChart(x.l)}>
                        <LineChart size={14} /> {Array.isArray(x.l.report?.readings) && x.l.report.readings.length ? 'Chart report' : 'Make chart'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pg.pager}
          </div>
        )}
      </div>
      {chart && <ChartReportModal load={chart} furnaceName={fu.furnaces.find((f) => f.id === chart.furnaceId)?.name ?? 'Furnace'} onClose={() => setChart(null)} onSaved={async () => { setChart(null); await fu.refresh(); }} />}
    </>
  );
}
