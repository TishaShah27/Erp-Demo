import { Fragment, useMemo, useState } from 'react';
import { Boxes } from 'lucide-react';
import { canSee } from '../auth/access';
import { matches } from '../components/format';
import { useStore } from '../store/StoreContext';
import { Empty, Kpi, Search } from '../components/ui';
import { fmtNum } from '../components/format';
import { ListButtons } from '../export/docOutput';
import { FORM_FORMATS } from '../export/xlsxSheet';
import type { ERPState } from '../store/types';
import { useReceipts } from './receipts';
import { usePartyUse, type PartyUse } from './partyStock';

export { lineText } from './lineText';

const kg = (v: number) => `${fmtNum(Math.round(v * 1000) / 1000)} KG`;

interface Row {
  party: string;
  material: string;
  size?: number;
  item: string;
  jobs: string[];
  recvKg: number;
  recvPcs: number;
  /** some of the pieces are an estimate (received by weight with QTY blank, migration 99) */
  pcsEstimated: boolean;
  /** KG of the customer's material used at Cutting (the Cutting entry's weight, migration 99) */
  cutKg: number;
  /** KG / PCS dispatched back to the customer */
  dispKg: number;
  dispPcs: number;
  /** Used / Dispatched: what Cutting used, or — where nothing was cut by weight (parts, older entries) — what went back */
  usedKg: number;
}

/**
 * The customers' material we hold for job work, per customer, material and size:
 *   Received (Job Work In, the customer's material) − Used / Dispatched = Balance with us.
 * Used is the KG the Cutting entry recorded; a batch without a Cutting weight (work on the customer's parts, or entries made before
 * migration 99) counts what was dispatched back instead. It is its own ledger — nothing here is in, or comes from, our Raw Material
 * Inventory. Batches on OUR material are left out (that stock is ours and is in Raw Inventory).
 */
export function buildPartyInventory(s: ERPState, use: PartyUse[] = []): Row[] {
  const m = new Map<string, Row>();
  // job cards made from + New Job Card → Party Material took their KG from the stock when they were made (migration 114): not a receipt, and what they used is in `use`
  const fromStock = new Set(use.filter((u) => u.kind === 'cut').map((u) => u.jobNo));
  for (const w of s.jobWork) {
    if (w.materialSource !== 'customer') continue;
    const job = s.jobs.find((j) => j.jobNo === w.jobNo);
    const p = s.products.find((x) => x.id === job?.productId);
    const party = job?.customer || '—';
    const material = w.material || p?.material || '—';
    const size = w.sizeMm ?? (w.material ? undefined : p?.od);
    const key = `${party.toLowerCase()}|${material.toLowerCase()}|${size ?? ''}`;
    const r = m.get(key) ?? { party, material, size, item: w.itemName || '', jobs: [], recvKg: 0, recvPcs: 0, pcsEstimated: false, cutKg: 0, dispKg: 0, dispPcs: 0, usedKg: 0 };
    r.jobs.push(w.jobNo);
    if (fromStock.has(w.jobNo)) {
      m.set(key, r);
      continue;
    }
    r.recvKg += w.receivedWeight ?? 0;
    r.recvPcs += w.receivedQty;
    r.pcsEstimated ||= !!w.qtyEstimated;
    const cut = s.cutting.find((c) => c.jobNo === w.jobNo && c.status === 'Completed' && !c.params.skipped);
    const cutKg = Number(cut?.params.weightKg) > 0 ? Number(cut?.params.weightKg) : 0;
    let dKg = 0;
    for (const d of s.dispatches) {
      if (d.jobNo !== w.jobNo || d.status !== 'Dispatched') continue;
      dKg += d.weight || 0;
      r.dispPcs += d.qty || 0;
    }
    r.cutKg += cutKg;
    r.dispKg += dKg;
    r.usedKg += cutKg > 0 ? cutKg : dKg;
    if (!r.item && w.itemName) r.item = w.itemName;
    m.set(key, r);
  }
  for (const u of use) {
    const key = `${u.party.toLowerCase()}|${u.material.toLowerCase()}|${u.sizeMm ?? ''}`;
    const r = m.get(key) ?? { party: u.party, material: u.material, size: u.sizeMm ?? undefined, item: '', jobs: [], recvKg: 0, recvPcs: 0, pcsEstimated: false, cutKg: 0, dispKg: 0, dispPcs: 0, usedKg: 0 };
    r.usedKg += u.kg;
    if (u.kind === 'cut') r.cutKg += u.kg;
    m.set(key, r);
  }
  return [...m.values()].sort((a, b) => a.party.localeCompare(b.party) || a.material.localeCompare(b.material) || (a.size ?? 0) - (b.size ?? 0));
}

export function PartyInventory() {
  const { state, openTrace } = useStore();
  const [q, setQ] = useState('');
  const [onlyPending, setOnlyPending] = useState(true);
  const party = canSee('party_names');
  const rc = useReceipts();
  const use = usePartyUse();
  // material received but not yet started (Do Job Work not pressed) is already ours to account for: it is in the list as soon as it is received
  const all = useMemo(() => {
    const extra: Row[] = rc.items.flatMap((r) =>
      r.lines.map((l: Record<string, any>) => ({
        party: r.customer || '—',
        material: 'Waiting for Do Job Work',
        size: undefined,
        item: `${String(l.item_name ?? '')} · ${r.receiptNo}`,
        jobs: [],
        recvKg: Number(l.received_weight) || 0,
        recvPcs: 0,
        pcsEstimated: false,
        cutKg: 0,
        dispKg: 0,
        dispPcs: 0,
        usedKg: 0,
      })),
    );
    return [...buildPartyInventory(state, use), ...extra];
  }, [state, rc.items, use]);
  const bal = (r: Row) => r.recvKg - r.usedKg;
  const rows = all
    .filter((r) => !onlyPending || bal(r) > 0.0005)
    .filter((r) => matches(q, party ? r.party : '', r.material, r.item, r.size ? String(r.size) : '', ...r.jobs));
  const byParty = useMemo(() => {
    const g = new Map<string, Row[]>();
    for (const r of rows) g.set(r.party, [...(g.get(r.party) ?? []), r]);
    return [...g.entries()];
  }, [rows]);
  const sum = (f: (r: Row) => number, list: Row[] = rows) => list.reduce((t, r) => t + f(r), 0);
  const totRecv = sum((r) => r.recvKg);
  const totUsed = sum((r) => r.usedKg);
  const r3 = (v: number) => Math.round(v * 1000) / 1000;

  return (
    <>
      <div className="kpis k4" style={{ marginBottom: 16 }}>
        <Kpi label="Customers with material" value={new Set(rows.map((r) => r.party)).size} icon={Boxes} tone="blue" hint={`${rows.length} material line${rows.length === 1 ? '' : 's'}`} />
        <Kpi label="Received" value={fmtNum(Math.round(totRecv))} unit="KG" icon={Boxes} tone="violet" hint="Customer-supplied material" />
        <Kpi label="Used / Dispatched" value={fmtNum(Math.round(totUsed))} unit="KG" icon={Boxes} tone="green" hint={`Cut ${fmtNum(Math.round(sum((r) => r.cutKg)))} KG · dispatched ${fmtNum(Math.round(sum((r) => r.dispKg)))} KG`} />
        <Kpi label="Available balance" value={fmtNum(Math.round(totRecv - totUsed))} unit="KG" icon={Boxes} tone="amber" hint="Received − Used / Dispatched" />
      </div>
      <div className="card">
        <div className="card-head" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ margin: 0 }}>Job Work Party Inventory</h3>
            <div className="text-xs muted">Customer-supplied material we hold — a separate ledger, never part of our own Raw Inventory</div>
          </div>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <label className={`check ${onlyPending ? 'on' : ''}`}>
              <input type="checkbox" checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} /> Only with balance
            </label>
            <Search value={q} onChange={setQ} placeholder={party ? 'Search customer, material, size, job…' : 'Search material, size, job…'} />
            {rows.length > 0 && (
              <ListButtons
                doc={() => ({
                  filename: 'Job-Work-Party-Inventory',
                  title: 'Job Work Party Inventory',
                  form: FORM_FORMATS.report,
                  rows: rows.map((r) => ({ party: party ? r.party : '', material: r.material, item: r.item, size: r.size ?? '', recvKg: r3(r.recvKg), cutKg: r3(r.cutKg), dispKg: r3(r.dispKg), usedKg: r3(r.usedKg), balKg: r3(bal(r)), jobs: r.jobs.join(', ') })),
                  cols: [
                    { label: 'Customer', key: 'party', width: 24 },
                    { label: 'Material', key: 'material', width: 18 },
                    { label: 'Item', key: 'item', width: 14 },
                    { label: 'Size (mm)', key: 'size', kind: 'num' },
                    { label: 'Received (KG)', key: 'recvKg', kind: 'num' },
                    { label: 'Used at Cutting (KG)', key: 'cutKg', kind: 'num' },
                    { label: 'Dispatched (KG)', key: 'dispKg', kind: 'num' },
                    { label: 'Used / Dispatched (KG)', key: 'usedKg', kind: 'num' },
                    { label: 'Available Balance (KG)', key: 'balKg', kind: 'num' },
                    { label: 'Job cards', key: 'jobs', width: 30 },
                  ],
                  totals: ['recvKg', 'cutKg', 'dispKg', 'usedKg', 'balKg'],
                })}
              />
            )}
          </div>
        </div>
        {all.length === 0 ? (
          <Empty icon={Boxes} title="No customer material yet" text="Material received on Job Work In as the customer's material is listed here, customer by customer." />
        ) : rows.length === 0 ? (
          <Empty icon={Boxes} title={onlyPending ? 'No balance left' : 'No matches'} text={onlyPending ? 'Every customer’s material has been used or returned. Untick “Only with balance” to see the history.' : 'Try a different search.'} />
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  {party && <th>Customer</th>}
                  <th>Material</th>
                  <th className="r">Size</th>
                  <th className="r">Received (KG)</th>
                  <th className="r">Used / Dispatched (KG)</th>
                  <th className="r">Available Balance (KG)</th>
                  <th>Job cards</th>
                </tr>
              </thead>
              <tbody>
                {byParty.map(([name, list]) => (
                  <Fragment key={name}>
                    {list.map((r, k) => {
                      const b = bal(r);
                      return (
                        <tr key={`${r.material}|${r.size}`}>
                          {party && <td className="strong">{k === 0 ? name : ''}</td>}
                          <td>
                            <div className="strong">{r.material}</div>
                            {r.item && <div className="sub">{r.item}</div>}
                          </td>
                          <td className="r num nowrap">{r.size ? `Ø${fmtNum(r.size)} mm` : '—'}</td>
                          <td className="r num nowrap">
                            {kg(r.recvKg)}
                            <div className="sub">{r.pcsEstimated ? '≈ ' : ''}{fmtNum(r.recvPcs)} PCS{r.pcsEstimated ? ' (by weight)' : ''}</div>
                          </td>
                          <td className="r num nowrap">
                            {kg(r.usedKg)}
                            <div className="sub">
                              {[r.cutKg > 0 ? `cut ${kg(r.cutKg)}` : '', r.dispKg > 0 || r.dispPcs > 0 ? `dispatched ${kg(r.dispKg)} · ${fmtNum(r.dispPcs)} PCS` : ''].filter(Boolean).join(' · ') || 'nothing yet'}
                            </div>
                          </td>
                          <td className="r num nowrap strong" style={{ color: b < -0.0005 ? 'var(--crit)' : b > 0.0005 ? 'var(--warn)' : undefined }}>
                            {kg(b)}
                            {b < -0.0005 && <div className="sub">more used than received — check the weights</div>}
                          </td>
                          <td>
                            {r.jobs.map((j, i) => (
                              <span key={j}>
                                {i > 0 && ', '}
                                <button type="button" className="link-btn mono" onClick={() => openTrace(j)}>{j}</button>
                              </span>
                            ))}
                          </td>
                        </tr>
                      );
                    })}
                    {list.length > 1 && (
                      <tr className="sub-total">
                        {party && <td className="muted">Total {name}</td>}
                        <td />
                        <td />
                        <td className="r num strong">{kg(sum((r) => r.recvKg, list))}</td>
                        <td className="r num strong">{kg(sum((r) => r.usedKg, list))}</td>
                        <td className="r num strong">{kg(sum(bal, list))}</td>
                        <td />
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
