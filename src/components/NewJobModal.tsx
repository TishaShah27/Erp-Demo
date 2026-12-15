import * as api from '../db/api';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchOrder } from '../salesmod/service';
import type { OrderLine } from '../salesmod/types';
import { CheckCircle2, Layers, PackagePlus, PackageX, Scissors } from 'lucide-react';
import { useStore } from '../store/StoreContext';
import { canSee, currentUserName } from '../auth/access';
import { useOrders } from '../salesmod/hooks';
import { useDies } from '../dies/DieContext';
import { HT_JOB_WORK_PRODUCT } from '../jobwork/htItem';
import { withDocNo } from '../db/client';
import { DocNoField, useDocNo } from '../components/DocNoField';
import { lotAvailableWeight, materialKey, parseMaterialKey, STAGE_LABEL } from '../store/engine';
import { entryStage, useProductFlows } from '../products/flow';
import { useStock } from '../stock/service';
import type { ERPState } from '../store/types';
import { findMaterial, metalOf, pieceWeightKg } from '../store/materials';
import { Field, Modal, NumInput } from './ui';
import { SearchSelect } from './SearchSelect';
import { leaveForm } from '../store/forms';
import { fmtKg, fmtNum, todayISO } from './format';
import { useReceipts } from '../jobwork/receipts';
import { partyStockRows, PARTY_USE_CHANGED, usePartyUse } from '../jobwork/partyStock';

/** raw stock of one material / OD: bars (pieces) and the real weight left */
export function rawStockOf(s: ERPState, key: string) {
  const lots = s.rawMaterials.filter((l) => materialKey(l.material, l.od) === key);
  return { bars: lots.reduce((t, l) => t + l.availableQty, 0), kg: Math.round(lots.reduce((t, l) => t + lotAvailableWeight(l), 0) * 1000) / 1000 };
}

/**
 * FIFO issue preview (read-only), the same rule as the database (migration 87): the WEIGHT cut and the BARS / PIECES consumed are each
 * taken from the oldest lot first. The number of pieces cut does not use up bars.
 */
export function fifoPreview(s: ERPState, key: string, bars: number, kg: number) {
  let leftB = Math.max(0, bars);
  let leftW = Math.max(0, kg);
  const rows: { lotId: string; inwardDate: string; bars: number; kg: number }[] = [];
  const lots = s.rawMaterials
    .filter((l) => materialKey(l.material, l.od) === key && (l.availableQty > 0 || lotAvailableWeight(l) > 0))
    .sort((a, b) => a.inwardDate.localeCompare(b.inwardDate) || a.id.localeCompare(b.id));
  for (const l of lots) {
    if (leftB <= 0 && leftW <= 0.0005) break;
    const b = Math.min(l.availableQty, leftB);
    const w = Math.round(Math.min(lotAvailableWeight(l), leftW) * 1000) / 1000;
    if (b <= 0 && w <= 0) continue;
    rows.push({ lotId: l.id, inwardDate: l.inwardDate, bars: b, kg: w });
    leftB -= b;
    leftW -= w;
  }
  return { rows, shortBars: Math.max(0, leftB), shortKg: leftW > 0.0005 ? Math.round(leftW * 1000) / 1000 : 0 };
}

export function FifoPreview({ keyId, bars, kg }: { keyId: string; bars: number; kg: number }) {
  const { state } = useStore();
  if (!keyId || !(bars > 0 || kg > 0)) return null;
  const { rows, shortBars, shortKg } = fifoPreview(state, keyId, bars || 0, kg || 0);
  const short = shortBars > 0 || shortKg > 0;
  return (
    <div className={`callout ${short ? 'err' : 'info'}`}>
      <Layers size={16} />
      <div>
        <b>Taken from raw stock (oldest lot first):</b>{' '}
        {rows.map((r, i) => (
          <span key={r.lotId}>
            {i > 0 && ' + '}
            <span className="mono">{r.lotId}</span> ({fmtNum(r.bars)} bars · {fmtKg(r.kg)}, inward {r.inwardDate})
          </span>
        ))}
        {short && (
          <div>
            Short by {[shortBars > 0 ? `${fmtNum(shortBars)} bars` : '', shortKg > 0 ? fmtKg(shortKg) : ''].filter(Boolean).join(' and ')} — add a Raw Material Inward first.
          </div>
        )}
      </div>
    </div>
  );
}

/** ISO timestamp for a chosen date, keeping the current time of day */
export const tsFor = (date: string, nowTs: string) => {
  if (!date || date === nowTs.slice(0, 10)) return nowTs;
  const n = new Date(nowTs);
  const d = new Date(date + 'T00:00:00');
  d.setHours(n.getHours(), n.getMinutes(), n.getSeconds());
  return d > n ? nowTs : d.toISOString();
};

/** a finished weight over this many kg a piece was typed in grams (1795 for 1.795 kg) */
const GRAMS_ABOVE = 100;
/** Product Master's finished weight as KG for the job card; null when there is none (then it is worked out from Ø × length) */
const productKg = (w: number): string | null => (w > GRAMS_ABOVE ? String(Math.round(w) / 1000) : w > 0 ? String(w) : null);

/** New Job Card — the same header fields as the client's paper Process Route Card. */
export function NewJobModal({ open, soNo, soItemId, onClose }: { open: boolean; soNo?: string; soItemId?: number; onClose: () => void }) {
  const { state, openAction } = useStore();
  if (!state.products.length)
    return (
      <Modal
        dialog
        open={open}
        onClose={onClose}
        icon={PackagePlus}
        title="No products yet"
        subtitle="A job card is made for a product, so add the product first."
        footer={
          <>
            <button className="btn" onClick={onClose}>
              Close
            </button>
            <button className="btn btn-primary" onClick={() => leaveForm('products')}>
              Go to Product Master
            </button>
          </>
        }
      >
        <p>Open <b>Product Master</b> and add your first product (code, raw material, cutting length, finished weight and heat-treatment settings). Director and Plant Head can do this.</p>
      </Modal>
    );
  return <NewJobForm open={open} presetSo={soNo} presetItem={soItemId} onClose={onClose} openAction={openAction} />;
}

function NewJobForm({ open, presetSo, presetItem, onClose, openAction }: { open: boolean; presetSo?: string; presetItem?: number; onClose: () => void; openAction: ReturnType<typeof useStore>['openAction'] }) {
  const { state, masters, run, openTrace, busy } = useStore();
  const pf = useProductFlows();
  const st = useStock();
  const p0 = state.products.find((p) => p.id !== HT_JOB_WORK_PRODUCT) ?? state.products[0];
  const [productId, setProductId] = useState(p0.id);
  const product = state.products.find((p) => p.id === productId)!;
  const [matKey, setMatKey] = useState(materialKey(p0.material, p0.od));
  const [cutLen, setCutLen] = useState(String(p0.cuttingLength));
  // weight per piece in KG: Product Master's finished weight when the item is picked; null = worked out from Ø × length
  const [weightKg, setWeightKg] = useState<string | null>(productKg(p0.finishedWeight));
  const [planned, setPlanned] = useState('');
  // Cutting: the job card takes its raw material when it is made (migration 94): the Total Weight (KG) from the lots' weight, and ONLY
  // the Round Bars Consumed typed here from the bar count — the quantity to cut never uses up bars
  const [bars, setBars] = useState('');
  const [kgTyped, setKgTyped] = useState<string | null>(null);
  const [dieNo, setDieNo] = useState(p0.dieNo);
  // End Piece (KG): the leftover end of the bar, weighed at cutting. Taken from the same stock and recorded as a rejection (migration 111)
  const [endPiece, setEndPiece] = useState('');
  const [machineNo, setMachineNo] = useState('');
  // Regular / Sales Stock = our own Raw Inventory; Job Work / Party Material = a party's material held in Party Inventory (migration 114)
  const [mode, setMode] = useState<'regular' | 'party'>('regular');
  const isParty = mode === 'party';
  const [partyName, setPartyName] = useState('');
  const [partyPick, setPartyPick] = useState('');
  const rcv = useReceipts();
  const partyUse = usePartyUse();
  const partyRows = useMemo(() => partyStockRows(state, rcv.items, partyUse), [state, rcv.items, partyUse]);
  const partyNames = useMemo(() => [...new Set(partyRows.map((r) => r.party))], [partyRows]);
  const partySizes = partyRows.filter((r) => r.party === partyName);
  const rowKey = (r: { material: string; size?: number }) => `${r.material}|${r.size ?? ''}`;
  const partyRow = partySizes.find((r) => rowKey(r) === partyPick);
  const choosePartyName = (n: string) => {
    setPartyName(n);
    const rows = partyRows.filter((r) => r.party === n);
    setPartyPick(rows.length ? rowKey(rows[0]) : '');
    setKgTyped(null);
  };
  const [date, setDate] = useState(todayISO());
  const { data: dieData } = useDies();
  const [customer, setCustomer] = useState('');
  const [soNo, setSoNo] = useState('');
  const { orders } = useOrders();
  const openOrders = orders.filter((o) => o.status === 'Confirmed' || o.status === 'In Production');
  // the chosen order's lines; choosing an order fills in the item (matched by name in Product Master) and the quantity of a PCS line
  const [soLines, setSoLines] = useState<OrderLine[]>([]);
  // the order line this job card is for (migration 97): once the job card is made, that line leaves Pending Sales Orders
  const [soItemId, setSoItemId] = useState<number | undefined>(undefined);
  const findProduct = (name: string) => {
    const n = name.trim().toLowerCase();
    if (!n) return undefined;
    return (
      state.products.find((p) => p.name.trim().toLowerCase() === n) ??
      state.products.find((p) => p.code.trim().toLowerCase() === n) ??
      state.products.find((p) => p.name.trim().toLowerCase().includes(n) || n.includes(p.name.trim().toLowerCase()))
    );
  };
  const applyLine = (l: OrderLine) => {
    setSoItemId(l.id || undefined);
    const p = findProduct(l.product);
    if (p) pickProduct(p.id);
    // the quantity still to send (a line can go to production in parts: 300 of 500 sent → 200), else the whole line; it can be changed
    const left = l.pendingQty != null && l.pendingQty > 0 ? l.pendingQty : l.qty;
    if (left && left > 0 && (l.uom || 'PCS').toUpperCase() === 'PCS') setPlanned(String(Math.round(left)));
  };
  // the order line chosen, and what of it is still to send (PCS lines only)
  const soLine = soItemId ? soLines.find((l) => l.id === soItemId) : undefined;
  const lineLeft = soLine && (soLine.uom || 'PCS').toUpperCase() === 'PCS' ? (soLine.pendingQty ?? soLine.qty ?? 0) : null;
  const pickOrder = (no: string, itemId?: number) => {
    setSoNo(no);
    setSoLines([]);
    setSoItemId(undefined);
    const o = orders.find((x) => x.soNo === no);
    if (o?.customer) setCustomer(o.customer);
    if (!o) return;
    void fetchOrder(o.id)
      .then(({ lines }) => {
        setSoLines(lines);
        // the line asked for (Dashboard → Send to Production), else the first line not sent yet that is in Product Master
        const open = lines.filter((l) => !l.sent);
        const first = (itemId ? lines.find((l) => l.id === itemId) : undefined) ?? open.find((l) => findProduct(l.product)) ?? open[0] ?? lines[0];
        if (first) applyLine(first);
      })
      .catch(() => undefined);
  };
  // opened from Dashboard → Pending Sales Orders → Send to Production: the order is chosen as soon as the orders are loaded
  const presetDone = useRef(false);
  useEffect(() => {
    if (!presetSo || presetDone.current || !orders.some((o) => o.soNo === presetSo)) return;
    presetDone.current = true;
    pickOrder(presetSo, presetItem);
  }, [orders, presetSo]); // eslint-disable-line react-hooks/exhaustive-deps

  const materials = useMemo(() => {
    const m = new Map<string, { kg: number; bars: number }>();
    // every product's raw material is listed, even before it has stock
    for (const p of state.products) m.set(materialKey(p.material, p.od), { kg: 0, bars: 0 });
    for (const l of state.rawMaterials) {
      const k = materialKey(l.material, l.od);
      const g = m.get(k) ?? { kg: 0, bars: 0 };
      m.set(k, { kg: g.kg + lotAvailableWeight(l), bars: g.bars + l.availableQty });
    }
    return [...m.entries()];
  }, [state.rawMaterials, state.products]);

  const doc = useDocNo('job', open);
  const mat = parseMaterialKey(matKey);
  const spec = findMaterial(mat.material);
  const autoWeightKg = spec && Number(cutLen) > 0 ? Math.round(pieceWeightKg(mat.od, Number(cutLen), spec.density) * 1000) / 1000 : 0;
  const weightShown = weightKg ?? (autoWeightKg ? String(autoWeightKg) : '');
  const weightFromProduct = weightKg !== null && weightKg === productKg(product.finishedWeight);
  const weightInGrams = weightFromProduct && product.finishedWeight > GRAMS_ABOVE;

  // the customer's items: products whose Default Customer (Product Master) is this customer — the item list shows only those
  const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const customerOptions = useMemo(() => {
    const by = new Map<string, { name: string; items: number }>();
    const add = (n: string, item: boolean) => {
      const k = n.trim().toLowerCase();
      if (!k) return;
      const e = by.get(k) ?? { name: n.trim(), items: 0 };
      if (item) e.items++;
      by.set(k, e);
    };
    masters.customers.forEach((c) => add(c, false));
    state.products.forEach((p) => add(p.defaultCustomer ?? '', true));
    if (customer) add(customer, false);
    // customers that have items first (A → Z), then the rest (A → Z)
    return [...by.values()].sort((a, b) => Number(b.items > 0) - Number(a.items > 0) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }, [masters.customers, state.products, customer]);
  const custProducts = customer ? state.products.filter((p) => p.id !== HT_JOB_WORK_PRODUCT && p.defaultCustomer && sameName(p.defaultCustomer, customer)) : [];
  // a customer with no item in Product Master: nothing to make for them — the form says so in red and cannot be saved
  // (an item picked from a Sales Order line still goes through: the order says what to make)
  const fromOrder = !!soNo && soLines.some((l) => findProduct(l.product)?.id === productId);
  const noItems = !isParty && !!customer && custProducts.length === 0 && !fromOrder;
  const itemOptions = custProducts.length ? (custProducts.some((p) => p.id === productId) ? custProducts : [product, ...custProducts]) : state.products.filter((p) => p.id !== HT_JOB_WORK_PRODUCT);
  // the bars offered: only the same metal as the item's raw material (a Brass item never offers Aluminium); any size of it can be picked
  const metal = metalOf(product.material);
  const matOptions = metal ? materials.filter(([k]) => k === matKey || metalOf(parseMaterialKey(k).material) === metal) : materials;
  const plannedN = Number(planned);
  // where this product starts: Cutting uses raw bar (net of what other job cards already planned); a later process uses our own stock of parts
  const entry = entryStage(pf.of(productId));
  const fromParts = !isParty && entry !== 'cutting';
  const partsAvail = st.semiOf(productId, entry)?.available ?? 0;
  const rawNow = rawStockOf(state, matKey);
  // the stock this job card draws on: our Raw Inventory, or the party's material of the chosen size
  const stockNow = isParty ? { kg: Math.round((partyRow?.kg ?? 0) * 1000) / 1000, bars: 0 } : rawNow;
  // a product that starts after Cutting uses our parts stock, which is still limited; the quantity to CUT is not limited by the bar count
  const errPlanned = planned === '' ? null : !(plannedN > 0) || !Number.isInteger(plannedN) ? 'Enter a whole quantity' : fromParts && plannedN > partsAvail ? `Only ${partsAvail} PCS in stock for ${STAGE_LABEL[entry]}` : null;
  const barsN = bars.trim() === '' ? 0 : Number(bars);
  // bars come off the bar count only as typed; the only limit is the bars really in stock
  const errBars = fromParts || bars.trim() === '' ? null : !(barsN >= 0) || !Number.isInteger(barsN) ? 'Enter a whole number' : barsN > stockNow.bars ? `Only ${fmtNum(stockNow.bars)} bars in stock` : null;
  // the weight this job takes from stock: pieces × weight per piece, or typed over
  const autoKg = !fromParts && plannedN > 0 && Number(weightShown) > 0 ? Math.round(plannedN * Number(weightShown) * 1000) / 1000 : 0;
  const kgShown = kgTyped ?? (autoKg ? String(autoKg) : '');
  const cutKg = fromParts ? 0 : Number(kgShown) || 0;
  // the ONLY stock check: the weight
  const errKg = fromParts ? null : kgShown.trim() === '' ? (planned === '' ? null : 'Enter the total weight') : !(cutKg > 0) ? 'Enter the weight in KG' : cutKg > stockNow.kg + 0.0005 ? `Only ${fmtKg(stockNow.kg)} in stock` : null;
  const endKg = fromParts ? 0 : Number(endPiece) || 0;
  const errEnd = fromParts || endPiece.trim() === '' ? null : !(endKg > 0) ? 'A weight above 0' : cutKg + endKg > stockNow.kg + 0.0005 ? `Total weight + end piece is more than the ${fmtKg(stockNow.kg)} in stock` : null;
  const invalid = (isParty && (!partyName || !partyRow)) || !!errEnd || noItems || planned === '' || !!errPlanned || !!errBars || !!errKg || (!fromParts && !(cutKg > 0)) || !(Number(cutLen) > 0);

  const pickProduct = (id: string) => {
    const p = state.products.find((x) => x.id === id)!;
    setProductId(id);
    setMatKey(materialKey(p.material, p.od));
    setCutLen(String(p.cuttingLength));
    setDieNo(p.dieNo);
    setWeightKg(productKg(p.finishedWeight));
    setKgTyped(null);
    // on a party's material: the party's bar of the item's material and size is picked when they have it
    if (isParty) {
      const hit = partyRows.find((r) => r.party === partyName && r.material.toLowerCase() === p.material.toLowerCase() && r.size === p.od);
      if (hit) setPartyPick(rowKey(hit));
    }
  };
  // a customer picked: if the item on the form is not one of theirs, their first item takes its place
  const pickCustomer = (c: string) => {
    setCustomer(c);
    if (!c) return;
    const theirs = state.products.filter((p) => p.defaultCustomer && sameName(p.defaultCustomer, c));
    if (theirs.length && !theirs.some((p) => p.id === productId)) pickProduct(theirs[0].id);
  };

  const submit = async () => {
    let created = '';
    const ok = await withDocNo(doc.custom, () => run(
      async (now) => {
        const input = { productId, plannedQty: plannedN, customer: customer || undefined, salesOrderNo: soNo || undefined, salesOrderItemId: soNo ? soItemId : undefined, materialKey: matKey, cuttingLength: Number(cutLen), pieceWeightG: Number(weightShown) > 0 ? Math.round(Number(weightShown) * 1000) : undefined, dieNo, machineNo };
        if (isParty && partyRow) {
          created = await api.createJobPartyStock({ productId, plannedQty: plannedN, party: partyName, material: partyRow.material, sizeMm: partyRow.size, weightKg: cutKg, endPieceKg: endKg, processes: { ...pf.of(productId), cutting: true } as unknown as Record<string, boolean>, cuttingLength: Number(cutLen), dieNo, machineNo }, currentUserName(), tsFor(date, now));
          window.dispatchEvent(new Event(PARTY_USE_CHANGED));
          return;
        }
        created = fromParts ? await api.createJob(input, tsFor(date, now)) : await api.createJobWithStock({ ...input, weightKg: cutKg, bars: barsN }, tsFor(date, now));
        if (!fromParts && endKg > 0) await api.recordCuttingEndPiece(created, endKg, currentUserName());
      },
      { title: 'Job card created', message: isParty ? `${plannedN} PCS of ${product.name} to cut · ${fmtKg(cutKg)} taken from ${partyName}'s material in Party Inventory.` : fromParts ? `${plannedN} PCS of ${product.name} taken from our stock — it starts at ${STAGE_LABEL[entry]}.` : `${plannedN} PCS of ${product.name} to cut · ${fmtKg(cutKg)}${barsN ? ` and ${fmtNum(barsN)} bars` : ''} taken from Raw Inventory.` },
    ));
    if (ok) {
      onClose();
      setTimeout(() => openTrace(created), 250);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      icon={Scissors}
      title="New Job Card"
      subtitle="Same fields as the Process Route Card. The Job Card No. stays with the material up to Dispatch."
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={invalid || busy} onClick={submit}>
            Create Job Card
          </button>
        </>
      }
    >
      {canSee('party_names') && (
        <div className="seg" role="tablist" aria-label="Whose material" style={{ marginBottom: 14 }}>
          <button type="button" role="tab" aria-selected={!isParty} className={!isParty ? 'on' : ''} onClick={() => setMode('regular')}>Regular / Sales Stock</button>
          <button type="button" role="tab" aria-selected={isParty} className={isParty ? 'on' : ''} onClick={() => { setMode('party'); setKgTyped(null); if (!partyName && partyNames.length) choosePartyName(partyNames[0]); }}>Job Work / Party Material</button>
        </div>
      )}
      <div className="form-grid three">
        <DocNoField label="Job Card No." no={doc.no} setNo={doc.setNo} />
        <Field label="Date">
          <input className="input" type="date" max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        {isParty && (
          <>
            <Field label="Party" required error={partyNames.length ? undefined : 'No party has material in Party Inventory yet — receive it in Job Work In first'}>
              <select value={partyName} onChange={(e) => choosePartyName(e.target.value)}>
                <option value="">— Choose the party —</option>
                {partyNames.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </Field>
            <Field label="Material / Bar OD" required>
              <select value={partyPick} onChange={(e) => { setPartyPick(e.target.value); setKgTyped(null); }} disabled={!partyName}>
                {partySizes.map((r) => <option key={rowKey(r)} value={rowKey(r)}>{r.material}{r.size ? ` — Ø${r.size} mm` : ''} ({fmtNum(Math.round(r.kg * 10) / 10)} KG left)</option>)}
              </select>
            </Field>
          </>
        )}
        {!isParty && canSee('party_names') && (
          <Field label="Customer" hint={undefined}>
            <SearchSelect
              value={customer}
              onChange={pickCustomer}
              emptyLabel="— All customers —"
              placeholder="Type a customer name…"
              ariaLabel="Customer"
              options={customerOptions.map((c) => ({ value: c.name, label: c.name, sub: c.items ? `${c.items} item${c.items === 1 ? '' : 's'}` : 'no items', group: c.items ? 'Customers with items' : 'No items in Product Master' }))}
            />
          </Field>
        )}
        {!isParty && openOrders.length > 0 && (
          <Field label="Sales Order">
            <select value={soNo} onChange={(e) => pickOrder(e.target.value)}>
              <option value="">— not for an order —</option>
              {openOrders.map((o) => (
                <option key={o.id} value={o.soNo}>{o.soNo}{canSee('party_names') && o.customer ? ` — ${o.customer}` : ''}</option>
              ))}
            </select>
          </Field>
        )}
        <Field
          label="Item Name"
          required
          hint={customer && custProducts.length ? `${custProducts.length} item${custProducts.length === 1 ? '' : 's'} of this customer` : undefined}
          error={noItems ? `No item for ${customer} in Product Master` : undefined}
        >
          {noItems ? (
            <select className="bad" disabled value="">
              <option value="">— No item for this customer —</option>
            </select>
          ) : (
            <select value={productId} onChange={(e) => pickProduct(e.target.value)}>
              {itemOptions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        {!isParty && !fromParts && !noItems && (
        <Field label="Material / Bar OD" required hint={`${fmtKg(stockNow.kg)} · ${fmtNum(stockNow.bars)} bars in stock`}>
          <select
            value={matKey}
            onChange={(e) => {
              setMatKey(e.target.value);
              setWeightKg(null);
              setKgTyped(null);
            }}
          >
            {matOptions.map(([k, a]) => (
              <option key={k} value={k}>
                {k.split('|')[0]} — Ø{k.split('|')[1]} ({fmtNum(Math.round(a.kg * 10) / 10)} KG · {fmtNum(a.bars)} bars)
              </option>
            ))}
          </select>
        </Field>
        )}
        {!fromParts && !noItems && (
        <Field label="Length" required>
          <NumInput
            value={cutLen}
            onChange={(v) => {
              setCutLen(v);
              setWeightKg(null);
            }}
            suffix="mm"
            step="any"
          />
        </Field>
        )}
        {!fromParts && !noItems && (
        <Field
          label="Weight per piece"
          hint={
            weightInGrams ? `Product Master has ${product.finishedWeight} — read as grams. Correct it to ${weightShown} kg.` : undefined
          }
        >
          <NumInput
            value={weightShown}
            onChange={(v) => {
              setWeightKg(v);
              setKgTyped(null);
            }}
            suffix="KG"
            step="any"
          />
        </Field>
        )}
        {!noItems && (
        <Field label={fromParts ? `Qty to ${STAGE_LABEL[entry]}` : 'Qty to Cut'} required error={errPlanned} hint={
            lineLeft != null && lineLeft > 0
              ? plannedN > lineLeft
                ? `More than the ${fmtNum(lineLeft)} PCS left on this order line`
                : plannedN > 0 && plannedN < lineLeft
                  ? `${fmtNum(lineLeft - plannedN)} PCS of this order line stay pending — send them later`
                  : `${fmtNum(lineLeft)} PCS left on this order line — enter less to send part of it`
              : fromParts
                ? `${fmtNum(partsAvail)} PCS in our stock`
                : undefined
          }>
          <NumInput
            value={planned}
            onChange={(v) => {
              setPlanned(v);
              setKgTyped(null);
            }}
            bad={!!errPlanned}
            autoFocus
          />
        </Field>
        )}
        {!isParty && !fromParts && !noItems && (
          <Field label="Round Bars Consumed" error={errBars} hint={`${fmtNum(stockNow.bars)} bars in stock`}>
            <NumInput value={bars} onChange={setBars} bad={!!errBars} suffix="bars" />
          </Field>
        )}
        {!fromParts && !noItems && (
          <Field label="Total Weight (KG)" required error={errKg} hint={isParty ? `${fmtKg(stockNow.kg)} left of this party's material` : `${fmtKg(stockNow.kg)} in stock`}>
            <NumInput value={kgShown} onChange={setKgTyped} bad={!!errKg} suffix="KG" step="any" />
          </Field>
        )}
        {!fromParts && !noItems && (
          <Field label="End Piece (KG)" error={errEnd}>
            <NumInput value={endPiece} onChange={setEndPiece} bad={!!errEnd} suffix="KG" step="any" />
          </Field>
        )}
        {!noItems && (
        <>
        <Field label="Die No.">
          <input className="input mono" list="job-die-list" value={dieNo} onChange={(e) => setDieNo(e.target.value)} placeholder="Optional — pick a forging die" />
          <datalist id="job-die-list">
            {dieData.forgingDies.filter((d) => d.status === 'Available' || d.status === 'In Production').map((d) => (
              <option key={d.code} value={d.code}>{d.status}</option>
            ))}
          </datalist>
        </Field>
        <Field label="Machine No.">
          <select value={machineNo} onChange={(e) => setMachineNo(e.target.value)}>
            <option value="">Optional</option>
            {[...masters.machines.cutting, ...masters.machines.forging, ...masters.machines.trimming].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </Field>
        </>
        )}
      </div>

      {noItems && (
        <div className="callout err" style={{ marginBottom: 12 }}>
          <PackageX size={16} />
          <div style={{ flex: 1 }}>
            <b>{customer}</b> has no item in Product Master, so a job card cannot be made for them. Add the item in Product Master with
            Default Customer <b>{customer}</b>, or pick another customer.
          </div>
          <button className="btn btn-sm btn-primary" onClick={() => leaveForm('products')}>
            Product Master
          </button>
        </div>
      )}

      {soNo && soLines.length > 0 && (
        <div className={`callout ${soLines.some((l) => findProduct(l.product)) ? 'info' : 'warn'}`} style={{ marginBottom: 12 }}>
          <div style={{ flex: 1 }}>
            <b>{soNo}</b>
            {soLines.length > 1
              ? ` has ${soLines.length} items (${soLines.filter((l) => !l.sent).length} not sent yet) — this job card is for ONE item; send the others later:`
              : ':'}
            <div style={{ display: 'grid', gap: 4, marginTop: 6, maxHeight: 220, overflowY: 'auto' }}>
              {soLines.map((l, k) => {
                const p = findProduct(l.product);
                const on = l.id ? l.id === soItemId : !!p && p.id === productId;
                return (
                  <button
                    key={l.id ?? k}
                    type="button"
                    className={`btn btn-sm ${on ? 'btn-primary' : 'btn-subtle'}`}
                    style={{ justifyContent: 'flex-start', textAlign: 'left', opacity: l.sent && !on ? 0.65 : 1 }}
                    onClick={() => applyLine(l)}
                    title={l.sent ? `Already sent to production (${l.jobNos}) — pick it only to make another job card for it` : p ? `Use ${p.name}` : 'No product with this name in Product Master'}
                  >
                    {l.sent && <CheckCircle2 size={13} />}
                    {soLines.length > 1 ? `${k + 1}. ` : ''}
                    {l.product || '—'}
                    {l.qty ? ` — Qty: ${fmtNum(l.qty)} ${l.uom || 'PCS'}` : ''}
                    {l.sent ? ` · sent (${l.jobNos})` : (l.sentQty ?? 0) > 0 ? ` · ${fmtNum(l.sentQty ?? 0)} sent, ${fmtNum(l.pendingQty ?? 0)} left (${l.jobNos})` : ''}
                    {!p ? ' (not in Product Master)' : ''}
                  </button>
                );
              })}
            </div>
            {!soLines.some((l) => findProduct(l.product)) && <div style={{ marginTop: 6 }}>No product in Product Master has this name — choose the Item Name yourself.</div>}
          </div>
        </div>
      )}

      {noItems ? null : fromParts ? (
        <div className={`callout ${partsAvail > 0 ? 'info' : 'warn'}`}>
          <PackagePlus size={16} />
          <div style={{ flex: 1 }}>
            {product.name} starts at <b>{STAGE_LABEL[entry]}</b>, so the pieces come from our stock of parts: <b>{fmtNum(partsAvail)} PCS</b> ready for {STAGE_LABEL[entry]}.
            {partsAvail === 0 && ' Add the stock on this product in Product Master first.'}
          </div>
          <button className="btn btn-sm btn-primary" onClick={() => leaveForm('products')}>
            Product Master
          </button>
        </div>
      ) : stockNow.kg <= 0 ? (
        <div className="callout warn">
          <PackagePlus size={16} />
          <div style={{ flex: 1 }}>
            No stock of <b>{mat.material} Ø{mat.od} mm</b>. Add a raw material inward first.
          </div>
          <button className="btn btn-sm btn-primary" onClick={() => openAction({ kind: 'inward', material: mat.material, od: mat.od })}>
            Add Raw Material Inward
          </button>
        </div>
      ) : (
        <FifoPreview keyId={matKey} bars={barsN} kg={cutKg} />
      )}
    </Modal>
  );
}
