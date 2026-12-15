import { useMemo, useState } from 'react';
import { Flame, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { Write, canSee, searchable } from '../auth/access';
import { Confirm, Empty, JobLink, PageHeader, Search } from '../components/ui';
import { fmtDate, fmtNum, matches } from '../components/format';
import { jobPriority, priorityChip, priorityName } from '../planning/priority';
import { AssignModal, leftToLoad } from '../furnaces/AssignModal';
import { deleteBatch, fmtDateTimeShort, useFurnaces, type FurnaceLoad } from '../furnaces/service';
import { useProductFlows } from '../products/flow';
import { PROCESS_STAGES, STAGE_LABEL, getJob, getProduct } from '../store/engine';
import { useStore } from '../store/StoreContext';
import type { Job, ProcessStage, StageRecord } from '../store/types';
import { ListButtons } from '../export/docOutput';
import { FORM_FORMATS } from '../export/xlsxSheet';
import { usePaged } from '../components/Pager';

type Stock = { tone: 'good' | 'warn' | 'bad'; label: string; sub?: string };
/** `r` is the Heat Treatment order (pieces are waiting there); without it the batch is still at an earlier process. */
type Row = { jobNo: string; job: Job; r?: StageRecord; qty: number; stock: Stock };

const HT: ProcessStage = 'heatTreatment';

/** did Forging tick "Skip Heat Treatment" for this batch? or does the product / job-work batch not include it? */
const skipsHT = (s: ReturnType<typeof useStore>['state'], jobNo: string, productDoesHT: boolean) =>
  !productDoesHT || !!s.forging.find((r) => r.jobNo === jobNo)?.params.skipHeatTreatment || s.jobWork.some((w) => w.jobNo === jobNo && !w.processes.heatTreatment);

/**
 * Workflow → Heat Treatment → Planning: the pending queue. Pieces that finish Trimming wait here (no approval). Each job is loaded into furnaces in
 * one or more BATCHES — furnace, pieces (nags), weight, start and end date and time typed by hand — until all its pieces are in. Then Heat Treatment is
 * completed on the job (the Complete button), and the pieces go on to the next stage.
 *  · Ready        — the pieces are already at Heat Treatment (the earlier process is finished)
 *  · Not in stock — the job is still at an earlier process; it can be planned once its pieces arrive
 */
export function PlanningPage() {
  const { state, openAction, run } = useStore();
  const fu = useFurnaces();
  const pf = useProductFlows();
  const [loading, setLoading] = useState<{ jobNo: string; load?: FurnaceLoad } | null>(null);
  const [deleting, setDeleting] = useState<FurnaceLoad | null>(null);
  const [q, setQ] = useState('');

  const rows: Row[] = useMemo(() => {
    const here: Row[] = state.heatTreatment
      .filter((r) => r.status !== 'Completed' && !r.params.auto && !r.params.skipped)
      .map((r) => ({ jobNo: r.jobNo, job: getJob(state, r.jobNo), r, qty: r.input, stock: { tone: 'good', label: r.status === 'In Progress' ? 'In progress' : 'Ready' } as Stock }));
    // jobs still at an earlier process: no pieces in stock for heat treatment yet
    const coming: Row[] = state.jobs
      .filter((j) => PROCESS_STAGES.indexOf(j.currentStage as ProcessStage) > -1 && PROCESS_STAGES.indexOf(j.currentStage as ProcessStage) < PROCESS_STAGES.indexOf(HT))
      .filter((j) => !skipsHT(state, j.jobNo, pf.of(j.productId).heatTreatment))
      .map((j) => ({ jobNo: j.jobNo, job: j, qty: j.plannedQty, stock: { tone: 'bad', label: 'Not in stock', sub: `at ${STAGE_LABEL[j.currentStage as ProcessStage]}` } as Stock }));
    // jobs that have arrived first; then by priority (1 Urgent first), then by due date
    return [...here, ...coming].sort((a, b) => {
      if (!!a.r !== !!b.r) return a.r ? -1 : 1;
      return jobPriority(a.job) - jobPriority(b.job) || (a.job.dueDate || '9').localeCompare(b.job.dueDate || '9');
    });
  }, [state, pf]);

  const shown = rows.filter((x) => matches(q, x.jobNo, getProduct(state, x.job.productId).name, searchable(x.job.customer)));
  const pg = usePaged(shown, shown.length);
  const waiting = rows.filter((x) => x.r).length;
  const toneChip = { good: 'chip chip-up', warn: 'chip chip-wait', bad: 'chip chip-hot' } as const;

  return (
    <>
      <PageHeader
        eyebrow="Workflow · Heat Treatment"
        title="Planning"
        subtitle="The pending queue. Load each job into the furnaces in one or more batches, then complete it."
        actions={
          shown.length > 0 ? (
            <ListButtons
              doc={() => ({
                filename: 'Heat-Treatment-Planning',
                title: 'Heat Treatment — Pending Queue',
                form: FORM_FORMATS.report,
                rows: shown.map((x) => {
                  const b = leftToLoad(state, fu, x.jobNo);
                  return { job: x.jobNo, product: getProduct(state, x.job.productId).name, customer: canSee('party_names') ? x.job.customer : '', qty: x.qty, loaded: b.loaded, left: x.r ? b.left : '', priority: priorityName(jobPriority(x.job)), due: x.job.dueDate, stock: x.stock.label };
                }),
                cols: [{ label: 'Job No.', key: 'job' }, { label: 'Product', key: 'product', width: 26 }, { label: 'Customer', key: 'customer', width: 24 }, { label: 'Qty (nags)', key: 'qty', kind: 'num' }, { label: 'In batches', key: 'loaded', kind: 'num' }, { label: 'Left to load', key: 'left', kind: 'num' }, { label: 'Priority', key: 'priority' }, { label: 'Due', key: 'due', kind: 'date' }, { label: 'Stock', key: 'stock' }],
              })}
            />
          ) : undefined
        }
      />
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ padding: '14px 18px' }} className="text-sm">
          Pieces that finish Trimming wait here — nothing needs approving. Press <b>Load furnace</b> to put some or all of a job's pieces into a furnace (furnace, pieces, weight and the start and end time, which you can type for a run that already happened). A big order can go in several batches. {waiting} job{waiting === 1 ? '' : 's'} waiting now.
        </div>
      </div>

      <div className="card">
        <div className="toolbar">
          <Search value={q} onChange={setQ} placeholder={canSee('party_names') ? 'Search job, item, customer…' : 'Search job, item…'} />
        </div>
        {shown.length === 0 ? (
          <Empty icon={Flame} title="Nothing for heat treatment" text="Jobs that are waiting for heat treatment, or on their way to it, appear here." />
        ) : (
          <div className="table-wrap">
            <table className="tbl compact plan-tbl">
              <thead>
                <tr>
                  <th>Job</th>
                  <th className="r">Qty (nags)</th>
                  <th className="r">In batches</th>
                  <th>Priority</th>
                  <th>Stock</th>
                  <th>Batches</th>
                  <th className="act">Action</th>
                </tr>
              </thead>
              <tbody>
                {pg.rows.map((x) => {
                  const lvl = jobPriority(x.job);
                  const b = leftToLoad(state, fu, x.jobNo);
                  const loads = fu.loadsOfJob(x.jobNo);
                  return (
                    <tr key={x.jobNo}>
                      <td>
                        <JobLink jobNo={x.jobNo} />
                        <div className="sub">
                          {getProduct(state, x.job.productId).name}
                          {canSee('party_names') && x.job.customer ? ` · ${x.job.customer}` : ''}
                        </div>
                      </td>
                      <td className="r num">{x.r ? fmtNum(x.qty) : <span className="muted">~{fmtNum(x.qty)}</span>}</td>
                      <td className="r num nowrap">
                        {x.r ? (
                          <>
                            {fmtNum(b.loaded)}
                            <div className="sub">{b.left ? `${fmtNum(b.left)} left` : 'all loaded'}</div>
                          </>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="nowrap">
                        <span className={priorityChip(lvl)}>{lvl} · {priorityName(lvl)}</span>
                        <div className="sub">{x.job.dueDate ? `Due ${fmtDate(x.job.dueDate)}` : 'No due date'}</div>
                      </td>
                      <td className="nowrap">
                        <span className={toneChip[x.stock.tone]}>{x.stock.label}</span>
                        {x.stock.sub && <div className="sub">{x.stock.sub}</div>}
                      </td>
                      <td>
                        {loads.length === 0 ? (
                          <span className="muted">{x.r ? 'None yet' : '—'}</span>
                        ) : (
                          <div className="batch-list">
                            {loads.slice(0, 4).map((l) => {
                              const f = fu.furnaces.find((y) => y.id === l.furnaceId);
                              const running = !l.releasedAt && Date.parse(l.endsAt) > fu.now && Date.parse(l.startedAt) <= fu.now;
                              return (
                                <div className="batch-row" key={l.id}>
                                  <span className={running ? 'chip chip-run' : 'chip'}>{f?.name ?? 'Furnace'}</span>
                                  <span className="sub">
                                    {l.qty != null ? `${fmtNum(l.qty)} pcs` : ''}{l.weightKg != null ? ` · ${fmtNum(l.weightKg)} KG` : ''} · {fmtDateTimeShort(l.startedAt)} → {fmtDateTimeShort(l.endsAt)}
                                  </span>
                                  <Write res="furnaces">
                                    <button className="icon-btn" title="Correct this batch" aria-label="Correct this batch" onClick={() => setLoading({ jobNo: x.jobNo, load: l })}>
                                      <Pencil size={13} />
                                    </button>
                                    <button className="icon-btn danger" title="Delete this batch" aria-label="Delete this batch" onClick={() => setDeleting(l)}>
                                      <Trash2 size={13} />
                                    </button>
                                  </Write>
                                </div>
                              );
                            })}
                            {loads.length > 4 && <div className="sub">+ {loads.length - 4} more — see Reports</div>}
                          </div>
                        )}
                      </td>
                      <td className="r nowrap">
                        {x.r && (
                          <div className="icon-actions">
                            <Write res="furnaces">
                              {fu.hasFurnaces && b.left > 0 && (
                                <button className="btn btn-subtle btn-sm" onClick={() => setLoading({ jobNo: x.jobNo })}>
                                  <Plus size={14} /> Load furnace
                                </button>
                              )}
                            </Write>
                            <button className="btn btn-primary btn-sm" onClick={() => openAction({ kind: 'stage', stage: HT, jobNo: x.jobNo })} title={x.r.status === 'In Progress' ? 'Enter the result and complete Heat Treatment' : 'Start Heat Treatment'}>
                              <Play size={14} /> {x.r.status === 'In Progress' ? 'Complete' : 'Start'}
                            </button>
                          </div>
                        )}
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
      {loading && <AssignModal jobNo={loading.jobNo} edit={loading.load} fu={fu} onClose={() => setLoading(null)} onDone={async () => { setLoading(null); await fu.refresh(); }} />}
      <Confirm
        open={!!deleting}
        title="Delete batch"
        tone="danger"
        confirmLabel="Delete"
        message={deleting ? <>Delete the batch of {deleting.qty != null ? `${fmtNum(deleting.qty)} pieces` : 'this job'} ({deleting.jobNo}, {fmtDateTimeShort(deleting.startedAt)})? The pieces go back to “left to load”.</> : null}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          const d = deleting!;
          setDeleting(null);
          void run(() => deleteBatch(d.id), { title: 'Batch deleted', message: d.jobNo }).then(() => fu.refresh());
        }}
      />
    </>
  );
}
