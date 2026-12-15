import * as api from '../db/api';
import { Conf, Write, searchable, searchableCol, canSee, colOk, currentUserName, useAccess } from '../auth/access';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Eye, Package, PackageX, Pencil, Plus, ScrollText, Waypoints, Trash2 } from 'lucide-react';
import { useStore } from '../store/StoreContext';
import { jobDeleteReason, productDeleteReason } from '../store/deletable';
import { fgAvailable, jobSummary, PROCESS_STAGES, STAGE_LABEL } from '../store/engine';
import { MATERIAL_FAMILIES, MATERIAL_MASTER, findMaterial, materialFamily } from '../store/materials';
import { ADD_NEW, useAddMaterial } from '../masters/AddItem';
import { CustomerSelect } from '../masters/CustomerSelect';
import type { HardnessScale, Product } from '../store/types';
import { DEFAULT_FLOW, entryStage, saveProductFlow, useProductFlows } from '../products/flow';
import { addSemiStock, rawKey, semiKey, setStockMin, useStock } from '../stock/service';
import { PartsAdjustModal } from '../components/AdjustModals';
import { HT_JOB_WORK_PRODUCT } from '../jobwork/htItem';
import { Badge, Empty, Field, JobLink, Modal, NumInput, PageHeader, Priority, rowTone, Search, Stepper, FilterMenu, Confirm } from '../components/ui';
import { fmtDate, fmtDateTime, fmtNum, matches, plural } from '../components/format';
import { DocButtons, ListButtons, listSpec, type ListDoc } from '../export/docOutput';
import { Pager, usePager, usePaged } from '../components/Pager';
import { fetchPage, likeText } from '../db/paged';
import type { Movement } from '../store/types';
import { FORM_FORMATS } from '../export/xlsxSheet';

// ------------------------------------------------------- Job Traceability ---
export function TraceabilityPage() {
  const { state, openTrace, run } = useStore();
  const [deleting, setDeleting] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [f, setF] = useState<'all' | 'wip' | 'done'>('all');
  const [productF, setProductF] = useState('all');
  const [stageF, setStageF] = useState('all');
  const rows = state.jobs
    .map((j) => jobSummary(state, j.jobNo))
    .filter((s) => (f === 'all' ? true : f === 'wip' ? s.flowIndex >= 1 && s.flowIndex <= 8 : s.flowIndex === 9))
    .filter((s) => productF === 'all' || s.product.id === productF)
    .filter((s) => stageF === 'all' || s.job.currentStage === stageF)
    .filter((s) => matches(q, s.job.jobNo, s.product.name, searchable(s.job.customer), STAGE_LABEL[s.job.currentStage]))
    .reverse();
  const pg = usePaged(rows, rows.length);
  const wip = state.jobs.filter((j) => !['dispatched', 'scrapped'].includes(j.currentStage)).length;

  return (
    <>
      <PageHeader
        eyebrow="Reports"
        title="Job Traceability"
      />
      <div className="card">
        <div className="toolbar">
          <Search value={q} onChange={setQ} placeholder={canSee('party_names') ? 'Search job, product, customer, stage…' : 'Search job, product, stage…'} />
          <ListButtons doc={() => ({ filename: 'Job-Traceability', title: 'Job Traceability', form: FORM_FORMATS.report, rows: rows.map((s) => ({ jobNo: s.job.jobNo, product: s.product.name, customer: canSee('party_names') ? s.job.customer : '', issued: s.issuedQty, loss: s.totalLoss, accepted: s.qc && s.qc.status !== 'QC Pending' ? s.qc.accepted : '', rejected: s.qc && s.qc.status !== 'QC Pending' ? s.qc.rejected : '', dispatched: s.dispatchedQty, stage: STAGE_LABEL[s.job.currentStage], status: s.status })), cols: [{ label: 'Job No.', key: 'jobNo' }, { label: 'Product', key: 'product', width: 26 }, { label: 'Customer', key: 'customer', width: 24 }, { label: 'Issued / Received', key: 'issued', kind: 'num' }, { label: 'Total Loss', key: 'loss', kind: 'num' }, { label: 'QC Accepted', key: 'accepted', kind: 'num' }, { label: 'QC Rejected', key: 'rejected', kind: 'num' }, { label: 'Dispatched', key: 'dispatched', kind: 'num' }, { label: 'Now at', key: 'stage' }, { label: 'Status', key: 'status' }] })} />
          <FilterMenu
            groups={[
              {
                label: 'Status',
                value: f,
                onChange: (v) => setF(v as 'all' | 'wip' | 'done'),
                options: [
                  { value: 'all', label: 'All jobs', count: state.jobs.length },
                  { value: 'wip', label: 'In production / FG', count: wip },
                  { value: 'done', label: 'Dispatched', count: state.jobs.filter((j) => j.currentStage === 'dispatched').length },
                ],
              },
              { label: 'Product', value: productF, onChange: setProductF, options: [{ value: 'all', label: 'All products' }, ...state.products.filter((p) => p.id !== HT_JOB_WORK_PRODUCT || state.jobs.some((j) => j.productId === p.id)).map((p) => ({ value: p.id, label: p.name }))] },
              { label: 'Current stage', value: stageF, onChange: setStageF, options: [{ value: 'all', label: 'All stages' }, ...[...new Set(state.jobs.map((j) => j.currentStage))].map((s) => ({ value: s, label: STAGE_LABEL[s] ?? s }))] },
            ]}
          />
        </div>
        {rows.length === 0 ? (
          <Empty icon={Waypoints} title="No jobs match" />
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Job No.</th>
                  <th>Product / Customer</th>
                  <th className="r" title="Raw bar issued, parts taken from our stock, or the customer's parts received">Issued / Received</th>
                  {PROCESS_STAGES.map((s) => (
                    <th key={s} className="r">
                      {STAGE_LABEL[s]}
                    </th>
                  ))}
                  <th className="r">QC Acc / Rej</th>
                  <th className="r">Dispatched</th>
                  <th>Progress</th>
                  <th>Status</th>
                  <th className="act">Actions</th>
                </tr>
              </thead>
              <tbody>
                {pg.rows.map((s) => (
                  <tr key={s.job.jobNo} className={rowTone(s.status)}>
                    <td>
                      <JobLink jobNo={s.job.jobNo} />
                      <div className="sub">{fmtDate(s.job.createdAt)}</div>
                    </td>
                    <td>
                      <div className="strong">{s.product.name}</div>
                      <div className="sub">
                        <Conf g="party_names">{s.job.customer} · </Conf>
                        <Priority p={s.job.priority} />
                      </div>
                    </td>
                    <td className="r qty-cell">{s.issuedQty ? fmtNum(s.issuedQty) : <span className="muted">—</span>}</td>
                    {PROCESS_STAGES.map((st) => {
                      const r = s.records[st];
                      return (
                        <td key={st} className="r nowrap">
                          {r?.status === 'Completed' ? (
                            <>
                              <span className="gain">{fmtNum(r.output)}</span>
                              {r.loss > 0 && <div className="sub loss">−{r.loss}</div>}
                            </>
                          ) : r ? (
                            <span className={r.status === 'Pending' ? 'chip chip-wait' : 'chip chip-run'}>{r.status === 'Pending' ? 'Waiting' : 'Running'}</span>
                          ) : (
                            <span className="muted">—</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="r nowrap">
                      {s.qc && s.qc.status !== 'QC Pending' ? (
                        <>
                          <span className="gain">{s.qc.accepted}</span> / <span className={s.qc.rejected ? 'loss' : 'muted'}>{s.qc.rejected}</span>
                        </>
                      ) : s.qc ? (
                        <span className="chip chip-wait">Waiting</span>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td className="r qty-cell">{s.dispatchedQty ? fmtNum(s.dispatchedQty) : <span className="muted">—</span>}</td>
                    <td>
                      <Stepper index={s.flowIndex} />
                    </td>
                    <td>
                      <Badge status={s.status} />
                    </td>
                    <td className="r nowrap">
                      <div className="icon-actions">
                        <button className="icon-btn" title="View" aria-label={`View ${s.job.jobNo}`} onClick={() => openTrace(s.job.jobNo)}>
                          <Eye size={16} />
                        </button>
                        <Write res="cutting">
                          <button className="icon-btn danger" title={jobDeleteReason(state, s.job.jobNo) ?? 'Delete job card'} aria-label={`Delete ${s.job.jobNo}`} disabled={!!jobDeleteReason(state, s.job.jobNo)} onClick={() => setDeleting(s.job.jobNo)}>
                            <Trash2 size={16} />
                          </button>
                        </Write>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pg.pager}
          </div>
        )}
      </div>
      <Confirm
        open={!!deleting}
        title="Delete job card"
        message={deleting ? `Delete job card ${deleting}? It has not started in production, so nothing has been issued or entered against it.` : ''}
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => deleting && void run((ts) => api.deleteJob(deleting, ts), { title: 'Job card deleted', message: deleting })}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}

// ------------------------------------------------------- Quantity Ledger ---
export function LedgerPage() {
  const { state } = useStore();
  const [q, setQ] = useState('');
  const [fromF, setFromF] = useState('all');
  const [toF, setToF] = useState('all');
  const [lossF, setLossF] = useState('all');
  const [kindF, setKindF] = useState('all');
  // the DATABASE filters and pages the ledger (it grows for ever): one page comes back, with the number of lines that match
  const filterKey = `${q}|${fromF}|${toF}|${lossF}|${kindF}`;
  const pg = usePager(filterKey);
  const [data, setData] = useState<{ rows: Movement[]; total: number }>({ rows: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const jobExists = (no: string) => state.jobs.some((j) => j.jobNo === no);

  const apply = (qr: any) => {
    if (kindF === 'move') qr = qr.or('kind.is.null,kind.eq.move');
    if (kindF === 'fixes') qr = qr.in('kind', ['correction', 'reversal']);
    if (fromF !== 'all') qr = qr.eq('from_loc', fromF);
    if (toF !== 'all') qr = qr.eq('to_loc', toF);
    if (lossF === 'loss') qr = qr.gt('loss', 0);
    if (lossF === 'none') qr = qr.eq('loss', 0);
    const t = likeText(q);
    if (t) qr = qr.or(['job_no', 'from_loc', 'to_loc', 'note', 'entered_by'].map((c) => `${c}.ilike.%${t}%`).join(','));
    return qr;
  };
  const toMovement = (r: Record<string, any>): Movement => ({ id: String(r.id), ts: r.ts, jobNo: r.job_no ?? '—', from: r.from_loc, to: r.to_loc, qty: Number(r.qty) || 0, loss: Number(r.loss) || 0, note: r.note ?? '', enteredBy: r.entered_by ?? '', enteredAt: r.entered_at ?? undefined, kind: (r.kind as Movement['kind']) ?? 'move' });
  const ORDER: [string, boolean][] = [['ts', false], ['id', false]];

  useEffect(() => {
    let live = true;
    setLoading(true);
    fetchPage<Record<string, any>>('movements', { page: pg.page, size: pg.size, order: ORDER, apply })
      .then((r) => live && (setData({ rows: r.rows.map(toMovement), total: r.total }), setErr('')))
      .catch((e) => live && setErr(e instanceof Error ? e.message : String(e)))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pg.page, pg.size, filterKey, state.movements.length]);

  const rows = data.rows;
  const distinct = (pick: (m: (typeof state.movements)[number]) => string) => [...new Set(state.movements.map(pick))].sort().map((v) => ({ value: v, label: v }));
  // the export takes every line that matches (up to 5,000), not just this page
  const exportDoc = async (): Promise<ListDoc> => {
    const all = (await fetchPage<Record<string, any>>('movements', { page: 1, size: 5000, order: ORDER, apply })).rows.map(toMovement);
    return { filename: 'Quantity-Ledger', title: 'Quantity Movement Ledger', form: FORM_FORMATS.report, rows: all.map((m) => ({ ...m, type: m.kind === 'reversal' ? 'Reversal' : m.kind === 'correction' ? 'Correction' : 'Movement' })), cols: [{ label: 'Date', key: 'ts', kind: 'date' }, { label: 'Job No.', key: 'jobNo' }, { label: 'From', key: 'from' }, { label: 'To', key: 'to' }, { label: 'Qty Moved', key: 'qty', kind: 'num' }, { label: 'Loss', key: 'loss', kind: 'num' }, { label: 'Type', key: 'type' }, { label: 'Reference', key: 'note', width: 40 }, { label: 'Entered By', key: 'enteredBy' }, { label: 'Entered On', key: 'enteredAt', kind: 'date' }], totals: ['qty', 'loss'] };
  };
  return (
    <>
      <PageHeader
        eyebrow="Reports"
        title="Quantity Movement Ledger"
      />
      <div className="card">
        <div className="toolbar">
          <Search value={q} onChange={setQ} placeholder="Search job, stage, lot, vehicle…" />
          <FilterMenu
            groups={[
              { label: 'From', value: fromF, onChange: setFromF, options: [{ value: 'all', label: 'Any' }, ...distinct((m) => m.from)] },
              { label: 'To', value: toF, onChange: setToF, options: [{ value: 'all', label: 'Any' }, ...distinct((m) => m.to)] },
              { label: 'Loss', value: lossF, onChange: setLossF, options: [{ value: 'all', label: 'All movements' }, { value: 'loss', label: 'With loss' }, { value: 'none', label: 'No loss' }] },
              { label: 'Lines', value: kindF, onChange: setKindF, options: [{ value: 'all', label: 'All lines' }, { value: 'move', label: 'Movements' }, { value: 'fixes', label: 'Corrections & reversals' }] },
            ]}
          />
          <span className="muted" style={{ marginLeft: 'auto', fontSize: 12.5 }}>
            {loading ? 'Loading…' : plural(data.total, 'movement')}
          </span>
          <DocButtons build={async (u) => listSpec(await exportDoc(), u)} />
        </div>
        <div className="callout info" style={{ margin: '0 20px 12px' }}>
          <ScrollText size={16} />
          <div>The ledger is never edited or deleted. A fixed quantity or a deleted entry adds a <b>correction</b> or <b>reversal</b> line, and every line shows who entered it and when.</div>
        </div>
        {err && <div className="callout warn" style={{ margin: '0 20px 12px' }}>{err}</div>}
        {!loading && !err && rows.length === 0 && <Empty icon={ScrollText} title={data.total === 0 && filterKey === '|all|all|all|all' ? 'No quantity movements yet' : 'No movements match'} text="Every inward, stage transfer, QC result and dispatch is recorded here." />}
        <div className="table-wrap" hidden={rows.length === 0}>
          <table className="tbl">
            <thead>
              <tr>
                <th>Date / Time</th>
                <th>Job No.</th>
                <th>From</th>
                <th />
                <th>To</th>
                <th className="r">Qty Moved</th>
                <th className="r">Loss</th>
                <th>Reference</th>
                <th>Entered by</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id}>
                  <td className="nowrap">{fmtDateTime(m.ts)}</td>
                  <td>{m.jobNo === '—' ? <span className="muted">—</span> : jobExists(m.jobNo) ? <JobLink jobNo={m.jobNo} /> : <span className="mono" title="This job card was deleted; its ledger lines stay">{m.jobNo} <span className="muted">(deleted)</span></span>}</td>
                  <td>{m.from}</td>
                  <td>
                    <ArrowRight size={14} className="muted" />
                  </td>
                  <td className="strong">{m.to}</td>
                  <td className="r qty-cell">{fmtNum(m.qty)}</td>
                  <td className="r">{m.loss ? <span className="loss">−{m.loss}</span> : <span className="muted">0</span>}</td>
                  <td className="muted" style={{ fontSize: 12.5 }}>
                    {m.kind && m.kind !== 'move' && <span className={`chip ${m.kind === 'reversal' ? 'chip-hot' : 'chip-wait'}`} style={{ marginRight: 6 }}>{m.kind === 'reversal' ? 'Reversal' : 'Correction'}</span>}
                    {m.note}
                  </td>
                  <td className="nowrap" style={{ fontSize: 12.5 }}>
                    {m.enteredBy || <span className="muted">—</span>}
                    {m.enteredAt && <div className="sub">{fmtDateTime(m.enteredAt)}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {data.total > 0 && <Pager total={data.total} page={pg.page} size={pg.size} onPage={pg.setPage} onSize={pg.setSize} />}
      </div>
    </>
  );
}

// -------------------------------------------------------- Product Master ---
const ALL_STEEL = '__steel__';

export function ProductsPage() {
  const { state, openAction, run } = useStore();
  const [deleting, setDeleting] = useState<Product | null>(null);
  const [q, setQ] = useState('');
  const [fam, setFam] = useState('all');
  const { canWrite } = useAccess();
  const mgmt = canWrite('products');
  // the base materials on the list, each with how many products use it, A → Z
  const families = useMemo(() => {
    const by = new Map<string, number>();
    for (const p of state.products) {
      const f = materialFamily(p.material);
      by.set(f, (by.get(f) ?? 0) + 1);
    }
    return [...by.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
  }, [state.products]);
  // Carbon / Alloy / Stainless Steel: one "All Steel" choice too, when there is more than one kind
  const steel = families.filter((f) => /steel/i.test(f.name));
  const shown = useMemo(
    () =>
      state.products
        .filter((p) => p.id !== HT_JOB_WORK_PRODUCT) // the built-in heat-treatment job work item is not a product to maintain
        .filter((p) => fam === 'all' || (fam === ALL_STEEL ? /steel/i.test(materialFamily(p.material)) : materialFamily(p.material) === fam))
        .filter((p) => matches(q, p.name, p.code, searchableCol(p.dieNo, 'product.die_no'), searchable(p.defaultCustomer))),
    [state.products, q, fam],
  );
  const pgp = usePaged(shown, shown.length);
  const add = (
    <button className="btn btn-primary" onClick={() => openAction({ kind: 'product' })}>
      <Plus size={15} /> Add Product
    </button>
  );
  return (
    <>
      <PageHeader eyebrow="Masters" title="Product Master" actions={<>{state.products.length > 0 && <ListButtons doc={() => ({ filename: 'Product-Master', title: 'Product Master', form: FORM_FORMATS.report, rows: state.products.map((p) => ({ code: p.code, name: p.name, material: p.material, od: p.od, cut: p.cuttingLength, wt: p.finishedWeight, die: colOk('product.die_no') ? p.dieNo : '', temp: p.htTemperature || '', process: p.htProcess })), cols: [{ label: 'Code', key: 'code' }, { label: 'Product', key: 'name', width: 26 }, { label: 'Raw Material', key: 'material', width: 28 }, { label: 'Bar OD (mm)', key: 'od', kind: 'num' }, { label: 'Cut Length (mm)', key: 'cut', kind: 'num' }, { label: 'Finished Wt. (kg)', key: 'wt', kind: 'num' }, { label: 'Forging Die', key: 'die' }, { label: 'HT Temp. (°C)', key: 'temp', kind: 'num' }, { label: 'HT Process', key: 'process' }] })} />}{mgmt && state.products.length > 0 ? add : null}</>} />
      <div className="card">
        {state.products.length === 0 ? (
          <Empty
            icon={Package}
            title="No products yet"
            text={mgmt ? 'Add the components you forge — name, raw material, cutting length, finished weight and (if needed) heat-treatment settings. Job cards are created from these.' : 'The Director or Plant Head adds products here. Job cards are created from them.'}
            action={mgmt ? add : undefined}
          />
        ) : (
        <>
        <div className="card-head" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <Search value={q} onChange={setQ} placeholder="Search product, code, forging die, customer…" />
          <select value={fam} onChange={(e) => setFam(e.target.value)} className="input" style={{ width: 'auto' }} aria-label="Filter by Material" title="Filter by Material">
            <option value="all">All Materials</option>
            {steel.length > 1 && <option value={ALL_STEEL}>All Steel ({steel.reduce((t, f) => t + f.count, 0)})</option>}
            {families.map((f) => (
              <option key={f.name} value={f.name}>
                {f.name} ({f.count})
              </option>
            ))}
          </select>
          <span className="text-xs muted" style={{ marginLeft: 'auto' }}>{shown.length} of {state.products.length}</span>
        </div>
        {shown.length === 0 ? (
          <div className="empty-row muted" style={{ padding: 24, textAlign: 'center' }}>No product matches — clear the search or pick All Materials.</div>
        ) : (
        <div className="table-wrap">
          <table className="tbl fit-tbl products-tbl">
            <thead>
              <tr>
                <th>Code</th>
                <th>Product</th>
                <th>Raw Material</th>
                <th className="r">Finished Wt.</th>
                <Conf col="product.die_no">
                  <th>Forging Die</th>
                </Conf>
                <th className="r">HT Temp.</th>
                <th>HT Process</th>
                <Conf g="party_names">
                  <th>Default Customer</th>
                </Conf>
                <th className="act">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pgp.rows.map((p) => (
                <tr key={p.id}>
                  <td className="mono strong">{p.code}</td>
                  <td className="strong">{p.name}</td>
                  <td>
                    {p.material}
                    <div className="sub">OD {p.od} mm</div>
                  </td>
                  <td className="r num nowrap">{p.finishedWeight} kg</td>
                  <Conf col="product.die_no">
                    <td className="mono">{p.dieNo}</td>
                  </Conf>
                  <td className="r strong nowrap">{p.htTemperature ? `${p.htTemperature}°C` : <span className="muted">—</span>}</td>
                  <td>
                    {p.htProcess || (!p.htSoakMinutes ? <span className="muted">—</span> : null)}
                    {(p.htSoakMinutes > 0 || p.htQuench) && (
                      <div className="sub">{[p.htSoakMinutes > 0 ? `${p.htSoakMinutes} min` : '', p.htQuench].filter(Boolean).join(' · ')}</div>
                    )}
                  </td>
                  <Conf g="party_names">
                    <td>{p.defaultCustomer || '—'}</td>
                  </Conf>
                  <td className="r nowrap">
                    <div className="icon-actions">
                      <button className="icon-btn" title="View" aria-label={`View ${p.code}`} onClick={() => openAction({ kind: 'product', id: p.id, view: true })}>
                        <Eye size={16} />
                      </button>
                      {mgmt && (
                        <>
                          <button className="icon-btn" title="Edit" aria-label={`Edit ${p.code}`} onClick={() => openAction({ kind: 'product', id: p.id })}>
                            <Pencil size={16} />
                          </button>
                          <button className="icon-btn danger" title={productDeleteReason(state, p.id) ?? 'Delete'} aria-label={`Delete ${p.code}`} disabled={!!productDeleteReason(state, p.id)} onClick={() => setDeleting(p)}>
                            <Trash2 size={16} />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
              {pgp.pager}
        </div>
        )}
        </>
        )}
      </div>
      <Confirm
        open={!!deleting}
        title="Delete product"
        message={deleting ? `Delete ${deleting.code} · ${deleting.name}? No job card has been made from it.` : ''}
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => deleting && void run(() => api.deleteProduct(deleting.id), { title: 'Product deleted', message: `${deleting.code} · ${deleting.name}` })}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}

export function ProductModal({ id, viewOnly, onClose }: { id?: string; viewOnly?: boolean; onClose: () => void }) {
  const { state, run, busy } = useStore();
  const { can } = useAccess();
  const cur = id ? state.products.find((p) => p.id === id) : undefined;
  const [f, setF] = useState({
    code: cur?.code ?? '',
    name: cur?.name ?? '',
    material: cur?.material ?? '',
    od: cur ? String(cur.od) : '',
    cuttingLength: cur ? String(cur.cuttingLength) : '',
    finishedWeight: cur ? String(cur.finishedWeight) : '',
    dieNo: cur?.dieNo ?? '',
    // heat treatment is optional: a product without it (e.g. Brass) has 0 here, shown as an empty box
    htTemperature: cur?.htTemperature ? String(cur.htTemperature) : '',
    htSoakMinutes: cur?.htSoakMinutes ? String(cur.htSoakMinutes) : '',
    // no longer on the form; an existing product keeps what was saved before
    htProcess: cur?.htProcess ?? '',
    htQuench: cur?.htQuench ?? '',
    defaultCustomer: cur?.defaultCustomer ?? '',
    salesRate: cur?.salesRate ? String(cur.salesRate) : '',
  });
  // work to be done and hardness (Product Master): saved beside the product, read again when it opens
  const pf = useProductFlows();
  const [flow, setFlow] = useState(DEFAULT_FLOW);
  const [hMin, setHMin] = useState('');
  const [hMax, setHMax] = useState('');
  const flowLoaded = useRef(false);
  useEffect(() => {
    const saved = id ? pf.flows[id] : undefined;
    if (!saved || flowLoaded.current) return;
    flowLoaded.current = true;
    setFlow(saved);
    setHMin(saved.hardnessMin ? String(saved.hardnessMin) : '');
    setHMax(saved.hardnessMax ? String(saved.hardnessMax) : '');
  }, [pf.flows, id]);
  // stock of this product: raw bar when it starts at Cutting, otherwise our own parts ready for its first process
  const stock = useStock();
  const entry = entryStage(flow);
  const fromParts = entry !== 'cutting';
  const [addQty, setAddQty] = useState('');
  const [adjustParts, setAdjustParts] = useState(false);
  const [minDraft, setMinDraft] = useState<string | null>(null);
  const rawRow = stock.rawOf(f.material, Number(f.od));
  const partsRow = id ? stock.semiOf(id, entry) : undefined;
  const currentMin = fromParts ? partsRow?.min ?? 0 : rawRow?.min ?? 0;
  const fgOnHand = id ? state.finishedGoods.filter((g) => g.productId === id).reduce((t, g) => t + fgAvailable(g), 0) : 0;
  const hardnessOk = !flow.hardnessRequired || (Number(hMin) > 0 && Number(hMax) >= Number(hMin));
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const pickMaterial = (m: string) => setF((x) => ({ ...x, material: m, od: x.od || String(findMaterial(m)?.defaultOd ?? '') }));
  const addMaterial = useAddMaterial((n) => pickMaterial(n));
  // heat treatment is optional, but a value that is typed must be above zero
  const htBad = (v: string) => v.trim() !== '' && !(Number(v) > 0);
  const valid = f.name.trim() && f.material && Number(f.od) > 0 && Number(f.cuttingLength) > 0 && Number(f.finishedWeight) > 0 && !htBad(f.htTemperature) && !htBad(f.htSoakMinutes) && hardnessOk && (flow.cutting || flow.forging || flow.trimming || flow.heatTreatment) && (addQty === '' || (Number(addQty) > 0 && Number.isInteger(Number(addQty))));
  const submit = async () => {
    const input: Omit<Product, 'id'> = {
      code: f.code,
      name: f.name,
      material: f.material,
      od: Number(f.od),
      cuttingLength: Number(f.cuttingLength),
      finishedWeight: Number(f.finishedWeight),
      dieNo: f.dieNo,
      htTemperature: Number(f.htTemperature) > 0 ? Number(f.htTemperature) : 0,
      htSoakMinutes: Number(f.htSoakMinutes) > 0 ? Number(f.htSoakMinutes) : 0,
      htProcess: f.htProcess,
      htQuench: f.htQuench,
      defaultCustomer: f.defaultCustomer,
      salesRate: Number(f.salesRate) > 0 ? Number(f.salesRate) : undefined,
    };
    const flowToSave = { ...flow, hardnessMin: flow.hardnessRequired ? Number(hMin) : undefined, hardnessMax: flow.hardnessRequired ? Number(hMax) : undefined };
    if (await run(async () => {
      const pid = (await api.saveProduct(input, state.products, id)) || id || '';
      await saveProductFlow(pid, flowToSave);
      // stock added here: parts for a product that starts after Cutting (raw bar comes in through Raw Inventory); the minimum applies to whichever stock the product uses
      if (fromParts && Number(addQty) > 0) await addSemiStock(pid, entry, Number(addQty), '', 'Added from Product Master', currentUserName());
      if (minDraft !== null && minDraft !== String(currentMin || '')) await setStockMin(fromParts ? semiKey(pid, entry) : rawKey(f.material, Number(f.od)), Math.max(0, Math.floor(Number(minDraft)) || 0));
      return pid;
    }, { title: id ? 'Product updated' : 'Product added', message: f.code.trim() ? `${f.code.trim()} · ${f.name.trim()}` : f.name.trim() })) onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      icon={Package}
      viewOnly={!!viewOnly && !!id}
      title={id ? (viewOnly ? 'View Product' : 'Edit Product') : 'Add Product'}
      subtitle="Job cards pick these values up automatically: cutting length, die, finished weight and heat-treatment settings."
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!valid || busy} onClick={submit}>
            {id ? 'Save Changes' : 'Add Product'}
          </button>
        </>
      }
    >
      <div className="section-label">Product</div>
      <div className="form-grid three">
        <Field label="Product Name" required>
          <input className="input" value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Brass Bush" autoFocus />
        </Field>
        <Conf col="product.die_no">
          <Field label="Forging Die No.">
            <input className="input mono" value={f.dieNo} onChange={(e) => set('dieNo', e.target.value)} placeholder="e.g. D-BB45-01" />
          </Field>
        </Conf>
        <Field label="Raw Material" required>
          <select value={f.material} onChange={(e) => (e.target.value === ADD_NEW ? addMaterial.open() : pickMaterial(e.target.value))}>
            <option value="">Select material…</option>
            {MATERIAL_FAMILIES.map((fam) => (
              <optgroup key={fam} label={fam}>
                {MATERIAL_MASTER.filter((m) => m.family === fam).map((m) => (
                  <option key={m.material} value={m.material}>
                    {m.material}
                  </option>
                ))}
              </optgroup>
            ))}
            <option value={ADD_NEW}>+ Add new material…</option>
          </select>
          {addMaterial.modal}
        </Field>
        <Field label="Bar OD" required>
          <NumInput value={f.od} onChange={(v) => set('od', v)} suffix="mm" step="any" />
        </Field>
        <Field label="Cutting Length" required>
          <NumInput value={f.cuttingLength} onChange={(v) => set('cuttingLength', v)} suffix="mm" step="any" />
        </Field>
        <Field
          label="Finished Weight"
          required
          hint={Number(f.finishedWeight) > 100 ? `${f.finishedWeight} kg a piece — is this grams? Enter kg: ${Math.round(Number(f.finishedWeight)) / 1000}` : 'Per piece, after forging / trimming'}
          error={Number(f.finishedWeight) > 100 ? 'Looks like grams — enter the weight in kg' : undefined}
        >
          <NumInput value={f.finishedWeight} onChange={(v) => set('finishedWeight', v)} suffix="kg" step="any" />
        </Field>
      </div>
      <div className="section-label">Heat treatment (optional)</div>
      <div className="form-grid three">
        <Field label="Temperature" hint="Leave empty if not heat-treated" error={htBad(f.htTemperature) ? 'Enter a temperature above 0, or leave it empty' : null}>
          <NumInput value={f.htTemperature} onChange={(v) => set('htTemperature', v)} suffix="°C" bad={htBad(f.htTemperature)} />
        </Field>
        <Field label="Soak Time" hint="Leave empty if not heat-treated" error={htBad(f.htSoakMinutes) ? 'Enter a time above 0, or leave it empty' : null}>
          <NumInput value={f.htSoakMinutes} onChange={(v) => set('htSoakMinutes', v)} suffix="min" bad={htBad(f.htSoakMinutes)} />
        </Field>
      </div>
      <div className="section-label">Work to be done</div>
      <div className="check-row">
        {([['cutting', 'Cutting'], ['forging', 'Forging'], ['trimming', 'Trimming'], ['heatTreatment', 'Heat Treatment'], ['cnc', 'CNC'], ['vmc', 'VMC']] as const).map(([k, label]) => (
          <label key={k} className={`check ${flow[k] ? 'on' : ''}`}>
            <input type="checkbox" checked={flow[k]} onChange={(e) => setFlow((x) => ({ ...x, [k]: e.target.checked }))} />
            {label}
          </label>
        ))}
      </div>
      <div className="text-xs muted" style={{ marginTop: 6 }}>
        A job of this product passes over any process left unticked and <b>starts at the first ticked one</b>. Starting at Cutting uses raw bar from Raw Inventory; starting at Forging, Trimming or Heat Treatment uses our own stock of
        parts that are already cut / forged (add them under Stock below). Job work on the customer's material never uses our stock. After Heat Treatment a ticked job goes to <b>CNC</b>, then <b>VMC</b>, then QC.
      </div>
      {!(flow.cutting || flow.forging || flow.trimming || flow.heatTreatment) && <div className="text-xs text-red" style={{ marginTop: 6 }}>Tick at least one process.</div>}
      <div className="section-label">Hardness</div>
      <label className={`check ${flow.hardnessRequired ? 'on' : ''}`}>
        <input type="checkbox" checked={flow.hardnessRequired} onChange={(e) => setFlow((x) => ({ ...x, hardnessRequired: e.target.checked }))} />
        This product needs a hardness check
      </label>
      {flow.hardnessRequired && (
        <div className="form-grid three" style={{ marginTop: 12 }}>
          <Field label="Required hardness — from" required>
            <NumInput value={hMin} onChange={setHMin} step="any" />
          </Field>
          <Field label="to" required>
            <NumInput value={hMax} onChange={setHMax} step="any" />
          </Field>
          <Field label="Scale">
            <select value={flow.hardnessScale} onChange={(e) => setFlow((x) => ({ ...x, hardnessScale: e.target.value as HardnessScale }))}>
              {(['HRB', 'HRC', 'HV', 'HB'] as const).map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </Field>
        </div>
      )}
      <div className="section-label">Stock</div>
      <div className="stock-line">
        {fromParts ? (
          <span className={`chip ${partsRow && partsRow.available > 0 ? 'chip-up' : 'chip-wait'}`}>
            Parts ready for {STAGE_LABEL[entry]}: {id ? `${fmtNum(partsRow?.available ?? 0)} PCS` : 'none yet'}
          </span>
        ) : (
          <span className={`chip ${rawRow && rawRow.free > 0 ? 'chip-up' : 'chip-wait'}`}>
            Raw bar free: {rawRow ? `${fmtNum(rawRow.free)} PCS` : 'none'}
            {rawRow && rawRow.reserved ? ` (${fmtNum(rawRow.reserved)} already planned)` : ''}
          </span>
        )}
        {id && <span className="chip">Finished goods available: {fmtNum(fgOnHand)} PCS</span>}
        {id && fromParts && (
          <button type="button" className="btn btn-subtle btn-sm" onClick={() => setAdjustParts(true)}>
            <PackageX size={14} /> Adjust parts stock
          </button>
        )}
      </div>
      {adjustParts && id && <PartsAdjustModal productId={id} stage={entry} name={f.name} stageLabel={STAGE_LABEL[entry]} available={stock.semiOf(id, entry)?.available ?? 0} onClose={() => setAdjustParts(false)} />}
      <div className="form-grid three" style={{ marginTop: 12 }}>
        {fromParts && (
          <Field label="Add stock now" hint={`Pieces already cut / forged that go into ${STAGE_LABEL[entry]}. Saved as stock of this product.`} error={addQty !== '' && !(Number(addQty) > 0 && Number.isInteger(Number(addQty))) ? 'Whole number' : null}>
            <NumInput value={addQty} onChange={setAddQty} suffix="PCS" />
          </Field>
        )}
        <Field label="Minimum stock" hint={fromParts ? 'A warning goes to the Director / Plant Head when the parts stock reaches this' : `Applies to ${f.material || 'the raw bar'} Ø${f.od || '—'} — a warning is sent when the free bar reaches this`}>
          <NumInput value={minDraft ?? (currentMin ? String(currentMin) : '')} onChange={setMinDraft} suffix="PCS" />
        </Field>
      </div>
      {(can('party_names') || can('sales_rates')) && (
        <>
          <div className="section-label">Commercial (confidential)</div>
          <div className="form-grid">
            {can('party_names') && (
              <Field label="Default Customer">
                <CustomerSelect value={f.defaultCustomer} onChange={(name) => set('defaultCustomer', name)} />
              </Field>
            )}
            {can('sales_rates') && (
              <Field label="Sales Rate" hint="₹ per piece">
                <NumInput value={f.salesRate} onChange={(v) => set('salesRate', v)} suffix="₹" step="any" />
              </Field>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}
