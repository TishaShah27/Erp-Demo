import { useMemo, useState } from 'react';
import { ArrowLeft, Boxes, CheckCircle2, Eye, Package, Pencil, Plus, Send, Trash2, Undo2, X } from 'lucide-react';
import { Conf, Write, canSee, currentUserName, searchable } from '../auth/access';
import { Confirm, Empty, Field, FilterMenu, JobLink, Modal, NumInput, PageHeader, Search, Tabs } from '../components/ui';
import { fmtDate, fmtNum, matches, todayISO } from '../components/format';
import {
  boxesPending,
  cratesPending,
  daysLeft,
  deleteJobWorkOut,
  dueLabel,
  itemNames,
  pendingText,
  receiveJobWorkOut,
  saveJobWorkOut,
  setJobWorkOutStatus,
  totalQty,
  turnaroundDays,
  useJobWorkOut,
  vendorBalances,
  type JobWorkOut,
  type OutItem, type OutInput,
  type OutStatus,
} from '../jobworkout/service';
import { useStore } from '../store/StoreContext';
import { DocButtons, DocMenu } from '../export/docOutput';
import { RETURNS_CHANGED, containerBalances, decideReturn, reopenReturn, useReturns, type ContainerReturn } from '../jobworkout/returns';
import * as docs from '../export/documents';
import { ListButtons } from '../export/docOutput';
import { FORM_FORMATS } from '../export/xlsxSheet';
import { usePaged } from '../components/Pager';

const PROCESSES = ['Cutting', 'Forging', 'Trimming', 'Heat Treatment', 'CNC Machining', 'VMC', 'Machining', 'Plating', 'Grinding', 'Other'];
const UOMS = ['KG', 'PCS', 'SET']; // work is sent out by weight, so KG comes first
/** what an item can be packed in; anything else is typed under Other */
const PACKS = ['Bag', 'Carton', 'Box'];
const statusChip = { Sent: 'chip chip-run', Received: 'chip chip-up', Cancelled: 'chip chip-subtle' } as const;
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
const qtyText = (j: JobWorkOut) => {
  const t = totalQty(j.items);
  return t ? `${fmtNum(t.qty)} ${t.uom}` : `${j.items.length} items`;
};

/** how close the due date is, as a chip: red when late, amber inside the reminder window */
function DueChip({ j }: { j: JobWorkOut }) {
  const n = j.status === 'Sent' ? daysLeft(j) : null;
  if (n === null) return <span className="muted">{j.dueDate ? fmtDate(j.dueDate) : '—'}</span>;
  return (
    <>
      <div className="nowrap">{fmtDate(j.dueDate)}</div>
      <span className={n < 0 ? 'chip chip-hot' : n <= j.remindDays ? 'chip chip-wait' : 'chip'}>{dueLabel(n)}</span>
    </>
  );
}

/** crates / boxes of one entry: sent, and what is still with the party */
function Containers({ j }: { j: JobWorkOut }) {
  if (!j.cratesSent && !j.boxesSent) return <span className="muted">—</span>;
  const c = cratesPending(j);
  const b = boxesPending(j);
  return (
    <>
      <div className="nowrap">
        {j.cratesSent} crate{j.cratesSent === 1 ? '' : 's'} · {j.boxesSent} box{j.boxesSent === 1 ? '' : 'es'}
      </div>
      {c || b ? (
        <span className="chip chip-wait">{[c ? `${c} crate${c === 1 ? '' : 's'}` : '', b ? `${b} box${b === 1 ? '' : 'es'}` : ''].filter(Boolean).join(' · ')} pending</span>
      ) : (
        j.status === 'Received' && <span className="chip chip-up">All returned</span>
      )}
    </>
  );
}

/**
 * Workflow → Job Work Out: work we gave to somebody else, on our Delivery Challan — one or more items, the plastic crates and packing
 * boxes it went in, the due date (with reminders), and what came back. Nothing here uses our inventory.
 */
export function JobWorkOutPage() {
  const { toast } = useStore();
  const jw = useJobWorkOut();
  const [tab, setTab] = useState<'entries' | 'vendors' | 'crates' | 'reports'>('entries');
  const returns = useReturns();
  const awaiting = returns.items.filter((r) => r.status === 'Pending').length;
  const [q, setQ] = useState('');
  const [statusF, setStatusF] = useState<'all' | OutStatus | 'late' | 'pending'>('all');
  const [editing, setEditing] = useState<JobWorkOut | 'new' | null>(null);
  const [receiving, setReceiving] = useState<JobWorkOut | null>(null);
  const [viewing, setViewing] = useState<JobWorkOut | null>(null);
  const [deleting, setDeleting] = useState<JobWorkOut | null>(null);

  const sent = jw.items.filter((j) => j.status === 'Sent');
  const late = sent.filter((j) => (daysLeft(j) ?? 1) < 0);
  const soon = sent.filter((j) => { const n = daysLeft(j); return n !== null && n >= 0 && n <= j.remindDays; });
  const withPending = jw.items.filter((j) => cratesPending(j) + boxesPending(j) > 0);
  const vendors = useMemo(() => vendorBalances(jw.items), [jw.items]);
  const owing = vendors.filter((v) => v.cratesPending + v.boxesPending > 0);
  const cratesOut = vendors.reduce((t, v) => t + v.cratesPending, 0);
  const boxesOut = vendors.reduce((t, v) => t + v.boxesPending, 0);

  const rows = useMemo(
    () =>
      jw.items
        .filter((j) =>
          statusF === 'all' ? true : statusF === 'late' ? j.status === 'Sent' && (daysLeft(j) ?? 1) < 0 : statusF === 'pending' ? cratesPending(j) + boxesPending(j) > 0 : j.status === statusF,
        )
        .filter((j) => matches(q, j.outNo, itemNames(j), j.process, j.challanNo, j.partyReturnChallan, j.jobNo, searchable(j.vendor)))
        // open work first, the nearest due date at the top
        .sort((a, b) => (a.status === 'Sent' ? 0 : 1) - (b.status === 'Sent' ? 0 : 1) || (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || b.id - a.id),
    [jw.items, statusF, q],
  );
  const pg = usePaged(rows, rows.length);

  const fail = (title: string) => (e: unknown) => toast({ kind: 'error', title, message: e instanceof Error ? e.message : String(e) });

  if (editing) return <OutForm entry={editing === 'new' ? null : editing} items={jw.items} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await jw.reload(); }} />;

  const add = (
    <Write res="job_work_out">
      <button className="btn btn-primary" onClick={() => setEditing('new')}>
        <Plus size={15} /> Add Job Work Out
      </button>
    </Write>
  );

  return (
    <>
      <PageHeader
        eyebrow="Accounting"
        title="Job Work Out"
        actions={
          jw.items.length > 0 ? (
            <>
              <ListButtons
                doc={() => ({
                  filename: 'Job-Work-Out',
                  title: 'Job Work Out',
                  form: FORM_FORMATS.jobWorkOut,
                  rows: rows.map((j) => ({ no: j.outNo, dc: j.challanNo, date: j.outDate, vendor: j.vendor, item: itemNames(j), process: j.process, qty: totalQty(j.items)?.qty ?? '', uom: totalQty(j.items)?.uom ?? 'MIXED', crates: j.cratesSent, cratesBack: j.cratesReturned, boxes: j.boxesSent, boxesBack: j.boxesReturned, due: j.dueDate, status: j.status === 'Sent' ? 'With others' : j.status === 'Received' ? 'Received back' : j.status, back: j.receivedOn, party: j.partyReturnChallan, days: turnaroundDays(j) ?? '' })),
                  cols: [
                    { label: 'Entry', key: 'no' },
                    { label: 'Delivery Challan', key: 'dc' },
                    { label: 'Date', key: 'date', kind: 'date' },
                    { label: 'Given To', key: 'vendor', width: 24 },
                    { label: 'Items', key: 'item', width: 28 },
                    { label: 'Work', key: 'process' },
                    { label: 'Qty', key: 'qty', kind: 'num' },
                    { label: 'UOM', key: 'uom' },
                    { label: 'Crates Sent', key: 'crates', kind: 'num' },
                    { label: 'Crates Back', key: 'cratesBack', kind: 'num' },
                    { label: 'Boxes Sent', key: 'boxes', kind: 'num' },
                    { label: 'Boxes Back', key: 'boxesBack', kind: 'num' },
                    { label: 'Due', key: 'due', kind: 'date' },
                    { label: 'Status', key: 'status' },
                    { label: 'Received On', key: 'back', kind: 'date' },
                    { label: 'Party Challan', key: 'party' },
                    { label: 'Days', key: 'days', kind: 'num' },
                  ],
                  totals: ['crates', 'cratesBack', 'boxes', 'boxesBack'],
                })}
              />
              {add}
            </>
          ) : undefined
        }
      />
      {jw.error && <div className="callout warn" style={{ marginBottom: 16 }}>{jw.error}</div>}

      {/* crates / boxes still with a party: one line per vendor */}
      {owing.length > 0 && (
        <div className="callout warn jwo-owing" style={{ marginBottom: 16 }}>
          <Package size={16} />
          <div>
            <b>Crates / boxes not returned yet</b>
            <ul>
              {owing.map((v) => (
                <li key={v.vendor}>
                  <button type="button" className="link-btn" onClick={() => { setTab('entries'); setStatusF('pending'); setQ(canSee('party_names') ? v.vendor : ''); }}>
                    {pendingText(v)}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {jw.items.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <Tabs value={tab} onChange={setTab} items={[{ value: 'entries', label: 'Challans', count: jw.items.length }, { value: 'vendors', label: 'Vendor Summary', count: vendors.length }, { value: 'reports', label: 'Reports' }, { value: 'crates', label: 'Crates tracking', count: awaiting || undefined, tone: awaiting ? 'amber' as const : undefined }]} />
        </div>
      )}

      {tab === 'reports' ? (
        <>
          <div className="fstats">
            <div className="fstat fstat-run">
              <span>With others</span>
              <b>{sent.length}</b>
            </div>
            <div className={`fstat ${soon.length ? 'fstat-hold' : ''}`}>
              <span>Due soon</span>
              <b>{soon.length}</b>
            </div>
            <div className="fstat">
              <span>Overdue</span>
              <b style={{ color: late.length ? 'var(--crit)' : undefined }}>{late.length}</b>
            </div>
            <div className="fstat fstat-free">
              <span>Received back</span>
              <b>{jw.items.filter((j) => j.status === 'Received').length}</b>
            </div>
            <div className={`fstat ${cratesOut + boxesOut ? 'fstat-hold' : ''}`}>
              <span>Crates / Boxes pending</span>
              <b>
                {cratesOut} <small>crates</small> · {boxesOut} <small>boxes</small>
              </b>
            </div>
          </div>

          <RejectionSummary list={jw.items} />

          <div className="card">
            <div className="card-head"><h3>Recent activity</h3><span className="sub">The latest challans given out and received back</span></div>
            <div className="table-wrap">
              <table className="tbl compact">
                <thead><tr><th>When</th><th>Challan</th><Conf g="party_names"><th>Party</th></Conf><th>What happened</th><th className="r">Qty</th></tr></thead>
                <tbody>
                  {[...jw.items.flatMap((j) => [{ at: j.outDate, j, what: 'Given out' }, ...(j.status === 'Received' && j.receivedOn ? [{ at: j.receivedOn, j, what: 'Received back' }] : [])])]
                    .sort((a, b) => b.at.localeCompare(a.at))
                    .slice(0, 12)
                    .map((x, i) => (
                      <tr key={i}>
                        <td className="nowrap">{fmtDate(x.at)}</td>
                        <td className="mono">{x.j.challanNo || x.j.outNo}</td>
                        <Conf g="party_names"><td className="strong">{x.j.vendor || '—'}</td></Conf>
                        <td>{x.what}{x.j.process ? <span className="muted"> · {x.j.process}</span> : null}</td>
                        <td className="r num">{qtyText(x.j)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}
      {tab === 'reports' ? null : tab === 'crates' ? (
        <CratesTracking challans={jw.items} returns={returns} />
      ) : tab === 'vendors' && jw.items.length > 0 ? (
        <VendorSummary list={jw.items} />
      ) : (
        <div className="card">
          {!jw.loaded ? (
            <div className="card-center-msg">Loading…</div>
          ) : jw.items.length === 0 ? (
            <Empty icon={Send} title="No job work given out yet" text="Note down the work you give to somebody else — who has it, which items, how many, the crates and boxes it went in, and when it is due. You get a reminder as the due date gets close." action={add} />
          ) : (
            <>
              <div className="toolbar">
                <Search value={q} onChange={setQ} placeholder={canSee('party_names') ? 'Search challan, vendor, item…' : 'Search challan, item…'} />
                <FilterMenu
                  groups={[
                    {
                      label: 'Status',
                      value: statusF,
                      onChange: (v) => setStatusF(v as typeof statusF),
                      options: [
                        { value: 'all', label: 'All', count: jw.items.length },
                        { value: 'Sent', label: 'With others', count: sent.length },
                        { value: 'late', label: 'Overdue', count: late.length },
                        { value: 'pending', label: 'Crates / boxes pending', count: withPending.length },
                        { value: 'Received', label: 'Received back', count: jw.items.filter((j) => j.status === 'Received').length },
                        { value: 'Cancelled', label: 'Cancelled', count: jw.items.filter((j) => j.status === 'Cancelled').length },
                      ],
                    },
                  ]}
                />
              </div>
              {rows.length === 0 ? (
                <Empty icon={Send} title="No matches" text="Try a different search or filter." />
              ) : (
                <div className="table-wrap">
                  <table className="tbl compact">
                    <thead>
                      <tr>
                        <th>Delivery Challan</th>
                        <Conf g="party_names">
                          <th>Given to</th>
                        </Conf>
                        <th>Items / Work</th>
                        <th className="r">Qty</th>
                        <th>Crates / Boxes</th>
                        <th>Due</th>
                        <th>Status</th>
                        <th className="act">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pg.rows.map((j) => {
                        const td = turnaroundDays(j);
                        const pend = cratesPending(j) + boxesPending(j);
                        return (
                          <tr key={j.id}>
                            <td className="nowrap">
                              <div className="mono strong">{j.challanNo || j.outNo}</div>
                              <div className="sub">
                                {j.challanNo ? `${j.outNo} · ` : ''}
                                {fmtDate(j.outDate)}
                              </div>
                            </td>
                            <Conf g="party_names">
                              <td>
                                <button type="button" className="btn-link strong" style={{ textAlign: 'left' }} title="View the challan and download the PDF" onClick={() => setViewing(j)}>
                                  {j.vendor || '—'}
                                </button>
                                <div className="sub">{j.contact}</div>
                              </td>
                            </Conf>
                            <td>
                              <div className="strong" title={j.items.map((x) => `${x.item}: ${fmtNum(x.qty)} ${x.uom}`).join('\n')}>
                                {j.items[0]?.item}
                                {j.items.length > 1 && <span className="muted"> + {j.items.length - 1} more</span>}
                              </div>
                              <div className="sub">
                                {j.process}
                                {j.jobNo ? <> {j.process ? '· ' : ''}<JobLink jobNo={j.jobNo} /></> : null}
                              </div>
                            </td>
                            <td className="r num nowrap">
                              {qtyText(j)}
                              {j.status === 'Received' && j.receivedQty != null && j.receivedQty !== j.qty && totalQty(j.items) && <div className="sub">{fmtNum(j.receivedQty)} back</div>}
                            </td>
                            <td>
                              <Containers j={j} />
                            </td>
                            <td>
                              <DueChip j={j} />
                            </td>
                            <td className="nowrap">
                              <span className={statusChip[j.status]}>{j.status === 'Sent' ? 'With others' : j.status === 'Received' ? 'Received back' : 'Cancelled'}</span>
                              {j.status === 'Received' && j.receivedOn && (
                                <div className="sub">
                                  {fmtDate(j.receivedOn)}
                                  {td != null ? ` · ${days(td)}` : ''}
                                </div>
                              )}
                              {j.status === 'Sent' && td != null && <div className="sub">Away {days(td)}</div>}
                            </td>
                            <td className="r nowrap">
                              <div className="icon-actions">
                                <button className="icon-btn" title="View the challan" aria-label={`View ${j.outNo}`} onClick={() => setViewing(j)}>
                                  <Eye size={16} />
                                </button>
                                <DocMenu
                                  title="Download the challan — detailed or summary"
                                  choices={[
                                    { label: 'Detailed — PDF', kind: 'pdf', build: (u) => docs.jobWorkOutSpec(j, u, 'detailed') },
                                    { label: 'Detailed — Excel', kind: 'excel', build: (u) => docs.jobWorkOutSpec(j, u, 'detailed') },
                                    { label: 'Summary — PDF', kind: 'pdf', build: (u) => docs.jobWorkOutSpec(j, u, 'summary') },
                                    { label: 'Summary — Excel', kind: 'excel', build: (u) => docs.jobWorkOutSpec(j, u, 'summary') },
                                  ]}
                                />
                                <Write res="job_work_out">
                                  {j.status === 'Sent' ? (
                                    <button className="btn btn-subtle btn-sm" onClick={() => setReceiving(j)}>
                                      <CheckCircle2 size={14} /> Received Back
                                    </button>
                                  ) : (
                                    <>
                                      {j.status === 'Received' && pend > 0 && (
                                        <button className="btn btn-subtle btn-sm" title="Record crates / boxes that came back later" onClick={() => setReceiving(j)}>
                                          <Boxes size={14} /> Crates Back
                                        </button>
                                      )}
                                      <button className="icon-btn" title="Mark as with others again" aria-label={`Reopen ${j.outNo}`} onClick={() => void setJobWorkOutStatus(j.id, 'Sent').then(jw.reload).catch(fail('Could not update the entry'))}>
                                        <Undo2 size={16} />
                                      </button>
                                    </>
                                  )}
                                  <button className="icon-btn" title="Edit" aria-label={`Edit ${j.outNo}`} onClick={() => setEditing(j)}>
                                    <Pencil size={16} />
                                  </button>
                                  <button className="icon-btn danger" title="Delete" aria-label={`Delete ${j.outNo}`} onClick={() => setDeleting(j)}>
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

      {viewing && <ChallanView j={viewing} onClose={() => setViewing(null)} />}
      {receiving && <ReceiveModal entry={receiving} onClose={() => setReceiving(null)} onDone={async () => { setReceiving(null); await jw.reload(); window.dispatchEvent(new Event(RETURNS_CHANGED)); }} />}
      <Confirm
        open={!!deleting}
        title="Delete job work out"
        message={deleting ? `Delete ${deleting.challanNo || deleting.outNo} · ${itemNames(deleting)}?` : ''}
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => {
          const d = deleting;
          if (!d) return;
          setDeleting(null);
          void deleteJobWorkOut(d.id)
            .then(async () => {
              toast({ kind: 'success', title: 'Entry deleted', message: d.challanNo || d.outNo });
              await jw.reload();
            })
            .catch(fail('Could not delete'));
        }}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}

// ============================================================== per vendor: crates / boxes and turnaround ===
/** per vendor: pieces sent, pieces received back and pieces rejected (from the OK / Rejection columns when the work is received) */
function RejectionSummary({ list }: { list: JobWorkOut[] }) {
  const rows = useMemo(() => {
    const by = new Map<string, { vendor: string; sent: number; back: number; rej: number; challans: number }>();
    for (const j of list) {
      if (j.status === 'Cancelled') continue;
      const k = j.vendor || '—';
      const r = by.get(k) ?? { vendor: k, sent: 0, back: 0, rej: 0, challans: 0 };
      r.challans += 1;
      r.sent += j.items.reduce((t, x) => t + x.qty, 0);
      if (j.status === 'Received') {
        r.back += j.items.reduce((t, x) => t + (x.receivedQty ?? 0), 0);
        r.rej += j.items.reduce((t, x) => t + (x.rejectedQty ?? 0), 0);
      }
      by.set(k, r);
    }
    return [...by.values()].sort((a, b) => b.rej - a.rej || a.vendor.localeCompare(b.vendor));
  }, [list]);
  if (!rows.length) return null;
  return (
    <div className="card">
      <div className="card-head"><h3>Vendor-wise Rejection Summary</h3><span className="sub">Qty sent, received back and rejected — per vendor (counted when the work is received)</span></div>
      <div className="table-wrap">
        <table className="tbl compact">
          <thead><tr><Conf g="party_names"><th>Vendor</th></Conf><th className="r">Challans</th><th className="r">Qty sent</th><th className="r">Received back</th><th className="r">Rejected</th><th className="r">Rejection %</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.vendor}>
                <Conf g="party_names"><td className="strong">{r.vendor}</td></Conf>
                <td className="r num">{r.challans}</td>
                <td className="r num">{fmtNum(r.sent)}</td>
                <td className="r num">{fmtNum(r.back)}</td>
                <td className="r num" style={{ color: r.rej ? 'var(--crit)' : undefined }}>{fmtNum(r.rej)}</td>
                <td className="r num">{r.back + r.rej > 0 ? `${((r.rej / (r.back + r.rej)) * 100).toFixed(1)}%` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function VendorSummary({ list }: { list: JobWorkOut[] }) {
  const vendors = vendorBalances(list);
  if (!vendors.length) return <div className="card"><Empty icon={Send} title="Nothing to sum up" text="Only cancelled entries so far." /></div>;
  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h3>Vendor Summary</h3>
          <div className="sub">Crates and boxes sent, returned and pending, and how long the work was away — per vendor.</div>
        </div>
      </div>
      <div className="table-wrap">
        <table className="tbl compact jwo-vendors">
          <thead>
            <tr>
              <th>Vendor / Challan</th>
              <th>Sent</th>
              <th>Returned</th>
              <th className="r">Duration</th>
              <th className="r">Crates (sent / back)</th>
              <th className="r">Boxes (sent / back)</th>
              <th className="r">Pending</th>
            </tr>
          </thead>
          <tbody>
            {vendors.map((v) => (
              <VendorRows key={v.vendor} v={v} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function VendorRows({ v }: { v: ReturnType<typeof vendorBalances>[number] }) {
  const pend = v.cratesPending + v.boxesPending;
  return (
    <>
      <tr className={`jwo-vendor ${pend ? 'st-warn' : ''}`}>
        <td>
          <div className="strong">{v.vendor}</div>
          <div className="sub">
            {v.entries.length} challan{v.entries.length === 1 ? '' : 's'}
            {v.open ? ` · ${v.open} with them` : ''}
          </div>
        </td>
        <td className="nowrap">{v.lastSent ? <span className="sub">last {fmtDate(v.lastSent)}</span> : '—'}</td>
        <td />
        <td className="r nowrap">{v.avgDays != null ? <span className="sub">avg {days(v.avgDays)}</span> : <span className="muted">—</span>}</td>
        <td className="r num strong">
          {v.cratesSent} / {v.cratesReturned}
        </td>
        <td className="r num strong">
          {v.boxesSent} / {v.boxesReturned}
        </td>
        <td className="r nowrap">{pend ? <span className="chip chip-wait">{pendingText({ ...v, vendor: '' }).replace(/ pending at $/, '')} pending</span> : <span className="chip chip-up">All returned</span>}</td>
      </tr>
      {v.entries.map((j) => {
        const d = turnaroundDays(j);
        const c = cratesPending(j);
        const b = boxesPending(j);
        return (
          <tr key={j.id} className="jwo-entry">
            <td>
              <span className="mono">{j.challanNo || j.outNo}</span>
              <span className="sub"> · {j.items[0]?.item}{j.items.length > 1 ? ` + ${j.items.length - 1}` : ''}</span>
            </td>
            <td className="nowrap">{fmtDate(j.outDate)}</td>
            <td className="nowrap">
              {j.status === 'Received' && j.receivedOn ? fmtDate(j.receivedOn) : <span className="muted">With them</span>}
              {j.partyReturnChallan && <div className="sub mono">{j.partyReturnChallan}</div>}
            </td>
            <td className="r nowrap">{d != null ? (j.status === 'Received' ? days(d) : <span className="muted">{days(d)} so far</span>) : '—'}</td>
            <td className="r num">
              {j.cratesSent} / {j.cratesReturned}
            </td>
            <td className="r num">
              {j.boxesSent} / {j.boxesReturned}
            </td>
            <td className="r nowrap">{c || b ? <span className="loss">{[c ? `${c} crate${c === 1 ? '' : 's'}` : '', b ? `${b} box${b === 1 ? '' : 'es'}` : ''].filter(Boolean).join(' · ')}</span> : <span className="muted">—</span>}</td>
          </tr>
        );
      })}
    </>
  );
}

// ============================================================== received back ===
/**
 * The work came back: the date, the party's return challan, what came back of each item, and the crates / boxes returned.
 * Opened again on a received entry ("Crates Back") it records crates / boxes that came back later (the totals so far).
 */
function ReceiveModal({ entry, onClose, onDone }: { entry: JobWorkOut; onClose: () => void; onDone: () => void | Promise<void> }) {
  const { toast } = useStore();
  const again = entry.status === 'Received';
  const [date, setDate] = useState(entry.receivedOn || todayISO());
  const [party, setParty] = useState(entry.partyReturnChallan);
  const [qtys, setQtys] = useState<string[]>(entry.items.map((x) => String(x.receivedQty ?? x.qty)));
  const [rejs, setRejs] = useState<string[]>(entry.items.map((x) => (x.rejectedQty != null ? String(x.rejectedQty) : '')));
  const [crates, setCrates] = useState(String(again ? entry.cratesReturned : entry.cratesSent));
  const [boxes, setBoxes] = useState(String(again ? entry.boxesReturned : entry.boxesSent));
  const [busy, setBusy] = useState(false);

  const c = Number(crates || 0);
  const b = Number(boxes || 0);
  const cBad = !Number.isInteger(c) || c < 0 || c > entry.cratesSent;
  const bBad = !Number.isInteger(b) || b < 0 || b > entry.boxesSent;
  const qBad = qtys.some((x) => x.trim() !== '' && !(Number(x) >= 0)) || rejs.some((x) => x.trim() !== '' && !(Number(x) >= 0));
  const sentTotal = totalQty(entry.items);
  const left = { vendor: entry.vendor || 'the party', cratesPending: cBad ? 0 : entry.cratesSent - c, boxesPending: bBad ? 0 : entry.boxesSent - b };
  const valid = !!date && date >= entry.outDate && !cBad && !bBad && !qBad;

  const save = async () => {
    setBusy(true);
    try {
      await receiveJobWorkOut(entry.id, {
        receivedOn: date,
        partyReturnChallan: party.trim(),
        cratesReturned: c,
        boxesReturned: b,
        items: entry.items.map((x, i) => ({ line: x.line, receivedQty: qtys[i].trim() === '' ? undefined : Number(qtys[i]), rejectedQty: rejs[i].trim() === '' ? undefined : Number(rejs[i]) })),
      });
      const pt = pendingText(left);
      toast({ kind: pt ? 'info' : 'success', title: again ? 'Return updated' : 'Marked as received back', message: pt ? `${entry.challanNo || entry.outNo} · ${pt}` : entry.challanNo || entry.outNo });
      await onDone();
    } catch (e) {
      toast({ kind: 'error', title: 'Could not update the entry', message: e instanceof Error ? e.message : String(e) });
      setBusy(false);
    }
  };

  return (
    <Modal
      dialog
      open
      onClose={onClose}
      size="lg"
      icon={again ? Boxes : CheckCircle2}
      title={`${again ? 'Crates / boxes back' : 'Received back'} — ${entry.challanNo || entry.outNo}`}
      subtitle={canSee('party_names') && entry.vendor ? `From ${entry.vendor}` : undefined}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || !valid} onClick={() => void save()}>
            Save
          </button>
        </>
      }
    >
      {sentTotal && (
        <div className="callout info" style={{ marginBottom: 12 }}>
          <Package size={16} />
          <div>Total sent out: <b>{fmtNum(sentTotal.qty)} {sentTotal.uom}</b> in {entry.items.length} item{entry.items.length === 1 ? '' : 's'}. Say how many came back OK and how many were rejected.</div>
        </div>
      )}
      <div className="form-grid three">
        <Field label="Received on" required error={date && date < entry.outDate ? `Cannot be before ${fmtDate(entry.outDate)}` : null}>
          <input className="input" type="date" min={entry.outDate} max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Party's Return Challan No." hint="Their challan for the goods sent back">
          <input className="input mono" value={party} onChange={(e) => setParty(e.target.value)} placeholder="e.g. DE/RC/045" />
        </Field>
      </div>

      {!again && (
        <>
          <div className="section-label">Items received</div>
          <div className="bag-scroll">
            <table className="bag-tbl jwo-recv">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Item</th>
                  <th className="r">Sent</th>
                  <th>OK</th>
                  <th>Rejection</th>
                </tr>
              </thead>
              <tbody>
                {entry.items.map((x, i) => (
                  <tr key={x.line}>
                    <td className="muted">{i + 1}</td>
                    <td className="strong">{x.item}</td>
                    <td className="num muted nowrap r">
                      {fmtNum(x.qty)} {x.uom}
                    </td>
                    <td>
                      <NumInput value={qtys[i]} onChange={(v) => setQtys((l) => l.map((y, k) => (k === i ? v : y)))} suffix={x.uom} step="any" />
                    </td>
                    <td>
                      <NumInput value={rejs[i]} onChange={(v) => setRejs((l) => l.map((y, k) => (k === i ? v : y)))} suffix={x.uom} step="any" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="section-label">Plastic crates & packing boxes</div>
      {entry.cratesSent + entry.boxesSent === 0 ? (
        <div className="muted text-xs">No crates or boxes were sent with this challan.</div>
      ) : (
        <>
          <div className="form-grid three">
            <Field label="Crates Returned (Qty)" hint={`${entry.cratesSent} sent — total returned so far`} error={cBad ? `0 to ${entry.cratesSent}` : null}>
              <NumInput value={crates} onChange={setCrates} suffix="crates" readOnly={entry.cratesSent === 0} />
            </Field>
            <Field label="Boxes Returned (Qty)" hint={`${entry.boxesSent} sent — total returned so far`} error={bBad ? `0 to ${entry.boxesSent}` : null}>
              <NumInput value={boxes} onChange={setBoxes} suffix="boxes" readOnly={entry.boxesSent === 0} />
            </Field>
          </div>
          {!cBad && !bBad && (
            <div className={`callout ${left.cratesPending + left.boxesPending ? 'warn' : 'ok'}`} style={{ marginTop: 12 }}>
              <Package size={16} />
              <div>{pendingText(left) || 'All crates and boxes returned.'}</div>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

// ============================================================== add / edit ===
/** suggested number from a series: <prefix>-<year>-0001, 0002 … (the database still refuses a number that is already used) */
function suggest(list: string[], prefix: string, year = new Date().getFullYear()) {
  const re = new RegExp(`^${prefix}-${year}-(\\d+)$`);
  const max = list.reduce((m, no) => Math.max(m, Number(re.exec(no)?.[1] ?? 0)), 0);
  return `${prefix}-${year}-${String(max + 1).padStart(4, '0')}`;
}

interface ItemRow {
  item: string;
  qty: string;
  uom: string;
  weight: string;
}
/** a bag or a carton (or another kind of pack) and the items inside it */
interface PackRow {
  /** 'Bag', 'Carton', or any other word ('Other' when the word is not typed yet) */
  type: string;
  weight: string;
  items: ItemRow[];
}
const blankItem = (uom = 'KG'): ItemRow => ({ item: '', qty: '', uom, weight: '' });
const blankPack = (type = 'Bag', uom = 'KG'): PackRow => ({ type, weight: '', items: [blankItem(uom)] });
/** the select shows Bag / Carton / Other; Other opens a box for the word */
const packChoice = (t: string) => (PACKS.includes(t) ? t : 'Other');
const filled = (r: ItemRow) => r.item.trim() !== '' || r.qty.trim() !== '' || r.weight.trim() !== '';
const itemErr = (r: ItemRow) => (!r.item.trim() ? 'Enter the item' : !(Number(r.qty) > 0) ? 'Enter the quantity' : r.weight.trim() !== '' && !(Number(r.weight) >= 0) ? 'Weight: a number' : null);
const toRow = (x: OutItem): ItemRow => ({ item: x.item, qty: String(x.qty), uom: x.uom, weight: x.weightKg != null ? String(x.weightKg) : '' });

/** the items of one bag / carton, or the loose ones: name, quantity, unit, weight — every column has a set width, so nothing stretches */
function ItemsTable({ rows, setRows, label }: { rows: ItemRow[]; setRows: (f: (l: ItemRow[]) => ItemRow[]) => void; label: string }) {
  const setRow = (i: number, patch: Partial<ItemRow>) => setRows((l) => l.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  return (
    <div className="bag-scroll">
      <table className="bag-tbl jwo-items">
        <thead>
          <tr>
            <th>Item name</th>
            <th>Quantity</th>
            <th>Unit</th>
            <th>Weight (KG)</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const err = filled(r) ? itemErr(r) : null;
            return (
              <tr key={i}>
                <td>
                  <input className={`input ${err === 'Enter the item' ? 'bad' : ''}`} value={r.item} onChange={(e) => setRow(i, { item: e.target.value })} placeholder="e.g. Brass Bush" aria-label={`${label} item ${i + 1} name`} />
                </td>
                <td>
                  <input className={`input num ${err === 'Enter the quantity' ? 'bad' : ''}`} type="number" inputMode="decimal" min={0} step="any" value={r.qty} onChange={(e) => setRow(i, { qty: e.target.value })} aria-label={`${label} item ${i + 1} quantity`} />
                </td>
                <td>
                  <select className="input" value={r.uom} onChange={(e) => setRow(i, { uom: e.target.value })} aria-label={`${label} item ${i + 1} unit`}>
                    {(UOMS.includes(r.uom) ? UOMS : [...UOMS, r.uom]).map((u) => (
                      <option key={u}>{u}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <input className={`input num ${err === 'Weight: a number' ? 'bad' : ''}`} type="number" inputMode="decimal" min={0} step="any" value={r.weight} onChange={(e) => setRow(i, { weight: e.target.value })} placeholder="optional" aria-label={`${label} item ${i + 1} weight in KG`} />
                </td>
                <td>
                  <button type="button" className="icon-btn" title="Remove this item" onClick={() => setRows((l) => l.filter((_, k) => k !== i))}>
                    <X size={15} />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button type="button" className="btn btn-sm btn-soft" style={{ marginTop: 6 }} onClick={() => setRows((l) => [...l, blankItem(l[l.length - 1]?.uom)])}>
        <Plus size={14} /> {label === 'Loose' ? 'Add item' : `Add item to ${label}`}
      </button>
    </div>
  );
}

function OutForm({ entry, items, onClose, onSaved }: { entry: JobWorkOut | null; items: JobWorkOut[]; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const { masters, toast } = useStore();
  const [f, setF] = useState({
    outNo: entry?.outNo ?? suggest(items.map((x) => x.outNo), 'JWO'),
    // a new challan gets the next number of its own series; an older entry keeps what it had
    challanNo: entry ? entry.challanNo : suggest(items.map((x) => x.challanNo), 'JWO-DC', Number(todayISO().slice(0, 4))),
    outDate: entry?.outDate ?? todayISO(),
    vendor: canSee('party_names') ? entry?.vendor ?? '' : entry ? '—' : '',
    contact: entry?.contact ?? '',
    phone: entry?.phone ?? '',
    process: entry?.process ?? '',
    dueDate: entry?.dueDate ?? '',
    remindDays: String(entry?.remindDays ?? 2),
    charges: entry?.charges != null ? String(entry.charges) : '',
    remarks: entry?.remarks ?? '',
    cratesSent: entry ? String(entry.cratesSent || '') : '',
    boxesSent: entry ? String(entry.boxesSent || '') : '',
  });
  // the items: the loose ones, and the bags / cartons each holding items of its own
  const [loose, setLoose] = useState<ItemRow[]>(entry ? entry.items.filter((x) => !x.packNo).map(toRow) : [blankItem()]);
  const [packs, setPacks] = useState<PackRow[]>(entry ? entry.packs.map((k) => ({ type: k.packType || 'Bag', weight: k.weightKg != null ? String(k.weightKg) : '', items: entry.items.filter((x) => x.packNo === k.packNo).map(toRow) })) : [blankPack('Bag')]); // a new challan starts with Bag 1 (one blank item in it) and the loose items
  const [busy, setBusy] = useState(false);
  const [format, setFormat] = useState<'detailed' | 'summary'>('detailed');
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const setPack = (n: number, patch: Partial<PackRow>) => setPacks((l) => l.map((k, i) => (i === n ? { ...k, ...patch } : k)));
  const setPackItems = (n: number) => (fn: (l: ItemRow[]) => ItemRow[]) => setPacks((l) => l.map((k, i) => (i === n ? { ...k, items: fn(k.items) } : k)));

  // a blank loose row is ignored; a row that is started must be complete
  const looseUsed = loose.filter(filled);
  const packItems = packs.flatMap((k) => k.items);
  const allItems = [...looseUsed, ...packItems];
  const itemsOk = allItems.length > 0 && allItems.every((r) => !itemErr(r)) && packs.every((k) => k.items.length > 0 && (k.weight.trim() === '' || Number(k.weight) >= 0));
  // "Bag 1", "Bag 2", "Carton 1" … numbered within each kind
  const labels = packs.map((k, i) => `${k.type === 'Other' ? 'Pack' : k.type} ${packs.slice(0, i + 1).filter((x) => x.type === k.type).length}`);
  const weightTotal = Math.round(allItems.reduce((t, r) => t + (Number(r.weight) || 0), 0) * 1000) / 1000;
  // the same item can sit in several bags / cartons / boxes: one subtotal per item (and unit) — Total Qty and Total Weight
  const perItem = useMemo(() => {
    const m = new Map<string, { item: string; uom: string; qty: number; kg: number }>();
    for (const r of allItems) {
      if (!r.item.trim()) continue;
      const k = `${r.item.trim().toLowerCase()}|${r.uom}`;
      const g = m.get(k) ?? { item: r.item.trim(), uom: r.uom, qty: 0, kg: 0 };
      g.qty += Number(r.qty) || 0;
      g.kg += Number(r.weight) || 0;
      m.set(k, g);
    }
    return [...m.values()].map((g) => ({ ...g, qty: Math.round(g.qty * 1000) / 1000, kg: Math.round(g.kg * 1000) / 1000 }));
  }, [allItems]);
  const count = (v: string) => (v.trim() === '' ? 0 : Number(v));
  const cs = count(f.cratesSent);
  const bs = count(f.boxesSent);
  const cErr = !Number.isInteger(cs) || cs < 0 ? 'Whole number' : entry && cs < entry.cratesReturned ? `${entry.cratesReturned} already returned` : null;
  const bErr = !Number.isInteger(bs) || bs < 0 ? 'Whole number' : entry && bs < entry.boxesReturned ? `${entry.boxesReturned} already returned` : null;
  const total = totalQty(allItems.filter((r) => Number(r.qty) > 0).map((r) => ({ qty: Number(r.qty), uom: r.uom })));
  const valid = f.vendor.trim() !== '' && itemsOk && !cErr && !bErr && (!f.dueDate || f.dueDate >= f.outDate);

  const save = async () => {
    setBusy(true);
    try {
      const input: OutInput = {
        outNo: f.outNo,
        challanNo: f.challanNo.trim(),
        outDate: f.outDate,
        vendor: f.vendor,
        contact: f.contact,
        phone: f.phone,
        process: f.process,
        dueDate: f.dueDate,
        remindDays: Math.max(0, Math.floor(Number(f.remindDays)) || 0),
        charges: f.charges.trim() === '' ? undefined : Number(f.charges),
        remarks: f.remarks,
        cratesSent: cs,
        boxesSent: bs,
        // loose items first, then each bag's items with the bag's number (the order is the same every time it is saved)
        items: [
          ...looseUsed.map((r) => ({ item: r.item.trim(), qty: Number(r.qty), uom: r.uom, weightKg: r.weight.trim() === '' ? undefined : Number(r.weight) })),
          ...packs.flatMap((k, n) => k.items.map((r) => ({ item: r.item.trim(), qty: Number(r.qty), uom: r.uom, packNo: n + 1, weightKg: r.weight.trim() === '' ? undefined : Number(r.weight) }))),
        ],
        packs: packs.map((k, n) => ({ packNo: n + 1, packType: k.type.trim() || 'Bag', weightKg: k.weight.trim() === '' ? undefined : Number(k.weight) })),
      };
      await saveJobWorkOut(entry?.id ?? null, input, currentUserName());
      toast({ kind: 'success', title: entry ? 'Challan updated' : 'Challan saved', message: `${f.challanNo || f.outNo} · ${allItems.length} item${allItems.length === 1 ? '' : 's'}${packs.length ? ` in ${packs.length} pack${packs.length === 1 ? '' : 's'}` : ''}${cs || bs ? ` · ${cs} crates, ${bs} boxes` : ''}` });
      await onSaved();
    } catch (e) {
      toast({ kind: 'error', title: 'Could not save the challan', message: e instanceof Error ? e.message : String(e) });
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        eyebrow="Accounting · Job Work Out"
        title={entry ? `Edit ${entry.challanNo || entry.outNo}` : 'Add Job Work Out'}
        actions={
          <>
            <button className="btn btn-subtle" onClick={onClose} disabled={busy}>
              <ArrowLeft size={15} /> Back
            </button>
            {entry && (
              <>
                {/* the challan as saved: Detailed = every item inside every bag, Summary = totals only */}
                <select value={format} onChange={(e) => setFormat(e.target.value as 'detailed' | 'summary')} title="Detailed: every bag and the items inside it. Summary: only the total quantity and weight." aria-label="Challan format" style={{ width: 'auto' }}>
                  <option value="detailed">Detailed challan</option>
                  <option value="summary">Summary challan</option>
                </select>
                <DocButtons only="pdf" build={(u) => docs.jobWorkOutSpec(entry, u, format)} />
                <DocButtons only="excel" build={(u) => docs.jobWorkOutSpec(entry, u, format)} />
              </>
            )}
            <button className="btn btn-primary" disabled={!valid || busy} onClick={() => void save()}>
              Save
            </button>
          </>
        }
      />
      <div className="card" style={{ padding: 20 }}>
        <div className="section-label" style={{ marginTop: 0 }}>Delivery Challan</div>
        <div className="form-grid three">
          <Field label="Delivery Challan No." hint={entry ? 'You can change it — a number used on another challan is not accepted.' : 'Numbered automatically (JWO-DC-…) — you can type your own. Leave blank to number it on save.'}>
            <input className="input mono" value={f.challanNo} onChange={(e) => set('challanNo', e.target.value)} placeholder="JWO-DC-…" />
          </Field>
          <Field label="Date given" required>
            <input className="input" type="date" value={f.outDate} onChange={(e) => set('outDate', e.target.value)} />
          </Field>
          <Field label="Work to be done" hint="For the whole challan">
            <input className="input" list="jwo-process" value={f.process} onChange={(e) => set('process', e.target.value)} placeholder="e.g. CNC Machining" />
            <datalist id="jwo-process">
              {PROCESSES.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </Field>
          <Field label="Given to" required hint="The party doing the work">
            <input className="input" list="jwo-vendors" value={f.vendor} onChange={(e) => set('vendor', e.target.value)} disabled={!canSee('party_names') && !!entry} />
            <datalist id="jwo-vendors">
              {masters.suppliers.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </Field>
          <Field label="Contact person">
            <input className="input" value={f.contact} onChange={(e) => set('contact', e.target.value)} />
          </Field>
          <Field label="Due date" hint="Leave empty if there is none" error={f.dueDate && f.dueDate < f.outDate ? 'Cannot be before the date given' : null}>
            <input className="input" type="date" value={f.dueDate} min={f.outDate} onChange={(e) => set('dueDate', e.target.value)} />
          </Field>
          <Field label="Remind me" hint="Days before the due date (and again once it is late)">
            <NumInput value={f.remindDays} onChange={(v) => set('remindDays', v)} suffix="days before" readOnly={!f.dueDate} />
          </Field>
          <Field label="Entry No." hint="Our internal number — numbered automatically">
            <input className="input mono" value={f.outNo} onChange={(e) => set('outNo', e.target.value)} />
          </Field>
        </div>

        <div className="section-label">Packing &amp; items</div>
        <p className="muted text-sm" style={{ margin: '0 0 8px' }}>Choose what you are adding. A bag, carton or box holds items inside it; items that are not in one go under “Loose items”.</p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-start', marginBottom: 14 }}>
          <button type="button" className="btn btn-primary" onClick={() => setPacks((l) => [...l, blankPack('Bag', loose[0]?.uom)])}>
            <Plus size={15} /> Add Bag
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setPacks((l) => [...l, blankPack('Carton', loose[0]?.uom)])}>
            <Plus size={15} /> Add Carton
          </button>
          <button type="button" className="btn btn-primary" onClick={() => setPacks((l) => [...l, blankPack('Box', loose[0]?.uom)])}>
            <Plus size={15} /> Add Box
          </button>
        </div>

        {packs.map((k, n) => (
          <div className="jwo-pack" key={n}>
            <div className="jwo-pack-head">
              <b className="jwo-pack-name">{labels[n]}</b>
              <select className="input" value={packChoice(k.type)} onChange={(e) => setPack(n, { type: e.target.value === 'Other' ? (packChoice(k.type) === 'Other' ? k.type : 'Other') : e.target.value })} aria-label={`${labels[n]} kind`}>
                {PACKS.map((x) => (
                  <option key={x}>{x}</option>
                ))}
                <option>Other</option>
              </select>
              {packChoice(k.type) === 'Other' && <input className="input" value={k.type === 'Other' ? '' : k.type} onChange={(e) => setPack(n, { type: e.target.value.trim() === '' ? 'Other' : e.target.value })} placeholder="What? e.g. Drum" aria-label={`${labels[n]} other kind`} />}
              <label className="jwo-pack-w">
                <span className="muted text-sm">Weight (KG)</span>
                <input className={`input num ${k.weight.trim() !== '' && !(Number(k.weight) >= 0) ? 'bad' : ''}`} type="number" inputMode="decimal" min={0} step="any" value={k.weight} onChange={(e) => setPack(n, { weight: e.target.value })} placeholder="optional" />
              </label>
              <span style={{ flex: 1 }} />
              <button type="button" className="icon-btn danger" title={`Remove ${labels[n]} and its items`} aria-label={`Remove ${labels[n]}`} onClick={() => setPacks((l) => l.filter((_, i) => i !== n))}>
                <Trash2 size={16} />
              </button>
            </div>
            {k.items.length === 0 && <div className="callout warn" style={{ margin: '0 0 8px' }}>This {k.type.toLowerCase()} has no items. Add one, or remove it.</div>}
            <ItemsTable rows={k.items} setRows={setPackItems(n)} label={labels[n]} />
          </div>
        ))}

        <div className={packs.length ? 'jwo-pack jwo-loose' : ''}>
          {packs.length > 0 && <div className="jwo-pack-head"><b className="jwo-pack-name">Loose items</b><span className="muted text-sm">not in a bag, carton or box</span></div>}
          <ItemsTable rows={loose} setRows={setLoose} label="Loose" />
        </div>

        <div className="jwo-total">
          <b>Total</b>
          <span>{allItems.length} item{allItems.length === 1 ? '' : 's'}</span>
          <span>{total ? `${fmtNum(total.qty)} ${total.uom}` : ''}</span>
          {packs.length > 0 && <span>{packs.length} pack{packs.length === 1 ? '' : 's'}</span>}
          {weightTotal > 0 && <span>{fmtNum(weightTotal)} KG (items)</span>}
        </div>
        {perItem.length > 0 && (
          <table className="tbl compact jwo-peritem" style={{ marginTop: 8 }}>
            <thead><tr><th>Item</th><th className="r">Total Qty</th><th>Unit</th><th className="r">Total Weight (KG)</th></tr></thead>
            <tbody>
              {perItem.map((x) => (
                <tr key={`${x.item}|${x.uom}`}>
                  <td className="strong">{x.item}</td>
                  <td className="r num">{fmtNum(x.qty)}</td>
                  <td>{x.uom}</td>
                  <td className="r num">{x.kg > 0 ? fmtNum(x.kg) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <div className="section-label">Plastic crates & packing boxes</div>
        <div className="form-grid three">
          <Field label="Plastic Crates Sent (Qty)" error={cErr} hint={entry?.cratesReturned ? `${entry.cratesReturned} returned so far` : 'Leave blank for none'}>
            <NumInput value={f.cratesSent} onChange={(v) => set('cratesSent', v)} suffix="crates" />
          </Field>
          <Field label="Packing Boxes Sent (Qty)" error={bErr} hint={entry?.boxesReturned ? `${entry.boxesReturned} returned so far` : 'Leave blank for none'}>
            <NumInput value={f.boxesSent} onChange={(v) => set('boxesSent', v)} suffix="boxes" />
          </Field>
          {canSee('purchase_rates') && (
            <Field label="Charges (optional)" hint="Agreed charge for the work">
              <NumInput value={f.charges} onChange={(v) => set('charges', v)} suffix="₹" step="any" />
            </Field>
          )}
          <Field label="Remarks" full>
            <textarea value={f.remarks} onChange={(e) => set('remarks', e.target.value)} />
          </Field>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------------------------- view
/** Read-only view of one challan: its details, the bags / cartons and the items inside them — with the PDF and Excel (detailed or summary) to download. */
function ChallanView({ j, onClose }: { j: JobWorkOut; onClose: () => void }) {
  const [format, setFormat] = useState<'detailed' | 'summary'>('detailed');
  const no = j.challanNo || j.outNo;
  const loose = j.items.filter((x) => !x.packNo);
  const kindNo = (k: JobWorkOut['packs'][number]) => j.packs.filter((y) => y.packType === k.packType && y.packNo <= k.packNo).length;
  const itemsTable = (list: JobWorkOut['items']) => (
    <table className="tbl compact">
      <thead>
        <tr><th>Item</th><th className="r">Qty</th><th>Unit</th><th className="r">Weight (KG)</th>{j.status === 'Received' && <th className="r">Came back</th>}</tr>
      </thead>
      <tbody>
        {list.map((x) => (
          <tr key={x.line}>
            <td className="strong">{x.item}</td>
            <td className="r">{fmtNum(x.qty)}</td>
            <td>{x.uom}</td>
            <td className="r">{x.weightKg != null ? fmtNum(x.weightKg) : <span className="muted">—</span>}</td>
            {j.status === 'Received' && <td className="r">{fmtNum(x.receivedQty ?? x.qty)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <Modal
      open
      size="lg"
      icon={Send}
      title={`Delivery Challan ${no}`}
      subtitle={`${fmtDate(j.outDate)}${j.outNo !== no ? ` · Entry ${j.outNo}` : ''} · ${j.status === 'Sent' ? 'With the party' : j.status === 'Received' ? 'Received back' : 'Cancelled'}`}
      onClose={onClose}
      footer={
        <>
          <select value={format} onChange={(e) => setFormat(e.target.value as 'detailed' | 'summary')} title="Detailed: every bag and the items inside it. Summary: only the total quantity and weight." aria-label="Challan format" style={{ width: 'auto' }}>
            <option value="detailed">Detailed challan</option>
            <option value="summary">Summary challan</option>
          </select>
          <DocButtons only="pdf" build={(u) => docs.jobWorkOutSpec(j, u, format)} />
          <DocButtons only="excel" build={(u) => docs.jobWorkOutSpec(j, u, format)} />
          <button className="btn" onClick={onClose}>Close</button>
        </>
      }
    >
      <div className="kv-grid">
        {canSee('party_names') && <div><div className="k muted text-sm">Given to</div><div className="strong">{j.vendor || '—'}</div></div>}
        <div><div className="k muted text-sm">Contact</div><div>{j.contact || '—'}</div></div>
        <div><div className="k muted text-sm">Work to be done</div><div>{j.process || '—'}</div></div>
        <div><div className="k muted text-sm">Due date</div><div>{j.dueDate ? fmtDate(j.dueDate) : '—'}</div></div>
        {j.status === 'Received' && <div><div className="k muted text-sm">Received on</div><div>{j.receivedOn ? fmtDate(j.receivedOn) : '—'}{j.partyReturnChallan ? ` · party challan ${j.partyReturnChallan}` : ''}</div></div>}
        {(j.cratesSent > 0 || j.boxesSent > 0) && <div><div className="k muted text-sm">Crates / boxes</div><div>{j.cratesSent} crates · {j.boxesSent} boxes{j.status !== 'Sent' ? ` (back: ${j.cratesReturned} / ${j.boxesReturned})` : ''}</div></div>}
      </div>

      {j.packs.map((k) => (
        <div key={k.packNo} style={{ marginTop: 14 }}>
          <div className="section-label" style={{ marginTop: 0 }}>
            {k.packType === 'Other' ? 'Pack' : k.packType} {kindNo(k)}
            {k.weightKg != null && <span className="muted"> · {fmtNum(k.weightKg)} KG</span>}
          </div>
          {itemsTable(j.items.filter((x) => x.packNo === k.packNo))}
        </div>
      ))}
      {loose.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <div className="section-label" style={{ marginTop: 0 }}>{j.packs.length ? 'Loose items' : 'Items'}</div>
          {itemsTable(loose)}
        </div>
      )}
      {j.remarks && <p className="muted" style={{ marginTop: 14 }}>Remarks: {j.remarks}</p>}
    </Modal>
  );
}


// ============================================================== crates tracking ===
const RETURN_CHIP: Record<string, string> = { Pending: 'chip chip-wait', Approved: 'chip chip-up', Rejected: 'chip chip-hot', 'Partly rejected': 'chip chip-high' };
const kindName = (k: 'crates' | 'boxes', n = 2) => (k === 'crates' ? (n === 1 ? 'crate' : 'crates') : n === 1 ? 'box' : 'boxes');

/**
 * Job Work Out → Crates tracking: the plastic crates and packing boxes sent to the parties and what came back. Every return is checked: how many are
 * approved (good) and how many rejected (damaged, dirty, wrong) with the reason. "By party" shows each party's balance.
 */
function CratesTracking({ challans, returns }: { challans: JobWorkOut[]; returns: ReturnType<typeof useReturns> }) {
  const { toast } = useStore();
  const [view, setView] = useState<'returns' | 'party'>('returns');
  const [statusF, setStatusF] = useState('all');
  const [kindF, setKindF] = useState('all');
  const [vendorF, setVendorF] = useState('all');
  const [q, setQ] = useState('');
  const [checking, setChecking] = useState<ContainerReturn | null>(null);
  const items = returns.items;
  const names = canSee('party_names');

  const balances = useMemo(() => containerBalances(challans, items), [challans, items]);
  const waiting = items.filter((r) => r.status === 'Pending');
  const sum = (f: (r: ContainerReturn) => number, only?: 'crates' | 'boxes') => items.filter((r) => !only || r.kind === only).reduce((t, r) => t + f(r), 0);
  const withParty = balances.reduce((t, b) => t + b.crates.withParty + b.boxes.withParty, 0);
  const rejected = sum((r) => r.rejectedQty);
  const vendors = [...new Set(items.map((r) => r.vendor).filter(Boolean))].sort();

  const rows = items
    .filter((r) => statusF === 'all' || r.status === statusF)
    .filter((r) => kindF === 'all' || r.kind === kindF)
    .filter((r) => vendorF === 'all' || r.vendor === vendorF)
    .filter((r) => matches(q, r.challanNo, r.outNo, r.reason, r.decidedBy, searchable(r.vendor)));
  const pg = usePaged(rows, `${statusF}|${kindF}|${vendorF}|${q}`);

  const undo = async (r: ContainerReturn) => {
    try {
      await reopenReturn(r.id);
      await returns.reload();
      toast({ kind: 'success', title: 'Check undone', message: `${r.qty} ${kindName(r.kind, r.qty)} are waiting to be checked again.` });
    } catch (e) {
      toast({ kind: 'error', title: 'Could not undo', message: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <>
      {returns.error && <div className="callout warn" style={{ marginBottom: 16 }}>{returns.error}</div>}
      <div className="fstats">
        <div className={`fstat ${waiting.length ? 'fstat-hold' : ''}`}>
          <span>Waiting to be checked</span>
          <b>{waiting.reduce((t, r) => t + r.qty, 0)}</b>
        </div>
        <div className="fstat fstat-free">
          <span>Approved</span>
          <b>{sum((r) => r.approvedQty)}</b>
        </div>
        <div className="fstat">
          <span>Rejected</span>
          <b style={{ color: rejected ? 'var(--crit)' : undefined }}>{rejected}</b>
        </div>
        <div className="fstat fstat-run">
          <span>Still with the parties</span>
          <b>{withParty}</b>
        </div>
      </div>

      <div className="card">
        <div className="card-head ct-head">
          <Tabs value={view} onChange={setView} items={[{ value: 'returns', label: 'Returns', count: items.length }, { value: 'party', label: 'By party', count: balances.length }]} />
          {view === 'returns' && (
            <div className="toolbar ct-toolbar" style={{ padding: 0, marginLeft: 'auto' }}>
              <Search value={q} onChange={setQ} placeholder={names ? 'Search challan, party, reason…' : 'Search challan, reason…'} />
              <FilterMenu
                groups={[
                  { label: 'Status', value: statusF, onChange: setStatusF, options: [{ value: 'all', label: 'All', count: items.length }, ...(['Pending', 'Approved', 'Partly rejected', 'Rejected'] as const).map((v) => ({ value: v, label: v === 'Pending' ? 'Waiting to be checked' : v, count: items.filter((r) => r.status === v).length }))] },
                  { label: 'Kind', value: kindF, onChange: setKindF, options: [{ value: 'all', label: 'Crates and boxes' }, { value: 'crates', label: 'Crates' }, { value: 'boxes', label: 'Boxes' }] },
                  ...(names && vendors.length ? [{ label: 'Party', value: vendorF, onChange: setVendorF, options: [{ value: 'all', label: 'All parties' }, ...vendors.map((v) => ({ value: v, label: v }))] }] : []),
                ]}
              />
              {rows.length > 0 && (
                <ListButtons
                  doc={() => ({
                    filename: 'Crates-Returns',
                    title: 'Crates and Boxes — Returns',
                    form: FORM_FORMATS.jobWorkOut,
                    rows: rows.map((r) => ({ date: r.returnedOn, dc: r.challanNo || r.outNo, party: names ? r.vendor : '', kind: kindName(r.kind, 2), qty: r.qty, status: r.status === 'Pending' ? 'Waiting to be checked' : r.status, approved: r.status === 'Pending' ? '' : r.approvedQty, rejected: r.status === 'Pending' ? '' : r.rejectedQty, reason: r.reason, by: r.decidedBy })),
                    cols: [{ label: 'Returned', key: 'date', kind: 'date' }, { label: 'Challan', key: 'dc' }, { label: 'Party', key: 'party', width: 24 }, { label: 'Kind', key: 'kind' }, { label: 'Qty', key: 'qty', kind: 'num' }, { label: 'Status', key: 'status', width: 20 }, { label: 'Approved', key: 'approved', kind: 'num' }, { label: 'Rejected', key: 'rejected', kind: 'num' }, { label: 'Reason', key: 'reason', width: 30 }, { label: 'Checked by', key: 'by' }],
                    totals: ['qty', 'approved', 'rejected'],
                  })}
                />
              )}
            </div>
          )}
        </div>

        {view === 'returns' &&
          (!returns.loaded ? (
            <div className="card-center-msg">Loading…</div>
          ) : items.length === 0 ? (
            <Empty icon={Boxes} title="No crates or boxes have come back yet" text="When crates or boxes are returned in the “Received back” box of a challan, each return appears here to be checked." />
          ) : rows.length === 0 ? (
            <Empty icon={Boxes} title="No matches" text="Try a different search or filter." />
          ) : (
            <div className="table-wrap">
              <table className="tbl compact jwo-returns">
                <thead>
                  <tr>
                    <th>Returned</th>
                    <th>Challan</th>
                    <Conf g="party_names">
                      <th>Party</th>
                    </Conf>
                    <th>Kind</th>
                    <th className="r">Qty</th>
                    <th>Status</th>
                    <th className="r">Approved</th>
                    <th className="r">Rejected</th>
                    <th>Reason / checked by</th>
                    <th className="act">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {pg.rows.map((r) => (
                    <tr key={r.id}>
                      <td className="nowrap">{fmtDate(r.returnedOn)}</td>
                      <td className="mono nowrap">{r.challanNo || r.outNo}</td>
                      <Conf g="party_names">
                        <td className="strong">{r.vendor || '—'}</td>
                      </Conf>
                      <td>{kindName(r.kind)}</td>
                      <td className="r num">{r.qty}</td>
                      <td className="nowrap"><span className={RETURN_CHIP[r.status]}>{r.status === 'Pending' ? 'Waiting to be checked' : r.status}</span></td>
                      <td className="r num">{r.status === 'Pending' ? <span className="muted">—</span> : r.approvedQty}</td>
                      <td className="r num">{r.status === 'Pending' ? <span className="muted">—</span> : r.rejectedQty ? <b style={{ color: 'var(--crit)' }}>{r.rejectedQty}</b> : 0}</td>
                      <td>
                        {r.reason && <div>{r.reason}</div>}
                        {r.decidedBy && <div className="sub">{r.decidedBy}{r.decidedAt ? ` · ${fmtDate(r.decidedAt)}` : ''}</div>}
                      </td>
                      <td className="r nowrap">
                        <Write res="job_work_out">
                          {r.status === 'Pending' ? (
                            <button className="btn btn-primary btn-sm" onClick={() => setChecking(r)}>
                              <CheckCircle2 size={14} /> Check
                            </button>
                          ) : (
                            <button className="icon-btn" title="Undo this check" aria-label="Undo this check" onClick={() => void undo(r)}>
                              <Undo2 size={16} />
                            </button>
                          )}
                        </Write>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {pg.pager}
            </div>
          ))}

        {view === 'party' &&
          (balances.length === 0 ? (
            <Empty icon={Boxes} title="No crates or boxes sent" text="Crates and boxes sent with a challan are tracked here, party by party." />
          ) : (
            <div className="table-wrap">
              <table className="tbl compact">
                <thead>
                  <tr>
                    <Conf g="party_names">
                      <th>Party</th>
                    </Conf>
                    <th>Kind</th>
                    <th className="r">Sent</th>
                    <th className="r">Back</th>
                    <th className="r">Approved</th>
                    <th className="r">Rejected</th>
                    <th className="r">Waiting to be checked</th>
                    <th className="r">Still with them</th>
                  </tr>
                </thead>
                <tbody>
                  {balances.flatMap((b) =>
                    (['crates', 'boxes'] as const)
                      .filter((k) => b[k].sent > 0)
                      .map((k, n) => (
                        <tr key={`${b.vendor}|${k}`} className={b[k].withParty + b[k].waiting + b[k].rejected > 0 ? 'st-warn' : ''}>
                          <Conf g="party_names">
                            <td className="strong">{n === 0 ? b.vendor : ''}</td>
                          </Conf>
                          <td>{kindName(k)}</td>
                          <td className="r num">{b[k].sent}</td>
                          <td className="r num">{b[k].back}</td>
                          <td className="r num">{b[k].approved}</td>
                          <td className="r num">{b[k].rejected ? <b style={{ color: 'var(--crit)' }}>{b[k].rejected}</b> : 0}</td>
                          <td className="r num">{b[k].waiting || 0}</td>
                          <td className="r num">{b[k].withParty ? <b>{b[k].withParty}</b> : 0}</td>
                        </tr>
                      )),
                  )}
                </tbody>
              </table>
            </div>
          ))}
      </div>

      {checking && <CheckReturnModal r={checking} onClose={() => setChecking(null)} onDone={async () => { setChecking(null); await returns.reload(); }} />}
    </>
  );
}

/** check one return: how many are good, the rest are rejected with a reason */
function CheckReturnModal({ r, onClose, onDone }: { r: ContainerReturn; onClose: () => void; onDone: () => void | Promise<void> }) {
  const { toast } = useStore();
  const [approved, setApproved] = useState(String(r.qty));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const a = Number(approved);
  const bad = approved.trim() === '' || !Number.isInteger(a) || a < 0 || a > r.qty;
  const rej = bad ? 0 : r.qty - a;
  const valid = !bad && (rej === 0 || reason.trim() !== '');

  const save = async () => {
    setBusy(true);
    try {
      await decideReturn(r.id, a, reason.trim(), currentUserName());
      toast({ kind: rej ? 'info' : 'success', title: rej === r.qty ? 'Returned crates rejected' : rej ? 'Checked — some rejected' : 'Checked — all approved', message: `${r.challanNo || r.outNo} · ${a} approved${rej ? `, ${rej} rejected` : ''}` });
      await onDone();
    } catch (e) {
      toast({ kind: 'error', title: 'Could not save the check', message: e instanceof Error ? e.message : String(e) });
      setBusy(false);
    }
  };

  return (
    <Modal
      dialog
      open
      onClose={onClose}
      icon={CheckCircle2}
      title={`Check returned ${kindName(r.kind)}`}
      subtitle={`${r.challanNo || r.outNo} · ${r.qty} ${kindName(r.kind, r.qty)} came back on ${fmtDate(r.returnedOn)}${canSee('party_names') && r.vendor ? ` from ${r.vendor}` : ''}`}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!valid || busy} onClick={() => void save()}>Save check</button>
        </>
      }
    >
      <div className="form-grid">
        <Field label={`Approved (good) ${kindName(r.kind)}`} required hint={`Out of ${r.qty}`} error={bad ? `0 to ${r.qty}` : null}>
          <NumInput value={approved} onChange={setApproved} suffix={kindName(r.kind)} autoFocus />
        </Field>
        <Field label="Rejected" hint="The rest — worked out for you">
          <input className="input" readOnly value={bad ? '—' : String(rej)} />
        </Field>
        {rej > 0 && (
          <Field label="Why rejected" required full hint="For example damaged, dirty, wrong size">
            <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. 3 crates cracked" />
          </Field>
        )}
      </div>
      <div className="row-actions" style={{ marginTop: 10, display: 'flex', gap: 8 }}>
        <button type="button" className="btn btn-sm btn-soft" onClick={() => setApproved(String(r.qty))}>Approve all {r.qty}</button>
        <button type="button" className="btn btn-sm btn-soft" onClick={() => setApproved('0')}>Reject all {r.qty}</button>
      </div>
    </Modal>
  );
}
