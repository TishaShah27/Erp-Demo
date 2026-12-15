import { useMemo, useState } from 'react';
import { currentUserName } from '../auth/access';
import { Field, Modal, NumInput } from '../components/ui';
import { fmtNum } from '../components/format';
import { useStore } from '../store/StoreContext';
import { saveBatch, toLocalInput, type FurnaceLoad, type useFurnaces } from './service';

type Fu = ReturnType<typeof useFurnaces>;
export interface WaitingBatch {
  jobNo: string;
  label: string;
}

/** the pieces of a job still to load: what reached Heat Treatment, less what other batches already hold */
export function leftToLoad(state: ReturnType<typeof useStore>['state'], fu: Fu, jobNo: string, ignoreLoadId?: number) {
  const total = state.heatTreatment.find((r) => r.jobNo === jobNo)?.input ?? 0;
  const loaded = fu.loadsOfJob(jobNo).filter((l) => l.id !== ignoreLoadId).reduce((t, l) => t + (l.qty ?? 0), 0);
  return { total, loaded, left: Math.max(0, total - loaded) };
}

/**
 * Load a batch into a furnace — or correct one that was entered. A job can go into several batches (4,500 pieces as 1,500 + 1,500 + 1,500), each with
 * its own furnace, pieces (nags), weight, and START and END date and time typed by hand — so a run of yesterday can be entered today.
 * A furnace cannot have two batches at the same time (the database says which).
 */
export function AssignModal({ jobNo, furnaceId, batches, edit, fu, onClose, onDone }: { jobNo?: string; furnaceId?: number; batches?: WaitingBatch[]; edit?: FurnaceLoad; fu: Fu; onClose: () => void; onDone: () => void | Promise<void> }) {
  const { state, toast } = useStore();
  const [job, setJob] = useState(edit?.jobNo ?? jobNo ?? batches?.[0]?.jobNo ?? '');
  const [fid, setFid] = useState(String(edit?.furnaceId ?? furnaceId ?? fu.free[0]?.id ?? fu.active[0]?.id ?? ''));
  const [shift, setShift] = useState<'' | 'AM' | 'PM'>(edit?.shift ?? (new Date().getHours() < 12 ? 'AM' : 'PM'));
  const now = useMemo(() => new Date(), []);
  const [start, setStart] = useState(toLocalInput(edit?.startedAt ?? now));
  const [end, setEnd] = useState(toLocalInput(edit?.endsAt ?? new Date(now.getTime() + 8 * 3600_000)));
  const [cycle, setCycle] = useState(edit?.cycleNo ?? '');
  const room = leftToLoad(state, fu, job, edit?.id);
  const [qty, setQty] = useState(edit?.qty != null ? String(edit.qty) : room.left ? String(room.left) : '');
  const [weight, setWeight] = useState(edit?.weightKg != null ? String(edit.weightKg) : '');
  const [temp, setTemp] = useState(edit?.temperature != null ? String(edit.temperature) : '');
  const [hardness, setHardness] = useState(edit?.hardness ?? '');
  const [remarks, setRemarks] = useState(edit?.remarks ?? '');
  const [busy, setBusy] = useState(false);

  const q = Number(qty);
  const s = new Date(start);
  const e = new Date(end);
  const qtyErr = qty === '' ? null : !(q > 0) || !Number.isInteger(q) ? 'A whole number above 0' : q > room.left ? `Only ${fmtNum(room.left)} left to load` : null;
  const timeErr = !start || !end || Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) ? 'Enter both times' : e <= s ? 'The end must be after the start' : null;
  const valid = !!job && !!fid && q > 0 && !qtyErr && !timeErr;
  const furnaceName = fu.furnaces.find((f) => f.id === Number(fid))?.name;
  const shiftOf = (d: Date): '' | 'AM' | 'PM' => (d.getHours() < 12 ? 'AM' : 'PM');

  const save = async () => {
    setBusy(true);
    try {
      await saveBatch(
        edit?.id ?? null,
        { jobNo: job, furnaceId: Number(fid), shift, cycleNo: cycle, qty: q, weightKg: weight.trim() === '' ? undefined : Number(weight), start: s, end: e, temperature: temp.trim() === '' ? undefined : Number(temp), hardness, remarks },
        currentUserName(),
      );
      toast({ kind: 'success', title: edit ? 'Batch updated' : 'Batch saved', message: `${job} · ${furnaceName} · ${fmtNum(q)} pcs` });
      await onDone();
    } catch (err) {
      toast({ kind: 'error', title: 'Could not save the batch', message: err instanceof Error ? err.message : String(err) });
      setBusy(false);
    }
  };

  return (
    <Modal
      dialog
      open
      onClose={onClose}
      size="lg"
      title={edit ? `Correct batch — ${edit.jobNo}` : jobNo ? `Load furnace — ${jobNo}` : `Load ${furnaceName ?? 'furnace'}`}
      subtitle={room.total ? `${fmtNum(room.total)} pieces at Heat Treatment · ${fmtNum(room.loaded)} already in batches · ${fmtNum(room.left)} left` : undefined}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!valid || busy} onClick={() => void save()}>
            {edit ? 'Save changes' : 'Save batch'}
          </button>
        </>
      }
    >
      <div className="form-grid three">
        {!jobNo && !edit && (
          <Field label="Job" required hint={batches?.length ? 'Pieces waiting at Heat Treatment' : 'Nothing is waiting at Heat Treatment'}>
            <select value={job} onChange={(ev) => { setJob(ev.target.value); const r = leftToLoad(state, fu, ev.target.value); setQty(r.left ? String(r.left) : ''); }}>
              {(batches ?? []).map((b) => (
                <option key={b.jobNo} value={b.jobNo}>
                  {b.label}
                </option>
              ))}
            </select>
          </Field>
        )}
        {furnaceId === undefined && (
          <Field label="Furnace" required>
            <select value={fid} onChange={(ev) => setFid(ev.target.value)}>
              {fu.active.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                  {fu.runningIn(f.id) ? ' (running now)' : ''}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Qty (nags)" required error={qtyErr} hint={room.left ? `Up to ${fmtNum(room.left)}` : undefined}>
          <NumInput value={qty} onChange={setQty} bad={!!qtyErr} />
        </Field>
        <Field label="Weight" hint="Of this batch, optional">
          <NumInput value={weight} onChange={setWeight} suffix="KG" step="any" />
        </Field>
        <Field label="Start" required error={timeErr}>
          <input className="input" type="datetime-local" value={start} onChange={(ev) => { setStart(ev.target.value); const d = new Date(ev.target.value); if (!Number.isNaN(d.getTime())) setShift(shiftOf(d)); }} />
        </Field>
        <Field label="End" required hint="Planned, or when it really ended">
          <input className="input" type="datetime-local" value={end} min={start} onChange={(ev) => setEnd(ev.target.value)} />
        </Field>
        <Field label="Shift">
          <select value={shift} onChange={(ev) => setShift(ev.target.value as '' | 'AM' | 'PM')}>
            <option value="AM">AM</option>
            <option value="PM">PM</option>
            <option value="">—</option>
          </select>
        </Field>
        <Field label="Cycle no.">
          <input className="input mono" value={cycle} onChange={(ev) => setCycle(ev.target.value)} />
        </Field>
        <Field label="Temperature">
          <NumInput value={temp} onChange={setTemp} suffix="°C" step="any" />
        </Field>
        <Field label="Hardness">
          <input className="input" value={hardness} onChange={(ev) => setHardness(ev.target.value)} placeholder="e.g. 58 HRC" />
        </Field>
        <Field label="Remarks" full>
          <input className="input" value={remarks} onChange={(ev) => setRemarks(ev.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
