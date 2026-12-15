import * as api from '../db/api';
import { Conf, Write, canSee, searchable, useAccess, searchableCol, colOk } from '../auth/access';
import { useEffect, useMemo, useState } from 'react';
import { ClipboardList, Eye, FileSpreadsheet, FileText, Handshake, PackageOpen, Plus, Printer, Truck, X, Trash2 } from 'lucide-react';
import { printJobWorkReturn } from '../jobwork/print';
import { useStore } from '../store/StoreContext';
import { withDocNo } from '../db/client';
import { DocNoField, useDocNo } from '../components/DocNoField';
import { mayDeleteDispatch } from '../store/deletable';
import { dispatchGross, dispatchTare, fgAvailable, getProduct, isToday, round3 } from '../store/engine';
import { useProductFlows } from '../products/flow';
import type { Dispatch } from '../store/types';
import { Badge, Empty, Field, JobLink, Modal, PageHeader, rowTone, Search, SummaryLine, FilterMenu, Confirm } from '../components/ui';
import { tsFor } from '../components/NewJobModal';
import { printRouteCard } from '../components/routeCard';
import { fmtDate, fmtDateTime, fmtKg, fmtNum, matches, todayISO } from '../components/format';
import { exportPackingListXlsx, packSummary, printPackingList } from '../dispatch/packingList';
import { currentUserName } from '../auth/access';
import { DocButtons } from '../export/docOutput';
import * as docs from '../export/documents';
import { ListButtons } from '../export/docOutput';
import { FORM_FORMATS } from '../export/xlsxSheet';
import { DEFAULT_SCRAP_TYPES, EXTRAS_CHANGED, useDispatchExtras } from '../dispatch/extras';
import { usePaged } from '../components/Pager';

type Filter = 'all' | 'Ready for Dispatch' | 'Dispatched' | 'today';
type BagRow = { qty: string; gross: string; tare: string; crates: string; note: string; packedAt?: string };
const emptyBag = (): BagRow => ({ qty: '', gross: '', tare: '', crates: '', note: '' });

export function DispatchPage() {
  const { state, openTrace, openAction, run } = useStore();
  const pflow = useProductFlows();
  // the route card lists only the processes the job's product goes through
  const flowOfJob = (jobNo: string) => pflow.of(state.jobs.find((x) => x.jobNo === jobNo)?.productId ?? '');
  const soOf = (jobNo: string) => state.jobs.find((j) => j.jobNo === jobNo)?.salesOrderNo ?? '';
  const [deleting, setDeleting] = useState<Dispatch | null>(null);
  const { can, role } = useAccess();
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [custF, setCustF] = useState('all');
  const newDispatch = (fgId = '') => openAction({ kind: 'dispatch', fgId });
  const [shipping, setShipping] = useState<Dispatch | null>(null);
  const [viewing, setViewing] = useState<Dispatch | null>(null);

  const ds = state.dispatches;
  const today = ds.filter((d) => d.status === 'Dispatched' && isToday(d.dispatchedAt));
  const ready = ds.filter((d) => d.status === 'Ready for Dispatch');
  const shipped = ds.filter((d) => d.status === 'Dispatched');
  const customers = [...new Set(ds.map((d) => d.customer).filter(Boolean))].sort();
  const fgAvail = state.finishedGoods.reduce((t, f) => t + fgAvailable(f), 0);

  const rows = ds
    .filter((d) => (filter === 'all' ? true : filter === 'today' ? today.includes(d) : d.status === filter))
    .filter((d) => custF === 'all' || d.customer === custF)
    .filter((d) => matches(q, d.dispatchNo, d.jobNo, searchable(d.customer), searchableCol(d.vehicleNo, 'dispatch.vehicle'), getProduct(state, d.productId).name, searchable(d.invoiceNo, 'invoices')));
  const pg = usePaged(rows, rows.length);

  return (
    <>
      <PageHeader
        eyebrow="Workflow · Step 10 of 10"
        title="Dispatch"
        flow="dispatched"
        actions={
          <>
            <ListButtons doc={() => ({ filename: 'Dispatch-Register', title: 'Dispatch Register', form: FORM_FORMATS.report, rows: rows.map((x) => ({ no: x.dispatchNo, date: x.date, job: x.jobNo, order: soOf(x.jobNo), customer: canSee('party_names') ? x.customer : '', qty: x.qty, bags: x.bags.length, gross: dispatchGross(x), tare: dispatchTare(x), weight: x.weight, vehicle: colOk('dispatch.vehicle') ? x.vehicleNo : '', invoice: canSee('invoices') ? x.invoiceNo : '', status: x.status })), cols: [{ label: 'Dispatch No.', key: 'no' }, { label: 'Date', key: 'date', kind: 'date' }, { label: 'Job No.', key: 'job' }, { label: 'Sales Order', key: 'order' }, { label: 'Customer', key: 'customer', width: 26 }, { label: 'Qty (PCS)', key: 'qty', kind: 'num' }, { label: 'Bags', key: 'bags', kind: 'num' }, { label: 'Gross (KG)', key: 'gross', kind: 'num' }, { label: 'Crates / Bags (KG)', key: 'tare', kind: 'num' }, { label: 'Net Weight (KG)', key: 'weight', kind: 'num' }, { label: 'Vehicle', key: 'vehicle' }, { label: 'Invoice', key: 'invoice' }, { label: 'Status', key: 'status' }], totals: ['qty', 'gross', 'tare', 'weight'] })} />
            <button className="btn btn-primary" onClick={() => newDispatch()}>
              <Plus size={16} /> New Dispatch
            </button>
          </>
        }
      />
      <div className="card">
        <div className="card-head">
          <div>
            <h3>Dispatch Register</h3>
          </div>
          {(ds.length > 0 || fgAvail > 0) && (
            <div className="right">
              <SummaryLine
                items={[
                  { label: 'PCS dispatched today', value: fmtNum(today.reduce((t, d) => t + d.qty, 0)), tone: 'good' },
                  { label: `PCS dispatched in total (${fmtKg(round3(shipped.reduce((t, d) => t + d.weight, 0)))})`, value: fmtNum(shipped.reduce((t, d) => t + d.qty, 0)) },
                  { label: 'PCS in FG to dispatch', value: fmtNum(fgAvail), tone: 'info' },
                ]}
              />
            </div>
          )}
        </div>
        <div className="toolbar">
          <Search value={q} onChange={setQ} placeholder={can('party_names') ? 'Search dispatch, job, customer, vehicle…' : 'Search dispatch, job, vehicle…'} />
          <FilterMenu
            groups={[
              {
                label: 'Status',
                value: filter,
                onChange: (v) => setFilter(v as Filter),
                options: [
                  { value: 'all', label: 'All', count: ds.length },
                  ...(ready.length ? [{ value: 'Ready for Dispatch', label: 'Ready for Dispatch', count: ready.length }] : []),
                  { value: 'Dispatched', label: 'Dispatched', count: shipped.length },
                  { value: 'today', label: 'Today', count: today.length },
                ],
              },
              ...(can('party_names') && customers.length ? [{ label: 'Customer', value: custF, onChange: setCustF, options: [{ value: 'all', label: 'All customers' }, ...customers.map((c) => ({ value: c, label: c }))] }] : []),
            ]}
          />
        </div>
        {rows.length === 0 ? (
          <Empty icon={Truck} title="No dispatches in this view" text="Create a dispatch from available finished goods." action={<button className="btn btn-primary" onClick={() => newDispatch()}><Plus size={15} /> New Dispatch</button>} />
        ) : (
          <div className="table-wrap">
            <table className="tbl compact">
              <thead>
                <tr>
                  <th>Dispatch No.</th>
                  <th>Job No.</th>
                  <th>{can('party_names') ? 'Customer / Product' : 'Product'}</th>
                  <th className="r">Quantity</th>
                  <th className="r">Bags</th>
                  <th className="r">Weight</th>
                  <Conf col="dispatch.vehicle">
                    <th>Vehicle</th>
                  </Conf>
                  <th>Date</th>
                  <th>Status</th>
                  <th className="act">Action</th>
                </tr>
              </thead>
              <tbody>
                {pg.rows.map((d) => {
                  const p = getProduct(state, d.productId);
                  return (
                    <tr key={d.dispatchNo} className={rowTone(d.status)}>
                      <td className="nowrap">
                        <div className="mono strong">{d.dispatchNo}</div>
                        <Conf g="invoices">
                          <div className="sub">{d.invoiceNo}</div>
                        </Conf>
                      </td>
                      <td className="nowrap">
                        <JobLink jobNo={d.jobNo} />
                        {soOf(d.jobNo) && <div className="sub">Order {soOf(d.jobNo)}</div>}
                      </td>
                      <td style={{ maxWidth: 240 }}>
                        <Conf g="party_names">
                          <div className="strong" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={d.customer}>{d.customer}</div>
                        </Conf>
                        <div className="sub" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={p.name}>{p.name}</div>
                      </td>
                      <td className="r qty-cell">{fmtNum(d.qty)}</td>
                      <td className="r num nowrap">
                        {d.bags.length}
                        <div className="sub">{d.bags[0]?.qty} / bag</div>
                      </td>
                      <td className="r num nowrap">
                        {fmtKg(d.weight)}
                        {dispatchTare(d) > 0 && <div className="sub" title={`Gross ${fmtKg(dispatchGross(d))} − crates / bags ${fmtKg(dispatchTare(d))}`}>net · crates −{fmtKg(dispatchTare(d))}</div>}
                      </td>
                      <Conf col="dispatch.vehicle">
                        <td className="mono nowrap">{d.vehicleNo || <span className="muted">—</span>}</td>
                      </Conf>
                      <td className="nowrap">{fmtDate(d.date)}</td>
                      <td className="nowrap">
                        <Badge status={d.status} />
                        {d.status === 'Ready for Dispatch' && <div className="sub">Draft</div>}
                      </td>
                      <td className="nowrap">
                        <div className="icon-actions" style={{ gap: 6 }}>
                        {d.status === 'Ready for Dispatch' && (
                          <>
                            <button className="btn btn-sm btn-subtle" title="Open the draft: add or correct bags, then dispatch" onClick={() => openAction({ kind: 'dispatch', fgId: d.fgId, draftNo: d.dispatchNo })}>
                              <FileText size={13} /> Continue
                            </button>
                            <button className="btn btn-sm btn-success" onClick={() => setShipping(d)}>
                              <Truck size={13} /> Dispatch
                            </button>
                          </>
                        )}
                        <button className="icon-btn" title="Print process route card" onClick={() => printRouteCard(state, d.jobNo, flowOfJob(d.jobNo))}>
                          <ClipboardList size={16} />
                        </button>
                        {(() => {
                          const jw = state.jobWork.find((w) => w.jobNo === d.jobNo);
                          return jw ? (
                            <>
                            <DocButtons compact only="excel" build={(u) => docs.jobWorkReturnSpec(state, d, jw, u)} />
                            <button className="icon-btn" title="Print return challan (job work)" onClick={() => printJobWorkReturn(state, d, jw)}>
                              <Handshake size={16} />
                            </button>
                            </>
                          ) : null;
                        })()}
                        <button className="icon-btn" title="Packing list" onClick={() => setViewing(d)}>
                          <FileText size={16} />
                        </button>
                        <button className="icon-btn" title="View traceability" onClick={() => openTrace(d.jobNo)}>
                          <Eye size={16} />
                        </button>
                        {/* Plant Head only (migration 98): Supervisor, Operator, Accounts, QC and Viewer do not get the button at all */}
                        {mayDeleteDispatch(role) && (
                          <Write res="dispatch">
                            <button
                              className="icon-btn danger"
                             
                              title={d.status === 'Dispatched' ? 'Delete dispatch (Plant Head) — its pieces go back to Finished Goods' : 'Delete dispatch (Plant Head)'}
                              aria-label={`Delete ${d.dispatchNo}`}
                              onClick={() => setDeleting(d)}
                            >
                              <Trash2 size={16} />
                            </button>
                          </Write>
                        )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {pg.pager}
          </div>
        )}
      </div>

      {shipping && <ShipModal d={shipping} onClose={() => setShipping(null)} />}
      {viewing && <PackingList d={viewing} onClose={() => setViewing(null)} />}
      <Confirm
        open={!!deleting}
        title="Delete dispatch"
        message={
          !deleting ? '' : deleting.status === 'Dispatched' ? (
            <>
              Delete <b>{deleting.dispatchNo}</b>? It is marked <b>Dispatched</b>{deleting.vehicleNo ? <> on {deleting.vehicleNo}</> : null}. Use this only for a test or wrong entry.
              <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
                <li>its <b>{fmtNum(deleting.qty)} PCS</b> go back to available Finished Goods ({deleting.fgId})</li>
                <li>job card {deleting.jobNo} is back at Finished Goods; a sales order it completed is In Production again</li>
                <li>the quantity ledger gets a reversal line; a pending sales-bill draft in Accounting is removed</li>
              </ul>
            </>
          ) : (
            `Delete ${deleting.dispatchNo}? It has not left the plant, so its ${fmtNum(deleting.qty)} PCS go back to available finished goods.`
          )
        }
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => deleting && void run((ts) => api.deleteDispatch(deleting.dispatchNo, ts), { title: 'Dispatch deleted', message: `${deleting.dispatchNo} · ${fmtNum(deleting.qty)} PCS back to finished goods` })}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}

/**
 * Packing / dispatch as on the route card: Vehicle No. and one row per bag — Weight first (read off the scale), then Qty.
 * "Save as Draft" keeps the bags (and holds the pieces back in Finished Goods) so the packing can go on another day; the draft is
 * opened again from the Dispatch list ("Continue") and sent with "Dispatch" once it is complete.
 */
export function NewDispatchModal({ fgId: initial, draftNo, onClose }: { fgId: string; draftNo?: string; onClose: () => void }) {
  const { state, run, busy } = useStore();
  const draft = draftNo ? state.dispatches.find((x) => x.dispatchNo === draftNo && x.status === 'Ready for Dispatch') : undefined;
  // the draft's own lot stays in the list even when all of it is held by the draft
  const lots = state.finishedGoods.filter((f) => fgAvailable(f) > 0 || f.id === draft?.fgId);
  const [fgId, setFgId] = useState(draft?.fgId ?? lots.find((f) => f.id === initial)?.id ?? lots[0]?.id ?? '');
  const fg = lots.find((f) => f.id === fgId);
  const product = fg ? getProduct(state, fg.productId) : null;
  // what this dispatch may hold: the free stock, plus what the draft already holds
  const avail = fg ? fgAvailable(fg) + (draft && draft.fgId === fg.id ? draft.qty : 0) : 0;
  const doc = useDocNo('dispatch', !draft);
  const [vehicle, setVehicle] = useState(draft?.vehicleNo ?? '');
  const [date, setDate] = useState(draft?.date ?? todayISO());
  // one row per bag / package: gross (scale) weight, empty crate / bag weight, qty, optional crate count and note.
  // packedAt: when a bag of the draft was first saved — sent back so the database keeps that time.
  const [bags, setBags] = useState<BagRow[]>(() =>
    draft && draft.bags.length
      ? draft.bags.map((b) => ({
          qty: String(b.qty),
          // a bag saved before tare existed: its weight was the scale reading
          gross: b.gross ? String(b.gross) : b.weight ? String(b.weight) : '',
          tare: b.tare ? String(b.tare) : '',
          crates: b.crates != null ? String(b.crates) : '',
          note: b.note ?? '',
          packedAt: b.packedAt,
        }))
      : [emptyBag()],
  );

  const unitKg = product?.finishedWeight ?? 0;
  const rows = bags.map((b) => {
    const q = Number(b.qty);
    const grossN = Number(b.gross);
    const weighed = grossN > 0;
    const autoKg = q > 0 ? round3(q * unitKg) : 0;
    const gross = weighed ? round3(grossN) : autoKg; // the scale weight of the bag; without one it is estimated from the pieces
    const empty = b.qty.trim() === '' && b.gross.trim() === '';
    const qtyHint = !(q > 0) && weighed && unitKg > 0 ? Math.round(gross / unitKg) : 0; // a bag weighed but not counted yet: the pieces it should hold
    const grossBad = b.gross.trim() !== '' && !(grossN >= 0);
    const qtyBad = !(q > 0) || !Number.isInteger(q);
    return { q, gross, weighed, autoKg, qtyHint, empty, qtyBad: !empty && qtyBad, grossBad: !empty && grossBad };
  });
  const used = rows.map((r, i) => ({ ...r, src: bags[i] })).filter((r) => !r.empty);
  const totalQty = used.reduce((t, r) => t + (r.q > 0 ? r.q : 0), 0);
  const totalGross = round3(used.reduce((t, r) => t + r.gross, 0));

  // EMPTY CRATES (optional, weighed on their own): NET weight = total gross weight − total weight of the empty crates
  const [showCrates, setShowCrates] = useState(false);
  const [crates, setCrates] = useState<{ qty: string; weight: string }[]>([]);
  const crateLines = crates.filter((c) => c.qty.trim() !== '' || c.weight.trim() !== '');
  const crateQty = crateLines.reduce((t, c) => t + (Number(c.qty) || 0), 0);
  const crateKg = round3(crateLines.reduce((t, c) => t + (Number(c.weight) || 0), 0));
  const cratesBad = crateLines.some((c) => !(Number(c.weight) >= 0) || c.weight.trim() === '' || (c.qty.trim() !== '' && !(Number.isInteger(Number(c.qty)) && Number(c.qty) >= 0)));
  const totalKg = round3(Math.max(0, totalGross - crateKg)); // NET weight — what is saved as the dispatch weight
  const netBad = crateKg > totalGross;

  // SCRAP (optional): per type, lines of bag + weight, each type with its subtotal; ADDED (not subtracted), shown beside the net weight
  const prior = useDispatchExtras();
  const [showScrap, setShowScrap] = useState(false);
  const [scrap, setScrap] = useState<{ type: string; rows: { bag: string; weight: string }[] }[]>([]);
  const scrapTypes = useMemo(() => [...new Set([...DEFAULT_SCRAP_TYPES, ...prior.items.flatMap((x) => x.scrap.map((l) => l.type))])], [prior.items]);
  const scrapLines = scrap.flatMap((g) => g.rows.filter((r) => r.weight.trim() !== '' || r.bag.trim() !== '').map((r) => ({ type: g.type.trim(), bag: r.bag.trim() === '' ? undefined : Number(r.bag), weight: Number(r.weight) })));
  const scrapBad = scrap.some((g) => g.rows.some((r) => (r.weight.trim() !== '' || r.bag.trim() !== '') && (!(Number(r.weight) > 0) || g.type.trim() === '')));
  const scrapTotal = round3(scrapLines.reduce((t, l) => t + (l.weight > 0 ? l.weight : 0), 0));
  // what a draft already holds
  const loaded = useMemo(() => (draft ? prior.of(draft.dispatchNo) : undefined), [draft, prior.items]);
  const [seeded, setSeeded] = useState(false);
  useEffect(() => {
    if (seeded || !loaded) return;
    setSeeded(true);
    if (loaded.crates.length) {
      setShowCrates(true);
      setCrates(loaded.crates.map((c) => ({ qty: c.qty ? String(c.qty) : '', weight: String(c.weight) })));
    }
    if (loaded.scrap.length) {
      setShowScrap(true);
      const by = new Map<string, { bag: string; weight: string }[]>();
      for (const l of loaded.scrap) by.set(l.type, [...(by.get(l.type) ?? []), { bag: l.bag != null ? String(l.bag) : '', weight: String(l.weight) }]);
      setScrap([...by.entries()].map(([type, rows]) => ({ type, rows })));
    }
  }, [loaded, seeded]);

  const over = totalQty > avail;
  const anyBad = used.some((r) => r.qtyBad || r.grossBad) || cratesBad || netBad || scrapBad;
  const bagsOk = !!fg && used.length > 0 && totalQty > 0 && !over && !anyBad;
  const invalid = !bagsOk || !vehicle.trim();
  const payloadBags = () =>
    used.map((r) => ({
      qty: r.q,
      weight: r.gross, // the scale weight of the bag; the crates are taken off the dispatch total (Net = Gross − Empty Crates)
      ...(r.src.note.trim() ? { note: r.src.note.trim() } : {}),
      ...(r.src.packedAt ? { packedAt: r.src.packedAt } : {}),
    }));
  const extras = (no: string) => api.saveDispatchExtras(no, crateLines.map((c) => ({ qty: Number(c.qty) || 0, weight: Number(c.weight) || 0 })), scrapLines).then(() => window.dispatchEvent(new Event(EXTRAS_CHANGED)));

  const setBag = (i: number, k: 'qty' | 'gross' | 'tare' | 'crates' | 'note', v: string) => setBags((list) => list.map((b, j) => (j === i ? { ...b, [k]: v } : b)));

  const saveDraft = async () => {
    const run1 = () =>
      run(async (now) => {
        const no = await api.saveDispatchDraft(draft?.dispatchNo ?? null, { fgId, vehicleNo: vehicle, date, bags: payloadBags() }, tsFor(date, now));
        await extras(String(no ?? draft?.dispatchNo));
      }, {
        title: 'Draft saved',
        message: `${fmtNum(totalQty)} PCS in ${used.length} bag${used.length === 1 ? '' : 's'} (${totalKg.toFixed(3)} KG net) — open it from Dispatch → Continue to go on.`,
      });
    const ok = draft ? await run1() : await withDocNo(doc.custom, run1);
    if (ok) onClose();
  };

  const submit = async () => {
    const ok = draft
      ? await run(
          async (now) => {
            // the draft as it is on the form now, then sent
            await api.saveDispatchDraft(draft.dispatchNo, { fgId, vehicleNo: vehicle, date, bags: payloadBags() }, tsFor(date, now));
            await api.markDispatched(draft.dispatchNo, vehicle, tsFor(date, now));
            await extras(draft.dispatchNo);
          },
          { title: 'Goods dispatched', message: `${draft.dispatchNo}: ${fmtNum(totalQty)} PCS in ${used.length} bag${used.length === 1 ? '' : 's'} on ${vehicle.toUpperCase()}.` },
        )
      : await withDocNo(doc.custom, () =>
          run(async (now) => {
            const no = await api.createDispatch({ fgId, vehicleNo: vehicle, date, status: 'Dispatched', bags: payloadBags() }, tsFor(date, now));
            if (crateLines.length || scrapLines.length) await extras(String(no));
          }, {
            title: 'Goods dispatched',
            message: `${totalQty} PCS in ${used.length} bag${used.length === 1 ? '' : 's'} on ${vehicle.toUpperCase()}.`,
          }),
        );
    if (ok) onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      icon={Truck}
      title={draft ? `Dispatch — ${draft.dispatchNo} (draft)` : 'Dispatch'}
      subtitle={draft ? 'Continue packing: add or correct bags, then Dispatch — or save the draft again.' : 'Bag-wise packing, as on the route card.'}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-subtle" disabled={!bagsOk || busy} onClick={() => void saveDraft()} title="Keep the bags and hold the pieces; dispatch later">
            <FileText size={15} /> Save as Draft
          </button>
          <button className="btn btn-success" disabled={invalid || busy} onClick={() => void submit()}>
            <Truck size={15} /> Dispatch {totalQty > 0 ? `${fmtNum(totalQty)} PCS` : ''}
          </button>
        </>
      }
    >
      {draftNo && !draft ? (
        <Empty icon={PackageOpen} title="This draft is no longer open" text={`${draftNo} has already been dispatched or deleted.`} />
      ) : lots.length === 0 ? (
        <Empty icon={PackageOpen} title="No finished goods available" text="Complete QC on a job to add stock to Finished Goods." />
      ) : (
        <>
          {draft && (
            <div className="callout info" style={{ marginBottom: 14 }}>
              <FileText size={16} />
              <div>
                Draft saved with <b>{fmtNum(draft.qty)} PCS</b> in {draft.bags.length} bag{draft.bags.length === 1 ? '' : 's'} ({fmtKg(draft.weight)} net). These pieces are held for this dispatch.
              </div>
            </div>
          )}
          <div className="form-grid three">
            {draft ? (
              <Field label="Dispatch No.">
                <input className="input" readOnly value={draft.dispatchNo} />
              </Field>
            ) : (
              <DocNoField label="Dispatch No." no={doc.no} setNo={doc.setNo} />
            )}
            <Field label="Job Card No." required hint={product ? `${product.name} · ${fmtNum(avail)} PCS available` : undefined}>
              <select value={fgId} disabled={!!draft} onChange={(e) => setFgId(e.target.value)}>
                {lots.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.jobNo} · {getProduct(state, f.productId).name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Date">
              <input className="input" type="date" max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label="Vehicle No." required hint="Needed to Dispatch — not for a draft">
              <input className="input mono" placeholder="GJ13AX3059" value={vehicle} onChange={(e) => setVehicle(e.target.value.toUpperCase())} />
            </Field>
          </div>

          <div className="bag-scroll">
            <table className="bag-tbl disp-items">
              <thead>
                <tr>
                  <th>Bag No.</th>
                  <th>Qty (nags)</th>
                  <th>Weight — gross (KG)</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {bags.map((b, i) => {
                  const r = rows[i];
                  return (
                    <tr key={i}>
                      <td className="muted">
                        {i + 1}
                        {b.packedAt && <div className="sub" title="Packed (first saved) at">{fmtDateTime(b.packedAt)}</div>}
                      </td>
                      <td>
                        <input className={`input num ${r.qtyBad ? 'bad' : ''}`} type="number" inputMode="numeric" min={1} value={b.qty} placeholder={r.qtyHint ? `≈ ${r.qtyHint}` : ''} onChange={(e) => setBag(i, 'qty', e.target.value)} aria-label={`Bag ${i + 1} quantity`} />
                      </td>
                      <td>
                        <input className={`input num ${r.grossBad ? 'bad' : ''}`} type="number" inputMode="decimal" min={0} step="any" value={b.gross} placeholder={r.autoKg ? String(r.autoKg) : '0.000'} onChange={(e) => setBag(i, 'gross', e.target.value)} aria-label={`Bag ${i + 1} gross weight`} />
                      </td>
                      <td>
                        {bags.length > 1 && (
                          <button className="icon-btn" title="Remove bag" onClick={() => setBags((list) => list.filter((_, j) => j !== i))}>
                            <X size={15} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td>
                    <button className="btn btn-sm btn-soft" onClick={() => setBags((list) => [...list, emptyBag()])}>
                      <Plus size={14} /> Add bag
                    </button>
                  </td>
                  <td className={`strong num ${over ? 'loss' : ''}`}>{fmtNum(totalQty)}</td>
                  <td className="strong num">{totalGross.toFixed(3)} KG</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="disp-opt">
            {!showCrates && (
              <button type="button" className="btn btn-sm btn-subtle" onClick={() => { setShowCrates(true); setCrates((l) => (l.length ? l : [{ qty: '', weight: '' }])); }}>
                <Plus size={14} /> Empty Crates
              </button>
            )}
            {!showScrap && (
              <button type="button" className="btn btn-sm btn-subtle" onClick={() => { setShowScrap(true); setScrap((l) => (l.length ? l : [{ type: DEFAULT_SCRAP_TYPES[0], rows: [{ bag: '', weight: '' }] }])); }}>
                <Plus size={14} /> Scrap
              </button>
            )}
          </div>

          {showCrates && (
            <div className="disp-block">
              <div className="disp-block-head">
                <b>Empty Crates</b>
                <span className="muted text-sm">Weighed on their own — their weight is taken off the gross weight</span>
                <button type="button" className="icon-btn" title="Remove the empty crates" aria-label="Remove the empty crates" onClick={() => { setShowCrates(false); setCrates([]); }}><X size={15} /></button>
              </div>
              <table className="bag-tbl disp-items">
                <thead><tr><th>#</th><th>Crate qty (nags)</th><th>Weight (KG)</th><th /></tr></thead>
                <tbody>
                  {crates.map((c, i) => (
                    <tr key={i}>
                      <td className="muted">{i + 1}</td>
                      <td><input className="input num" type="number" inputMode="numeric" min={0} step={1} value={c.qty} onChange={(e) => setCrates((l) => l.map((x, k) => (k === i ? { ...x, qty: e.target.value } : x)))} aria-label={`Crate line ${i + 1} quantity`} /></td>
                      <td><input className="input num" type="number" inputMode="decimal" min={0} step="any" value={c.weight} onChange={(e) => setCrates((l) => l.map((x, k) => (k === i ? { ...x, weight: e.target.value } : x)))} aria-label={`Crate line ${i + 1} weight`} /></td>
                      <td>{crates.length > 1 && <button className="icon-btn" aria-label="Remove line" onClick={() => setCrates((l) => l.filter((_, k) => k !== i))}><X size={15} /></button>}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td><button className="btn btn-sm btn-soft" onClick={() => setCrates((l) => [...l, { qty: '', weight: '' }])}><Plus size={14} /> Add crate</button></td>
                    <td className="strong num">{fmtNum(crateQty)}</td>
                    <td className="strong num">{crateKg.toFixed(3)} KG</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {showScrap && (
            <div className="disp-block">
              <div className="disp-block-head">
                <b>Scrap</b>
                <span className="muted text-sm">Added, not subtracted — shown beside the net weight</span>
                <button type="button" className="icon-btn" title="Remove the scrap" aria-label="Remove the scrap" onClick={() => { setShowScrap(false); setScrap([]); }}><X size={15} /></button>
              </div>
              <datalist id="scrap-types">{scrapTypes.map((t) => <option key={t} value={t} />)}</datalist>
              {scrap.map((g, gi) => {
                const sub = round3(g.rows.reduce((t, r) => t + (Number(r.weight) > 0 ? Number(r.weight) : 0), 0));
                return (
                  <div className="disp-scrap" key={gi}>
                    <div className="disp-scrap-head">
                      <input className="input" list="scrap-types" value={g.type} placeholder="Scrap type — choose or type a new one" onChange={(e) => setScrap((l) => l.map((x, k) => (k === gi ? { ...x, type: e.target.value } : x)))} aria-label="Scrap type" />
                      <span className="strong num">{sub.toFixed(3)} KG</span>
                      <button className="icon-btn" title="Remove this scrap type" aria-label="Remove this scrap type" onClick={() => setScrap((l) => l.filter((_, k) => k !== gi))}><X size={15} /></button>
                    </div>
                    <table className="bag-tbl disp-items">
                      <thead><tr><th>Bag</th><th>Weight (KG)</th><th /></tr></thead>
                      <tbody>
                        {g.rows.map((r, ri) => (
                          <tr key={ri}>
                            <td><input className="input num" type="number" inputMode="numeric" min={1} value={r.bag} placeholder="Bag no." onChange={(e) => setScrap((l) => l.map((x, k) => (k === gi ? { ...x, rows: x.rows.map((y, m) => (m === ri ? { ...y, bag: e.target.value } : y)) } : x)))} aria-label="Scrap bag number" /></td>
                            <td><input className="input num" type="number" inputMode="decimal" min={0} step="any" value={r.weight} onChange={(e) => setScrap((l) => l.map((x, k) => (k === gi ? { ...x, rows: x.rows.map((y, m) => (m === ri ? { ...y, weight: e.target.value } : y)) } : x)))} aria-label="Scrap weight" /></td>
                            <td>{g.rows.length > 1 && <button className="icon-btn" aria-label="Remove line" onClick={() => setScrap((l) => l.map((x, k) => (k === gi ? { ...x, rows: x.rows.filter((_, m) => m !== ri) } : x)))}><X size={15} /></button>}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot><tr><td colSpan={3}><button className="btn btn-sm btn-soft" onClick={() => setScrap((l) => l.map((x, k) => (k === gi ? { ...x, rows: [...x.rows, { bag: '', weight: '' }] } : x)))}><Plus size={14} /> Add bag</button></td></tr></tfoot>
                    </table>
                  </div>
                );
              })}
              <button className="btn btn-sm btn-subtle" onClick={() => setScrap((l) => [...l, { type: '', rows: [{ bag: '', weight: '' }] }])}><Plus size={14} /> Add another scrap type</button>
            </div>
          )}

          <div className="disp-sum">
            <div><span>Qty (nags)</span><b>{fmtNum(totalQty)}</b></div>
            <div><span>Gross weight</span><b>{totalGross.toFixed(3)} KG</b></div>
            {showCrates && <div><span>Empty crates</span><b>− {crateKg.toFixed(3)} KG</b></div>}
            <div className="disp-net"><span>Net weight</span><b>{totalKg.toFixed(3)} KG</b></div>
            {showScrap && <div className="disp-scrap-total"><span>Scrap total</span><b>{scrapTotal.toFixed(3)} KG</b></div>}
          </div>
          {over && <div className="callout err">Total {fmtNum(totalQty)} is more than the {fmtNum(avail)} available for this job.</div>}
          {used.some((r) => r.qtyBad) && <div className="callout warn">Enter the Qty (nags) for every bag that has a weight — or clear the bag.</div>}
          {cratesBad && <div className="callout warn">Every empty-crate line needs a weight; the quantity must be a whole number.</div>}
          {netBad && <div className="callout err">The empty crates weigh more than the gross weight of the bags.</div>}
          {scrapBad && <div className="callout warn">Every scrap line needs a type and a weight above 0.</div>}
        </>
      )}
    </Modal>
  );
}

function ShipModal({ d, onClose }: { d: Dispatch; onClose: () => void }) {
  const { run } = useStore();
  const [vehicle, setVehicle] = useState(d.vehicleNo);
  return (
    <Modal
      open
      onClose={onClose}
      title={`Dispatch ${d.dispatchNo}`}
      subtitle={`${d.qty} PCS · ${d.bags.length} bags · ${fmtKg(d.weight)} ${canSee('party_names') ? ` → ${d.customer}` : ''}`}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-success"
            disabled={!vehicle.trim()}
            onClick={async () => {
              if (await run((ts) => api.markDispatched(d.dispatchNo, vehicle, ts), { title: 'Goods dispatched', message: `${d.dispatchNo}: ${d.qty} PCS left on ${vehicle.toUpperCase()}.` })) onClose();
            }}
          >
            <Truck size={15} /> Confirm Dispatch
          </button>
        </>
      }
    >
      <Field label="Vehicle Number" required>
        <input className="input mono" autoFocus placeholder="GJ05AB1234" value={vehicle} onChange={(e) => setVehicle(e.target.value.toUpperCase())} />
      </Field>
    </Modal>
  );
}

function PackingList({ d, onClose }: { d: Dispatch; onClose: () => void }) {
  const { state, toast } = useStore();
  const pflow = useProductFlows();
  // the route card lists only the processes the job's product goes through
  const flowOfJob = (jobNo: string) => pflow.of(state.jobs.find((x) => x.jobNo === jobNo)?.productId ?? '');
  const p = getProduct(state, d.productId);
  const tare = dispatchTare(d);
  const ex = useDispatchExtras().of(d.dispatchNo);
  const sm = packSummary(d, ex);
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={`Packing List — ${d.dispatchNo}`}
      subtitle={canSee('party_names') ? `${d.customer} · ${fmtDate(d.date)}` : fmtDate(d.date)}
      footer={
        <>
          <DocButtons only="excel" build={(u) => docs.routeCardSpec(state, d.jobNo, u, flowOfJob(d.jobNo))} />
          <button className="btn" onClick={() => printRouteCard(state, d.jobNo, flowOfJob(d.jobNo))}>
            <ClipboardList size={15} /> Print Route Card
          </button>
          <button className="btn" onClick={() => void exportPackingListXlsx(state, d, currentUserName(), ex).catch((e) => toast({ kind: 'error', title: 'Could not export', message: e instanceof Error ? e.message : String(e) }))}>
            <FileSpreadsheet size={15} /> Excel
          </button>
          <button className="btn btn-primary" onClick={() => printPackingList(state, d, ex)}>
            <Printer size={15} /> Print / PDF
          </button>
        </>
      }
    >
      <div className="info-strip">
        <div>
          <div className="l">Job No.</div>
          <div className="v mono">{d.jobNo}</div>
        </div>
        <div>
          <div className="l">Product</div>
          <div className="v">{p.name}</div>
        </div>
        <Conf col="dispatch.vehicle">
          <div>
            <div className="l">Vehicle</div>
            <div className="v mono">{d.vehicleNo || '—'}</div>
          </div>
        </Conf>
        <Conf g="invoices">
          <div>
            <div className="l">Invoice</div>
            <div className="v mono">{d.invoiceNo}</div>
          </div>
        </Conf>
        <Conf g="sales_rates">
          <div>
            <div className="l">Amount</div>
            <div className="v mono">{d.salesRate ? `₹ ${(d.qty * d.salesRate).toLocaleString('en-IN')}` : '—'}</div>
          </div>
        </Conf>
        <div>
          <div className="l">Status</div>
          <div className="v">
            <Badge status={d.status} />
          </div>
        </div>
      </div>
      <table className="tbl">
        <thead>
          <tr>
            <th>Bag No.</th>
            <th>Product</th>
            <th>Job No.</th>
            <th className="r">Qty (nags)</th>
            {tare > 0 && <th className="r">Gross</th>}
            {tare > 0 && <th className="r">Crate / Bag</th>}
            <th className="r">{tare > 0 ? 'Net Weight' : 'Gross Weight'}</th>
          </tr>
        </thead>
        <tbody>
          {d.bags.map((b) => (
            <tr key={b.no}>
              <td className="mono">
                {d.dispatchNo}/B{String(b.no).padStart(2, '0')}
                {(b.packedAt || b.note) && <div className="sub">{[b.packedAt ? fmtDateTime(b.packedAt) : '', b.crates != null ? `${b.crates} crate${b.crates === 1 ? '' : 's'}` : '', b.note ?? ''].filter(Boolean).join(' · ')}</div>}
              </td>
              <td>{p.name}</td>
              <td className="mono">{d.jobNo}</td>
              <td className="r qty-cell">{b.qty} PCS</td>
              {tare > 0 && <td className="r num">{round3(b.weight + (b.tare ?? 0)).toFixed(3)} KG</td>}
              {tare > 0 && <td className="r num muted">{(b.tare ?? 0).toFixed(3)} KG</td>}
              <td className="r num">{b.weight.toFixed(3)} KG</td>
            </tr>
          ))}
          <tr>
            <td colSpan={3} className="strong">
              Total ({d.bags.length} bags)
            </td>
            <td className="r qty-cell">{d.qty} PCS</td>
            {tare > 0 && <td className="r num">{dispatchGross(d).toFixed(3)} KG</td>}
            {tare > 0 && <td className="r num muted">{tare.toFixed(3)} KG</td>}
            <td className="r strong num">{(tare > 0 ? d.weight : sm.gross).toFixed(3)} KG</td>
          </tr>
        </tbody>
      </table>
      {tare === 0 && (sm.crates.weight > 0 || sm.scrapTotal > 0) && (
        <div className="info-strip" style={{ marginTop: 14 }}>
          <div><div className="l">Total Nags</div><div className="v">{fmtNum(d.qty)}</div></div>
          <div><div className="l">Gross Weight</div><div className="v mono">{sm.gross.toFixed(3)} KG</div></div>
          {sm.crates.weight > 0 && <div><div className="l">Empty Crates</div><div className="v mono">{sm.crates.qty} · {sm.crates.weight.toFixed(3)} KG</div></div>}
          {sm.crates.weight > 0 && <div><div className="l">Net Weight</div><div className="v mono">{d.weight.toFixed(3)} KG</div></div>}
          {sm.scrapTotal > 0 && <div><div className="l">Scrap Total</div><div className="v mono">{sm.scrapTotal.toFixed(3)} KG</div></div>}
        </div>
      )}
      {sm.scrap.length > 0 && (
        <table className="tbl" style={{ marginTop: 12 }}>
          <thead><tr><th>Scrap type</th><th className="r">Bags</th><th className="r">Weight</th></tr></thead>
          <tbody>
            {sm.scrap.map((g) => <tr key={g.type}><td>{g.type}</td><td className="r num">{g.bags}</td><td className="r num">{g.weight.toFixed(3)} KG</td></tr>)}
            <tr><td className="strong">Scrap Total</td><td /><td className="r strong num">{sm.scrapTotal.toFixed(3)} KG</td></tr>
          </tbody>
        </table>
      )}
    </Modal>
  );
}
