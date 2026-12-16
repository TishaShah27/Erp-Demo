import * as api from '../db/api';
import { useMemo, useState } from 'react';
import { Eye, Handshake, Pencil, Plus, Printer, Trash2 } from 'lucide-react';
import { Conf, Write, canSee, currentUserName, searchable, useAccess } from '../auth/access';
import { useStore } from '../store/StoreContext';
import { CustomerSelect } from '../masters/CustomerSelect';
import { STAGE_LABEL } from '../store/engine';
import { MATERIAL_FAMILIES, findMaterial, pieceWeightKg } from '../store/materials';
import { jobWorkDeleteReason } from '../store/deletable';
import { Confirm, Empty, Field, FilterMenu, JobLink, Modal, NumInput, PageHeader, Search, Tabs } from '../components/ui';
import { JobCardReport } from '../jobwork/JobCardReport';
import { useStock } from '../stock/service';
import { fmtDate, fmtNum, matches, todayISO } from '../components/format';
import { BASIS_LABEL, printJobWorkReceipt, processText } from '../jobwork/print';
import { PartyInventory, lineText } from '../jobwork/PartyInventory';
import { receivedPcsText } from '../jobwork/lineText';
import { inr } from '../sales/print';
import type { JobWork } from '../store/types';
import { useTabAccess } from '../auth/tabs';
import { DocButtons } from '../export/docOutput';
import * as docs from '../export/documents';
import { ListButtons } from '../export/docOutput';
import { FORM_FORMATS } from '../export/xlsxSheet';
import { usePaged } from '../components/Pager';
import { HT_JOB_WORK_PRODUCT } from '../jobwork/htItem';
import { RECEIPTS_CHANGED, deleteReceipt, useReceipts, type WorkReceipt } from '../jobwork/receipts';
import { ScrapBagsEditor, sameScrap, scrapCheck, scrapRowsOf, type ScrapRow } from '../jobwork/ScrapBags';

type Proc = JobWork['processes'];
const PROCESSES: { key: keyof Proc; label: string }[] = [
  { key: 'cutting', label: 'Cutting' },
  { key: 'forging', label: 'Forging' },
  { key: 'trimming', label: 'Trimming' },
  { key: 'heatTreatment', label: 'Heat Treatment' },
];

// ============================================================== the list ===
/** Workflow → Job Work: customers' parts that come in for only some of the processes. */
export function JobWorkPage() {
  const { state, openAction, openTrace, run } = useStore();
  const [q, setQ] = useState('');
  const [stageF, setStageF] = useState('all');
  const [srcF, setSrcF] = useState('all');
  const [deleting, setDeleting] = useState<JobWork | null>(null);
  const [editing, setEditing] = useState<JobWork | null>(null);
  const [tab0, setTab] = useState<'batches' | 'party' | 'report'>('batches');
  const ta = useTabAccess('job_work', ['batches', 'party', 'report'] as const);
  const tab = ta.pick(tab0);

  const jobOf = (w: JobWork) => state.jobs.find((j) => j.jobNo === w.jobNo);
  const list = useMemo(() => [...state.jobWork].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.jobNo.localeCompare(a.jobNo)), [state.jobWork]);
  const rows = list
    .filter((w) => stageF === 'all' || jobOf(w)?.currentStage === stageF)
    .filter((w) => srcF === 'all' || w.materialSource === srcF)
    .filter((w) => matches(q, w.jobNo, w.receiptNo, w.challanNo, w.itemDescription, w.itemName, w.material, state.products.find((p) => p.id === jobOf(w)?.productId)?.name, searchable(jobOf(w)?.customer)));
  const pg = usePaged(rows, rows.length);
  const stages = [...new Set(list.map((w) => jobOf(w)?.currentStage).filter(Boolean))] as string[];

  const add = (
    <button className="btn btn-primary" onClick={() => openAction({ kind: 'jobWork' })}>
      <Plus size={15} /> Receive Parts
    </button>
  );

  return (
    <>
      <PageHeader eyebrow="Accounting" title="Job Work In" actions={list.length > 0 ? <><ListButtons doc={() => ({ filename: 'Job-Work-In', title: 'Job Work In', form: FORM_FORMATS.report, rows: rows.map((w) => ({ job: w.jobNo, challan: w.challanNo, date: w.challanDate, item: lineText(w) || w.itemDescription, customer: canSee('party_names') ? jobOf(w)?.customer : '', qty: w.qtyEstimated ? '' : w.receivedQty, weight: w.receivedWeight, scrap: w.scrapWeight || '', source: w.materialSource === 'customer' ? 'Customer material' : 'Our material', stage: jobOf(w)?.currentStage })), cols: [{ label: 'Job No.', key: 'job' }, { label: 'Challan No.', key: 'challan' }, { label: 'Challan Date', key: 'date', kind: 'date' }, { label: 'Item', key: 'item', width: 28 }, { label: 'Customer', key: 'customer', width: 24 }, { label: 'Received (PCS)', key: 'qty', kind: 'num' }, { label: 'Weight (KG)', key: 'weight', kind: 'num' }, { label: 'Scrap (KG)', key: 'scrap', kind: 'num' }, { label: 'Material', key: 'source', width: 18 }, { label: 'Now at', key: 'stage' }], totals: ['qty', 'weight', 'scrap'] })} /><Write res="job_work">{add}</Write></> : undefined} />
      <div style={{ marginBottom: 16 }}>
        <Tabs value={tab} onChange={setTab} items={ta.only([{ value: 'batches', label: 'Job Work In', count: list.length }, { value: 'party', label: 'Party Inventory' }, { value: 'report', label: 'Job Card Report' }])} />
      </div>
      {tab === 'batches' && <WaitingReceipts />}
      {tab === 'report' ? (
        <JobCardReport />
      ) : tab === 'party' ? (
        <PartyInventory />
      ) : (
      <div className="card">
        {list.length === 0 ? (
          <Empty icon={Handshake} title="No job work yet" text="Customers' parts received for only some of the processes appear here." action={<Write res="job_work">{add}</Write>} />
        ) : (
          <>
            <div className="toolbar">
              <Search value={q} onChange={setQ} placeholder={canSee('party_names') ? 'Search job, customer, challan, item…' : 'Search job, challan, item…'} />
              <FilterMenu
                groups={[
                  { label: 'Now at', value: stageF, onChange: setStageF, options: [{ value: 'all', label: 'All stages' }, ...stages.map((s) => ({ value: s, label: STAGE_LABEL[s as keyof typeof STAGE_LABEL] ?? s, count: list.filter((w) => jobOf(w)?.currentStage === s).length }))] },
                  { label: 'Material', value: srcF, onChange: setSrcF, options: [{ value: 'all', label: 'All' }, { value: 'customer', label: "Customer's material" }, { value: 'own', label: 'Our material' }] },
                ]}
              />
            </div>
            {rows.length === 0 ? (
              <Empty icon={Handshake} title="No matches" text="Try a different search or filter." />
            ) : (
              <div className="table-wrap">
                <table className="tbl compact jw-list">
                  <thead>
                    <tr>
                      <th>Job No.</th>
                      <Conf g="party_names">
                        <th>Customer</th>
                      </Conf>
                      <th>Challan</th>
                      <th>Item</th>
                      <th className="r">Received</th>
                      <th>Work</th>
                      <th>Material</th>
                      <th>Now at</th>
                      <Conf g="sales_rates">
                        <th className="r">Charges</th>
                      </Conf>
                      <th className="act">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pg.rows.map((w) => {
                      const job = jobOf(w);
                      const p = state.products.find((x) => x.id === job?.productId);
                      const reason = jobWorkDeleteReason(state, w.jobNo);
                      return (
                        <tr key={w.jobNo}>
                          <td className="nowrap">
                            <JobLink jobNo={w.jobNo} />
                          </td>
                          <Conf g="party_names">
                            <td className="strong jw-cust">{job?.customer || '—'}</td>
                          </Conf>
                          <td>
                            <div className="mono">{w.challanNo || '—'}</div>
                            <div className="sub">{w.challanDate ? fmtDate(w.challanDate) : ''}</div>
                          </td>
                          <td className="jw-item">
                            {lineText(w) ? (
                              <>
                                <div className="strong" title={lineText(w)}>{lineText(w)}</div>
                                <div className="sub" title={`${p?.name ?? ''}${w.receiptNo && w.receiptNo !== w.jobNo ? ` · receipt ${w.receiptNo}` : ''}`}>→ {p?.name ?? '—'}{w.receiptNo && w.receiptNo !== w.jobNo ? ` · receipt ${w.receiptNo}` : ''}</div>
                              </>
                            ) : (
                              <>
                                <div className="strong">{p?.name ?? '—'}</div>
                                {w.itemDescription && <div className="sub">{w.itemDescription}</div>}
                              </>
                            )}
                          </td>
                          <td className="r num nowrap">
                            {w.qtyEstimated ? (
                              <>
                                {w.receivedWeight} KG
                                <div className="sub" title="Received by weight — the pieces are counted at Cutting">≈ {fmtNum(w.receivedQty)} PCS (by weight)</div>
                              </>
                            ) : (
                              <>
                                {fmtNum(w.receivedQty)} PCS
                                {w.receivedWeight ? <div className="sub">{w.receivedWeight} KG</div> : null}
                              </>
                            )}
                            {(w.bags ?? 0) > 0 && <div className="sub">{w.bags} bag{w.bags === 1 ? '' : 's'}</div>}
                            {(w.scrapWeight ?? 0) > 0 && (
                              <div className="sub scrap-sub" title={(w.scrapBags ?? []).map((b) => `${b.heading}: ${b.weight} KG`).join('\n')}>
                                Scrap {w.scrapWeight} KG · {w.scrapBags?.length ?? 0} bag{w.scrapBags?.length === 1 ? '' : 's'}
                              </div>
                            )}
                          </td>
                          <td className="jw-work">
                            <div>{processText(w)}</div>
                            {!w.qcRequired && <div className="sub">No QC</div>}
                          </td>
                          <td>{w.materialSource === 'own' ? 'Ours' : "Customer's"}</td>
                          <td className="nowrap">{job ? STAGE_LABEL[job.currentStage] : '—'}</td>
                          <Conf g="sales_rates">
                            <td className="r num nowrap">
                              {w.chargeBasis === 'none' ? (
                                '—'
                              ) : (
                                <>
                                  {w.amount != null ? <b>{inr(w.amount)}</b> : '—'}
                                  <div className="sub">{BASIS_LABEL[w.chargeBasis]}</div>
                                </>
                              )}
                            </td>
                          </Conf>
                          <td className="r nowrap">
                            <div className="icon-actions">
                              <button className="icon-btn" title="View" aria-label={`View ${w.jobNo}`} onClick={() => openTrace(w.jobNo)}>
                                <Eye size={16} />
                              </button>
                              <DocButtons compact only="excel" build={(u) => docs.jobWorkReceiptSpec(state, w, u)} />
                              <button className="icon-btn" title="Print receipt challan" aria-label={`Print ${w.jobNo}`} onClick={() => printJobWorkReceipt(state, w)}>
                                <Printer size={16} />
                              </button>
                              <Write res="job_work">
                                <button className="icon-btn" title="Edit details" aria-label={`Edit ${w.jobNo}`} onClick={() => setEditing(w)}>
                                  <Pencil size={16} />
                                </button>
                                <button className="icon-btn danger" title={reason ?? 'Delete'} aria-label={`Delete ${w.jobNo}`} disabled={!!reason} onClick={() => setDeleting(w)}>
                                  <Trash2 size={16} />
                                </button>
                              </Write>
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
          </>
        )}
      </div>
      )}
      {editing && <JobWorkEdit w={editing} onClose={() => setEditing(null)} />}
      <Confirm
        open={!!deleting}
        title="Delete job-work batch"
        message={deleting ? `Delete ${deleting.jobNo}? No work has started on it, so the receipt and its job card are removed.` : ''}
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => deleting && void run((ts) => api.deleteJobWork(deleting.jobNo, ts), { title: 'Job-work batch deleted', message: deleting.jobNo })}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}

// ============================================================== edit a received batch ===
/** Correct the challan, description, weight, customer, due date and charges. Quantity, processes and material stay as received (they drive stock). */
function JobWorkEdit({ w, onClose }: { w: JobWork; onClose: () => void }) {
  const { state, run, busy } = useStore();
  const { can } = useAccess();
  const job = state.jobs.find((j) => j.jobNo === w.jobNo);
  const [f, setF] = useState({ customer: job?.customer ?? '', challanNo: w.challanNo, challanDate: w.challanDate ?? '', itemDescription: w.itemDescription, weight: w.receivedWeight ? String(w.receivedWeight) : '', dueDate: job?.dueDate ?? '' });
  const [basis, setBasis] = useState<JobWork['chargeBasis']>(w.chargeBasis);
  const [rate, setRate] = useState(w.rate ? String(w.rate) : '');
  const [pRates, setPRates] = useState<Record<string, string>>(Object.fromEntries(Object.entries(w.processRates ?? {}).map(([k, v]) => [k, String(v)])));
  const [scrap, setScrap] = useState<ScrapRow[]>(() => scrapRowsOf(w.scrapBags));
  const scrapChk = scrapCheck(scrap);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const valid = (!can('party_names') || f.customer.trim() !== '') && scrapChk.ok;

  const submit = async () => {
    const processRates: Record<string, number> = {};
    for (const x of PROCESSES) if (w.processes[x.key] && Number(pRates[x.key]) > 0) processRates[x.key] = Number(pRates[x.key]);
    const input = {
      customer: f.customer,
      challanNo: f.challanNo,
      challanDate: f.challanDate,
      itemDescription: f.itemDescription,
      receivedWeight: Number(f.weight) > 0 ? Number(f.weight) : undefined,
      dueDate: f.dueDate,
      chargeBasis: can('sales_rates') ? basis : w.chargeBasis,
      rate: can('sales_rates') && (basis === 'piece' || basis === 'kg') && Number(rate) > 0 ? Number(rate) : undefined,
      processRates: can('sales_rates') && basis === 'process' ? processRates : undefined,
    };
    const bags = scrapChk.payload(0);
    const scrapChanged = !sameScrap(bags, w.scrapBags);
    const ok = await run(
      async (ts) => {
        await api.editJobWork(w.jobNo, input, ts);
        if (scrapChanged) await api.saveJobWorkScrap(w.jobNo, bags, ts);
      },
      { title: 'Job work updated', message: scrapChanged && bags.length ? `${w.jobNo} · scrap ${scrapChk.total.toFixed(3)} KG in ${bags.length} bag${bags.length === 1 ? '' : 's'}` : w.jobNo },
    );
    if (ok) onClose();
  };

  return (
    <Modal
      dialog
      open
      onClose={onClose}
      size="lg"
      icon={Pencil}
      title={`Edit ${w.jobNo}`}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!valid || busy} onClick={submit}>
            Save changes
          </button>
        </>
      }
    >
      <div className="callout info" style={{ marginBottom: 16 }}>
        <Pencil size={16} />
        <div>
          Quantity ({receivedPcsText(w)}), processes and material source stay as received because they drive stock. To change those, delete the batch (before work starts) and receive it again.
        </div>
      </div>
      <div className="form-grid three">
        <Field label="Customer" required={can('party_names')}>
          <CustomerSelect value={f.customer} onChange={(name) => set('customer', name)} required={can('party_names')} />
        </Field>
        <Field label="Customer Challan No.">
          <input className="input" value={f.challanNo} onChange={(e) => set('challanNo', e.target.value)} />
        </Field>
        <Field label="Challan Date">
          <input className="input" type="date" max={todayISO()} value={f.challanDate} onChange={(e) => set('challanDate', e.target.value)} />
        </Field>
        <Field label="Weight Received">
          <NumInput value={f.weight} onChange={(v) => set('weight', v)} suffix="KG" step="any" />
        </Field>
        <Field label="Due Date">
          <input className="input" type="date" value={f.dueDate} onChange={(e) => set('dueDate', e.target.value)} />
        </Field>
      </div>
      <div className="section-label">Scrap / Rejection Return Details</div>
      <ScrapBagsEditor rows={scrap} onChange={setScrap} received={Number(f.weight) > 0 ? Number(f.weight) : undefined} />
      {can('sales_rates') && (
        <>
          <div className="section-label">Charges (confidential)</div>
          <div className="form-grid three">
            <Field label="Charged">
              <select value={basis} onChange={(e) => setBasis(e.target.value as JobWork['chargeBasis'])}>
                <option value="none">Not recorded</option>
                <option value="piece">Per piece</option>
                <option value="kg">Per kg</option>
                <option value="process">Per process</option>
              </select>
            </Field>
            {(basis === 'piece' || basis === 'kg') && (
              <Field label={basis === 'piece' ? 'Rate per piece' : 'Rate per kg'}>
                <NumInput value={rate} onChange={setRate} suffix={basis === 'piece' ? '₹ / pc' : '₹ / kg'} step="any" />
              </Field>
            )}
            {basis === 'process' &&
              PROCESSES.filter((x) => w.processes[x.key]).map((x) => (
                <Field key={x.key} label={`${x.label} — per piece`}>
                  <NumInput value={pRates[x.key] ?? ''} onChange={(v) => setPRates((r) => ({ ...r, [x.key]: v }))} suffix="₹ / pc" step="any" />
                </Field>
              ))}
          </div>
        </>
      )}
    </Modal>
  );
}

// ============================================================== the form ===
/** one line of the receipt as typed */
interface LineIn { item: string; material: string; size: string; productId: string; auto: boolean; qty: string; weight: string; bags: string }
const blankLine = (): LineIn => ({ item: 'Round Bar', material: '', size: '', productId: '', auto: true, qty: '', weight: '', bags: '' });

/**
 * DO JOB WORK on a waiting receipt (Job Work In → "Do Job Work"): all the questions about the work — which processes, whose material, QC, due date, charges, and per line what it
 * is made into — are asked here, and the job cards are made. (Receiving only records the customer, the challan and the items: see JobWorkForm.)
 * One receipt (challan) with one or more lines — e.g. 70 mm Round Bar 100 KG and
 * 25 mm Round Bar 150 KG. Each line becomes its own job card; the processes, material source, QC, due date and charges are the
 * same for the whole receipt. The customer's material is tracked in Job Work → Party Inventory, never in our Raw Material Inventory.
 */
function DoJobWorkForm({ onClose, receipt }: { onClose: () => void; receipt: WorkReceipt }) {
  const { state, run, busy } = useStore();
  const { can } = useAccess();
  const h0 = (receipt?.header ?? {}) as Record<string, any>;
  const [f, setF] = useState({ customer: receipt ? String(h0.customer ?? '') : '', challanNo: receipt ? String(h0.challan_no ?? '') : '', challanDate: String(h0.challan_date ?? '') || todayISO(), dueDate: String(h0.due_date ?? '') });
  const [lines, setLines] = useState<LineIn[]>(receipt ? receipt.lines.map((l: Record<string, any>) => ({ item: String(l.item_name ?? ''), material: String(l.material ?? ''), size: l.size_mm != null ? String(l.size_mm) : '', productId: String(l.product_id ?? ''), auto: false, qty: l.received_qty != null ? String(l.received_qty) : '', weight: l.received_weight != null ? String(l.received_weight) : '', bags: l.bags != null ? String(l.bags) : '' })) : [blankLine()]);
  const [proc, setProc] = useState<Proc>(receipt ? { cutting: !!h0.processes?.cutting, forging: !!h0.processes?.forging, trimming: !!h0.processes?.trimming, heatTreatment: !!h0.processes?.heatTreatment } : { cutting: false, forging: false, trimming: false, heatTreatment: true });
  const [source, setSource] = useState<'customer' | 'own'>(h0.material_source === 'own' ? 'own' : 'customer');
  const [qcRequired, setQcRequired] = useState(h0.qc_required === undefined ? true : !!h0.qc_required);
  const [basis, setBasis] = useState<JobWork['chargeBasis']>((['piece', 'kg', 'process'].includes(String(h0.charge_basis)) ? h0.charge_basis : 'none') as JobWork['chargeBasis']);
  const [rate, setRate] = useState(h0.rate != null ? String(h0.rate) : '');
  const [pRates, setPRates] = useState<Record<string, string>>(Object.fromEntries(Object.entries((h0.process_rates ?? {}) as Record<string, number>).map(([k, v]) => [k, String(v)])));
  const st = useStock();
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const anyProcess = proc.cutting || proc.forging || proc.trimming || proc.heatTreatment;
  // Heat Treatment is the ONLY work: the parts come as an item, its weight and the bags — no product to make it into, no pieces, no size
  const htOnly = proc.heatTreatment && !proc.cutting && !proc.forging && !proc.trimming;
  const src = htOnly ? 'customer' : source; // our own stock: raw bar when Cutting is ticked, otherwise our stock of parts (Product Master) that are ready for the first process
  const firstKey = PROCESSES.find((x) => proc[x.key])?.key;
  const first = PROCESSES.find((x) => proc[x.key]);

  // MADE INTO (JOB CARD) lists only the chosen customer's products (Product Master → Default Customer); no customer = every product
  const custKey = f.customer.trim().toLowerCase();
  const productsFor = useMemo(
    () => (custKey ? state.products.filter((p) => (p.defaultCustomer || '').trim().toLowerCase() === custKey) : state.products).filter((p) => p.id !== HT_JOB_WORK_PRODUCT),
    [state.products, custKey],
  );
  // the product a line's job card makes: picked by hand, or found from the material and size when exactly one of the customer's products matches
  const matchProduct = (material: string, size: string, list = productsFor) => {
    const m = material.trim().toLowerCase();
    const od = Number(size);
    if (!m && !(od > 0)) return '';
    const hits = list.filter((p) => (!m || p.material.toLowerCase().includes(m)) && (!(od > 0) || p.od === od));
    return hits.length === 1 ? hits[0].id : '';
  };
  const setLine = (i: number, patch: Partial<LineIn>) =>
    setLines((ls) =>
      ls.map((l, k) => {
        if (k !== i) return l;
        const n = { ...l, ...patch };
        if (('material' in patch || 'size' in patch) && n.auto) n.productId = matchProduct(n.material, n.size);
        return n;
      }),
    );
  // pieces a weight makes, by the product's cut weight (Ø × cutting length × density) — the hint for a blank QTY
  const estPcs = (l: LineIn) => {
    const p = state.products.find((x) => x.id === l.productId);
    const d = p ? findMaterial(p.material)?.density : undefined;
    const pc = p && d ? pieceWeightKg(p.od, p.cuttingLength, d) : 0;
    return pc > 0 && Number(l.weight) > 0 ? Math.max(1, Math.floor(Number(l.weight) / pc)) : 0;
  };
  // QTY (PCS) may stay blank when Cutting is ticked: the pieces are counted at Cutting (migration 99). WEIGHT (KG) is always required.
  const qtyOptional = proc.cutting;
  const ownAvailOf = (productId: string) => {
    const product = state.products.find((p) => p.id === productId);
    if (!product) return 0;
    return proc.cutting ? state.rawMaterials.filter((l) => l.material === product.material && l.od === product.od).reduce((t, l) => t + l.availableQty, 0) : firstKey ? st.semiOf(product.id, firstKey)?.available ?? 0 : 0;
  };
  const lineErr = (l: LineIn): string | null => {
    const q = Number(l.qty);
    if (!l.item.trim()) return 'Enter the item';
    if (htOnly) return !(Number(l.weight) > 0) ? 'Enter the weight in KG' : !(Number(l.bags) >= 1 && Number.isInteger(Number(l.bags))) ? 'Enter the number of bags (a whole number)' : null;
    if (!l.productId) return custKey && productsFor.length === 0 ? 'This customer has no products in Product Master' : 'Choose the product it is made into';
    if (l.qty === '' ? !qtyOptional : !(q > 0) || !Number.isInteger(q)) return qtyOptional ? 'Pieces must be a whole number (or leave it blank)' : 'Enter a whole number of pieces — or tick Cutting to receive by weight only';
    if (!(Number(l.weight) > 0)) return 'Enter the weight in KG';
    if (l.size !== '' && !(Number(l.size) > 0)) return 'Size must be above 0';
    if (src === 'own' && q > ownAvailOf(l.productId)) return `Only ${fmtNum(ownAvailOf(l.productId))} PCS in our stock`;
    return null;
  };
  const errs = lines.map(lineErr);
  const totalBags = lines.reduce((t, l) => t + (Number(l.bags) || 0), 0);
  const totalQty = htOnly ? totalBags : lines.reduce((t, l) => t + (Number(l.qty) || 0), 0);
  const totalKg = Math.round(lines.reduce((t, l) => t + (Number(l.weight) || 0), 0) * 1000) / 1000;
  const removeLine = (i: number) => setLines((ls) => ls.filter((_, k) => k !== i));
  const valid = lines.length > 0 && errs.every((e) => !e) && anyProcess && (!can('party_names') || f.customer.trim() !== '');
  // material names already known: Material Master families and materials, and what earlier receipts used
  const materialHints = useMemo(() => [...new Set([...MATERIAL_FAMILIES, ...state.jobWork.map((w) => w.material ?? '')].filter(Boolean))].sort(), [state.jobWork]);

  const submit = async () => {
    const processRates: Record<string, number> = {};
    for (const x of PROCESSES) if (proc[x.key] && Number(pRates[x.key]) > 0) processRates[x.key] = Number(pRates[x.key]);
    const header = {
      customer: f.customer,
      challanNo: f.challanNo,
      challanDate: f.challanDate,
      materialSource: src,
      processes: proc,
      qcRequired,
      chargeBasis: can('sales_rates') ? basis : ('none' as const),
      rate: can('sales_rates') && (basis === 'piece' || basis === 'kg') && Number(rate) > 0 ? Number(rate) : undefined,
      processRates: can('sales_rates') && basis === 'process' ? processRates : undefined,
      dueDate: f.dueDate,
    };
    const body: api.JobWorkLine[] = htOnly
      ? lines.map((l) => ({ itemName: l.item, material: '', productId: HT_JOB_WORK_PRODUCT, receivedQty: Number(l.bags), receivedWeight: Number(l.weight), bags: Number(l.bags) }))
      : lines.map((l) => ({ itemName: l.item, material: l.material, sizeMm: Number(l.size) > 0 ? Number(l.size) : undefined, productId: l.productId, receivedQty: l.qty.trim() === '' ? undefined : Number(l.qty), receivedWeight: Number(l.weight) > 0 ? Number(l.weight) : undefined }));
    let jobs: string[] = [];
    const ok = await run(
      async () => {
        jobs = await api.releaseJobWorkReceipt(receipt.id, header, body, currentUserName());
      },
      {
        title: 'Job work started',
        message: `${receipt.receiptNo} · ${lines.length} line${lines.length === 1 ? '' : 's'} · ${totalKg} KG${totalQty ? (htOnly ? ` · ${fmtNum(totalQty)} bag${totalQty === 1 ? '' : 's'}` : ` · ${fmtNum(totalQty)} PCS`) : ''} — job card${lines.length === 1 ? '' : 's'} created.`,
      },
    );
    void jobs;
    if (ok) window.dispatchEvent(new Event(RECEIPTS_CHANGED));
    if (ok) onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      icon={Handshake}
      title={`Do Job Work — ${receipt.receiptNo}`}
      subtitle="Say what work is to be done. The job cards are made when you save."
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!valid || busy} onClick={submit}>
            <Handshake size={15} /> Do Job Work
          </button>
        </>
      }
    >
      <div className="callout info" style={{ marginBottom: 14 }}>
        <Handshake size={16} />
        <div>
          Receipt <b>{receipt.receiptNo}</b>
          {can('party_names') && f.customer ? <> · {f.customer}</> : null}
          {f.challanNo ? <> · challan {f.challanNo}</> : null} · {lines.length} item{lines.length === 1 ? '' : 's'} · {totalKg} KG. Choose the work to be done, then the questions for it appear.
        </div>
      </div>

      <div className="section-label">Work type</div>
      <div className="seg" role="tablist" aria-label="Work type" style={{ marginBottom: 12 }}>
        {([['cutting', 'Cutting'], ['forging', 'Forging'], ['heatTreatment', 'Heat Treatment']] as const).map(([k, label]) => {
          const on = PROCESSES.every((x) => (x.key === k ? proc[x.key] : !proc[x.key]));
          return (
            <button key={k} type="button" role="tab" aria-selected={on} className={on ? 'on' : ''} onClick={() => setProc({ cutting: false, forging: false, trimming: false, heatTreatment: false, [k]: true })}>
              {label}
            </button>
          );
        })}
      </div>
      <div className="section-label">Work to be done <span className="muted text-sm" style={{ fontWeight: 400 }}>— tick more than one if the parts go through several</span></div>
      <div className="check-row">
        {PROCESSES.map((x) => (
          <label key={x.key} className={`check ${proc[x.key] ? 'on' : ''}`}>
            <input type="checkbox" checked={proc[x.key]} onChange={(e) => setProc((p) => ({ ...p, [x.key]: e.target.checked }))} />
            {x.label}
          </label>
        ))}
      </div>

      {anyProcess && <div className="section-label">Items</div>}
      {!htOnly && custKey && productsFor.length === 0 && (
        <div className="callout warn" style={{ marginBottom: 10 }}>
          No product in Product Master has <b>{f.customer}</b> as its Default Customer, so there is nothing to make it into. Set the Default Customer on the product first.
        </div>
      )}
      {htOnly ? (
        <div className="text-xs muted" style={{ marginBottom: 8 }}>Heat Treatment only: just the item, its weight and the number of bags. The job card counts bags, and the heat-treatment settings are entered at the Heat Treatment step.</div>
      ) : (
      <div className="text-xs muted" style={{ marginBottom: 8 }}>
        {qtyOptional
          ? 'Weight (KG) is required. Cutting is ticked, so Qty (PCS) may stay blank — the pieces are counted when the bar is cut.'
          : 'Weight (KG) is required. Qty (PCS) is required too unless Cutting is ticked (then the pieces are counted at Cutting).'}
        {custKey ? ` Made into lists only ${f.customer}'s products.` : ''}
      </div>
      )}
      <datalist id="jw-items">
        {['Round Bar', 'Hex Bar', 'Square Bar', 'Flat Bar', 'Billet', 'Forged Parts', 'Machined Parts'].map((x) => <option key={x} value={x} />)}
      </datalist>
      <datalist id="jw-materials">
        {materialHints.map((x) => <option key={x} value={x} />)}
      </datalist>
      {htOnly ? (
        <div className="table-wrap">
          <table className="tbl form-tbl jw-simple">
            <thead>
              <tr>
                <th style={{ width: 34 }}>#</th>
                <th style={{ minWidth: 220 }}>Item name *</th>
                <th style={{ width: 150 }} className="r">Weight (KG) *</th>
                <th style={{ width: 130 }} className="r">Bags *</th>
                <th style={{ width: 40 }} />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td className="center muted">{i + 1}</td>
                  <td>
                    <input className="input" list="jw-items" value={l.item} onChange={(e) => setLine(i, { item: e.target.value })} placeholder="e.g. Brass Bush" />
                    {errs[i] && <div className="text-xs" style={{ color: 'var(--crit)', marginTop: 4 }}>{errs[i]}</div>}
                  </td>
                  <td><input className="input num" type="number" min="0" step="any" value={l.weight} onChange={(e) => setLine(i, { weight: e.target.value })} /></td>
                  <td><input className="input num" type="number" min="1" step="1" value={l.bags} onChange={(e) => setLine(i, { bags: e.target.value })} /></td>
                  <td className="center">
                    <button type="button" className="icon-btn danger" title="Remove this line" aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => removeLine(i)}>
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2}>
                  <button type="button" className="btn btn-sm btn-subtle" onClick={() => setLines((ls) => [...ls, blankLine()])}>
                    <Plus size={14} /> Add Item
                  </button>
                </td>
                <td className="r num strong">{totalKg ? `${totalKg} KG` : '—'}</td>
                <td className="r num strong">{totalBags ? fmtNum(totalBags) : '—'}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <>
      <div className="table-wrap">
        <table className="tbl form-tbl">
          <thead>
            <tr>
              <th style={{ width: 34 }}>#</th>
              <th style={{ minWidth: 130 }}>Item *</th>
              <th style={{ minWidth: 120 }}>Material</th>
              <th style={{ width: 100 }}>Size (mm)</th>
              <th style={{ width: 110 }} className="r" title={qtyOptional ? 'Optional — the pieces are counted at Cutting' : 'Required when Cutting is not ticked'}>
                Qty (PCS){qtyOptional ? '' : ' *'}
              </th>
              <th style={{ width: 120 }} className="r">Weight (KG) *</th>
              <th style={{ minWidth: 170 }}>Made into (job card) *</th>
              <th style={{ width: 40 }} />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td className="center muted">{i + 1}</td>
                <td><input list="jw-items" value={l.item} onChange={(e) => setLine(i, { item: e.target.value })} placeholder="Round Bar" /></td>
                <td><input list="jw-materials" value={l.material} onChange={(e) => setLine(i, { material: e.target.value })} placeholder="e.g. Brass" /></td>
                <td><input type="number" min="0" step="any" className="right" value={l.size} onChange={(e) => setLine(i, { size: e.target.value })} placeholder="e.g. 70" /></td>
                <td>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    className="right"
                    value={l.qty}
                    onChange={(e) => setLine(i, { qty: e.target.value })}
                    placeholder={qtyOptional ? (estPcs(l) ? `≈ ${fmtNum(estPcs(l))}` : 'optional') : ''}
                    title={qtyOptional && estPcs(l) ? `Left blank: about ${fmtNum(estPcs(l))} PCS by weight — the real count is entered at Cutting` : undefined}
                  />
                </td>
                <td><input type="number" min="0" step="any" className="right" value={l.weight} onChange={(e) => setLine(i, { weight: e.target.value })} /></td>
                <td>
                  <select value={l.productId} onChange={(e) => setLine(i, { productId: e.target.value, auto: false })} title="The product this line's job card makes — it gives the cutting length, die and heat-treatment settings">
                    <option value="">{custKey && productsFor.length === 0 ? 'No products for this customer' : 'Select product…'}</option>
                    {productsFor.map((p) => (
                      <option key={p.id} value={p.id}>{p.name} · Ø{p.od}</option>
                    ))}
                  </select>
                  {errs[i] && <div className="text-xs" style={{ color: 'var(--crit)', marginTop: 4 }}>{errs[i]}</div>}
                </td>
                <td className="center">
                  <button type="button" className="icon-btn danger" title="Remove this line" aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => removeLine(i)}>
                    <Trash2 size={15} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4}>
                <button type="button" className="btn btn-sm btn-subtle" onClick={() => setLines((ls) => [...ls, blankLine()])}>
                  <Plus size={14} /> Add Item
                </button>
              </td>
              <td className="r num strong">{totalQty ? fmtNum(totalQty) : '—'}</td>
              <td className="r num strong">{totalKg ? `${totalKg} KG` : '—'}</td>
              <td colSpan={2} className="text-xs muted">{lines.length} line{lines.length === 1 ? '' : 's'}</td>
            </tr>
          </tfoot>
        </table>
      </div>

        </>
      )}

      <div className="form-grid three jw-start-grid" style={{ marginTop: 16 }}>
        <Field label="Material" hint={src === 'own' ? (proc.cutting ? 'Our raw bar — issued oldest-first when Cutting starts' : "Our parts — taken from the product's stock in Product Master") : "Kept in Party Inventory"}>
          <select value={src} onChange={(e) => setSource(e.target.value as 'customer' | 'own')} disabled={htOnly}>
            <option value="customer">Customer's material</option>
            {!htOnly && <option value="own">Our material</option>}
          </select>
        </Field>
        <Field label="Quality Check">
          <label className={`check ${qcRequired ? 'on' : ''}`}>
            <input type="checkbox" checked={qcRequired} onChange={(e) => setQcRequired(e.target.checked)} />
            QC and hardness report required
          </label>
        </Field>
        <Field label="Due Date">
          <input className="input" type="date" value={f.dueDate} onChange={(e) => set('dueDate', e.target.value)} />
        </Field>
      </div>
      {can('sales_rates') && (
        <>
          <div className="section-label">Charges (confidential)</div>
          <div className="form-grid three">
            <Field label="Charged">
              <select value={basis} onChange={(e) => setBasis(e.target.value as JobWork['chargeBasis'])}>
                <option value="none">Not recorded</option>
                <option value="piece">Per piece</option>
                <option value="kg">Per kg</option>
                <option value="process">Per process</option>
              </select>
            </Field>
            {(basis === 'piece' || basis === 'kg') && (
              <Field label={basis === 'piece' ? 'Rate per piece' : 'Rate per kg'}>
                <NumInput value={rate} onChange={setRate} suffix={basis === 'piece' ? '₹ / pc' : '₹ / kg'} step="any" />
              </Field>
            )}
            {basis === 'process' &&
              PROCESSES.filter((x) => proc[x.key]).map((x) => (
                <Field key={x.key} label={`${x.label} — per piece`}>
                  <NumInput value={pRates[x.key] ?? ''} onChange={(v) => setPRates((r) => ({ ...r, [x.key]: v }))} suffix="₹ / pc" step="any" />
                </Field>
              ))}
          </div>
        </>
      )}
      {valid && first && (
        <div className="callout info" style={{ marginTop: 16 }}>
          <Handshake size={16} />
          <div>
            When added to the workflow it creates {lines.length === 1 ? 'a job card' : <b>{lines.length} job cards</b>} ({fmtNum(totalQty)} PCS{totalKg ? `, ${totalKg} KG` : ''}) that start at <b>{first.label}</b>
            {PROCESSES.some((x) => !proc[x.key]) ? ` — ${PROCESSES.filter((x) => !proc[x.key]).map((x) => x.label).join(', ')} are skipped` : ''}.
          </div>
        </div>
      )}
    </Modal>
  );
}


// ======================================================= waiting for the workflow ===

/**
 * Receipts that have been recorded but are not in the workflow yet. "Add to workflow" makes the job cards — from that moment the material is in
 * Cutting / Forging / Trimming / Heat Treatment. Until then it appears nowhere else (no job card, no stage list, no Dashboard count).
 */
function WaitingReceipts() {
  const rc = useReceipts();
  const { run } = useStore();
  const [doing, setDoing] = useState<WorkReceipt | null>(null);
  const [editing, setEditing] = useState<WorkReceipt | null>(null);
  const [deleting, setDeleting] = useState<WorkReceipt | null>(null);
  const pg = usePaged(rc.items, rc.items.length);
  if (rc.items.length === 0 && !rc.error) return null;

  const done = () => window.dispatchEvent(new Event(RECEIPTS_CHANGED));
  const kg = (r: WorkReceipt) => Math.round(r.lines.reduce((t, l) => t + (Number(l.received_weight) || 0), 0) * 1000) / 1000;
  const bags = (r: WorkReceipt) => r.lines.reduce((t, l) => t + (Number(l.bags) || 0), 0);
  const pcs = (r: WorkReceipt) => r.lines.reduce((t, l) => t + (Number(l.received_qty) || 0), 0);

  return (
    <div className="card" style={{ marginBottom: 16, borderColor: 'var(--warn-bd, #f59e0b)' }}>
      <div className="card-head">
        <h3>
          Received — waiting for Do Job Work <span className="chip chip-wait">{rc.items.length}</span>
        </h3>
        <span className="sub">These are recorded but not started. Click “Do Job Work” when the work should begin — it then asks what work is to be done.</span>
      </div>
      {rc.error && <div className="callout warn" style={{ margin: '0 20px 12px' }}>{rc.error}</div>}
      {rc.items.length > 0 && (
        <div className="table-wrap">
          <table className="tbl compact">
            <thead>
              <tr>
                <th>Receipt</th>
                <Conf g="party_names">
                  <th>Customer</th>
                </Conf>
                <th>Challan</th>
                <th>Items</th>
                <th className="r">Received</th>
                <th className="act">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pg.rows.map((r) => {
                return (
                  <tr key={r.id}>
                    <td className="nowrap">
                      <div className="mono strong">{r.receiptNo}</div>
                      <div className="sub">{fmtDate(r.createdAt)}</div>
                    </td>
                    <Conf g="party_names">
                      <td className="strong">{r.customer || '—'}</td>
                    </Conf>
                    <td className="mono">{r.challanNo || '—'}</td>
                    <td>
                      <div className="strong">{String(r.lines[0]?.item_name ?? '')}{r.lines.length > 1 && <span className="muted"> + {r.lines.length - 1} more</span>}</div>
                    </td>
                    <td className="r num nowrap">
                      {kg(r)} KG
                      {bags(r) > 0 ? <div className="sub">{bags(r)} bag{bags(r) === 1 ? '' : 's'}</div> : pcs(r) > 0 ? <div className="sub">{fmtNum(pcs(r))} PCS</div> : null}
                    </td>
                    <td className="r nowrap">
                      <Write res="job_work">
                        <div className="icon-actions">
                          <button className="btn btn-primary btn-sm" onClick={() => setDoing(r)}>
                            <Handshake size={14} /> Do Job Work
                          </button>
                          <button className="icon-btn" title="Change this receipt" aria-label={`Change ${r.receiptNo}`} onClick={() => setEditing(r)}>
                            <Pencil size={16} />
                          </button>
                          <button className="icon-btn danger" title="Delete this receipt" aria-label={`Delete ${r.receiptNo}`} onClick={() => setDeleting(r)}>
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </Write>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {pg.pager}
        </div>
      )}

      {editing && <JobWorkForm receipt={editing} onClose={() => setEditing(null)} />}
      {doing && <DoJobWorkForm receipt={doing} onClose={() => setDoing(null)} />}
      <Confirm
        open={!!deleting}
        title="Delete receipt"
        tone="danger"
        confirmLabel="Delete"
        message={deleting ? <>Delete receipt <b>{deleting.receiptNo}</b>? It has not been added to the workflow, so no job card is affected.</> : null}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          const r = deleting!;
          setDeleting(null);
          void run(() => deleteReceipt(r.id), { title: 'Receipt deleted', message: r.receiptNo }).then(() => done());
        }}
      />
    </div>
  );
}


// =================================================================== receive ===
interface RecvLine { item: string; weight: string; bags: string }
/**
 * Job Work In → Receive Parts: only what came in — the customer, their challan, and for each item its name, weight and bags. It is recorded as a
 * WAITING receipt. Which work is to be done (processes, whose material, QC, due date, charges, what each item is made into) is asked later, when
 * someone clicks "Do Job Work" on the receipt (DoJobWorkForm). Also used to change a waiting receipt.
 */
export function JobWorkForm({ onClose, receipt }: { onClose: () => void; receipt?: WorkReceipt }) {
  const { run, busy } = useStore();
  const { can } = useAccess();
  const h0 = (receipt?.header ?? {}) as Record<string, any>;
  const [customer, setCustomer] = useState(receipt ? String(h0.customer ?? '') : '');
  const [challanNo, setChallanNo] = useState(receipt ? String(h0.challan_no ?? '') : '');
  const [challanDate, setChallanDate] = useState(String(h0.challan_date ?? '') || todayISO());
  const [lines, setLines] = useState<RecvLine[]>(
    receipt ? receipt.lines.map((l: Record<string, any>) => ({ item: String(l.item_name ?? ''), weight: l.received_weight != null ? String(l.received_weight) : '', bags: l.bags != null ? String(l.bags) : '' })) : [{ item: '', weight: '', bags: '' }],
  );
  const setLine = (i: number, patch: Partial<RecvLine>) => setLines((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const err = (l: RecvLine) =>
    !l.item.trim() ? 'Enter the item' : !(Number(l.weight) > 0) ? 'Enter the weight in KG' : l.bags.trim() !== '' && !(Number.isInteger(Number(l.bags)) && Number(l.bags) >= 1) ? 'Bags: a whole number' : null;
  const errs = lines.map((l) => (l.item || l.weight || l.bags ? err(l) : null));
  const totalKg = Math.round(lines.reduce((t, l) => t + (Number(l.weight) || 0), 0) * 1000) / 1000;
  const totalBags = lines.reduce((t, l) => t + (Number(l.bags) || 0), 0);
  const valid = lines.length > 0 && lines.every((l) => !err(l)) && (!can('party_names') || customer.trim() !== '');

  const submit = async () => {
    const header = { customer, challanNo, challanDate, materialSource: 'customer' as const, processes: { cutting: false, forging: false, trimming: false, heatTreatment: false }, qcRequired: true, chargeBasis: 'none' as const, dueDate: '' };
    const body: api.JobWorkLine[] = lines.map((l) => ({ itemName: l.item, material: '', productId: '', receivedWeight: Number(l.weight), bags: l.bags.trim() === '' ? undefined : Number(l.bags) }));
    const ok = await run(
      async () => {
        await api.saveJobWorkReceipt(receipt?.id ?? null, header, body, currentUserName());
      },
      { title: receipt ? 'Receipt updated' : 'Receipt saved', message: `${lines.length} item${lines.length === 1 ? '' : 's'} · ${totalKg} KG${totalBags ? ` · ${fmtNum(totalBags)} bag${totalBags === 1 ? '' : 's'}` : ''} — click Do Job Work on it when the work should begin.` },
    );
    if (ok) {
      window.dispatchEvent(new Event(RECEIPTS_CHANGED));
      onClose();
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      icon={Handshake}
      title={receipt ? `Change receipt ${receipt.receiptNo}` : 'Receive Parts for Job Work'}
      subtitle="Only what came in. The work to be done is asked later, with Do Job Work."
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!valid || busy} onClick={() => void submit()}>
            <Handshake size={15} /> {receipt ? 'Save changes' : 'Save receipt'}
          </button>
        </>
      }
    >
      <div className="section-label">Receipt</div>
      <div className="form-grid three">
        <Field label="Receipt No." hint="Numbered automatically when saved">
          <input className="input mono" readOnly value={receipt?.receiptNo ?? 'JWR-… (on save)'} />
        </Field>
        <Field label="Customer" required={can('party_names')}>
          <CustomerSelect value={customer} onChange={setCustomer} required={can('party_names')} />
        </Field>
        <Field label="Customer Challan No.">
          <input className="input" value={challanNo} onChange={(e) => setChallanNo(e.target.value)} placeholder="Their delivery challan" />
        </Field>
        <Field label="Challan Date">
          <input className="input" type="date" max={todayISO()} value={challanDate} onChange={(e) => setChallanDate(e.target.value)} />
        </Field>
      </div>

      <div className="section-label">Items received</div>
      <datalist id="jw-items-recv">
        {['Round Bar', 'Hex Bar', 'Square Bar', 'Flat Bar', 'Billet', 'Forged Parts', 'Machined Parts'].map((x) => (
          <option key={x} value={x} />
        ))}
      </datalist>
      <div className="table-wrap">
        <table className="tbl form-tbl jw-simple">
          <thead>
            <tr>
              <th style={{ width: 34 }}>#</th>
              <th style={{ minWidth: 220 }}>Item name *</th>
              <th style={{ width: 150 }} className="r">Weight (KG) *</th>
              <th style={{ width: 130 }} className="r">Bags</th>
              <th style={{ width: 40 }} />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td className="center muted">{i + 1}</td>
                <td>
                  <input className="input" list="jw-items-recv" value={l.item} onChange={(e) => setLine(i, { item: e.target.value })} placeholder="e.g. Brass Bush" />
                  {errs[i] && <div className="text-xs" style={{ color: 'var(--crit)', marginTop: 4 }}>{errs[i]}</div>}
                </td>
                <td><input className="input num" type="number" min="0" step="any" value={l.weight} onChange={(e) => setLine(i, { weight: e.target.value })} /></td>
                <td><input className="input num" type="number" min="1" step="1" value={l.bags} onChange={(e) => setLine(i, { bags: e.target.value })} placeholder="optional" /></td>
                <td className="center">
                  <button type="button" className="icon-btn danger" title="Remove this line" aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, k) => k !== i))}>
                    <Trash2 size={15} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>
                <button type="button" className="btn btn-sm btn-subtle" onClick={() => setLines((ls) => [...ls, { item: '', weight: '', bags: '' }])}>
                  <Plus size={14} /> Add Item
                </button>
              </td>
              <td className="r num strong">{totalKg ? `${totalKg} KG` : '—'}</td>
              <td className="r num strong">{totalBags ? fmtNum(totalBags) : '—'}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </Modal>
  );
}
