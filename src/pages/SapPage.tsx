import { useMemo, useState } from 'react';
import { Download, FileText, GraduationCap, Play, Plus, ScrollText, Trash2, Upload } from 'lucide-react';
import { Write, currentUserName } from '../auth/access';
import { Confirm, Empty, Field, FilterMenu, Modal, PageHeader, Search, Tabs } from '../components/ui';
import { fmtDate, matches } from '../components/format';
import { usePaged } from '../components/Pager';
import { useStore } from '../store/StoreContext';
import { MAX_SAP_BYTES, SAP_POSTS, removeSap, sapUrl, uploadSap, useSap, type SapDoc, type SapKind } from '../sap/service';

const KIND_LABEL: Record<SapKind, string> = { Rules: 'Rules & Regulations', PDF: 'PDF', Video: 'Training video' };
const KIND_ICON = { Rules: ScrollText, PDF: FileText, Video: Play } as const;
const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/**
 * SAP — the training and SOP portal. Rules & Regulations, PDFs and training videos, set out by the post they are for (Supervisor, Operator …) so a
 * new person finds what to read and watch. Anyone with the page can read, download and watch; Director / Plant Head add and remove.
 */
export function SapPage() {
  const { toast } = useStore();
  const sap = useSap();
  const [tab, setTab] = useState<'all' | SapKind>('all');
  const [postF, setPostF] = useState('all');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [watching, setWatching] = useState<{ doc: SapDoc; url: string } | null>(null);
  const [deleting, setDeleting] = useState<SapDoc | null>(null);

  const posts = useMemo(() => [...new Set(sap.items.map((d) => d.post))].sort(), [sap.items]);
  const rows = sap.items.filter((d) => (tab === 'all' || d.kind === tab) && (postF === 'all' || d.post === postF || d.post === 'All')).filter((d) => matches(q, d.title, d.description, d.post, d.fileName));
  const pg = usePaged(rows, `${tab}|${postF}|${q}`, 12);
  const count = (k: SapKind) => sap.items.filter((d) => d.kind === k).length;

  const open = async (d: SapDoc, how: 'view' | 'download') => {
    try {
      const url = await sapUrl(d.filePath);
      if (d.kind === 'Video' && how === 'view') return setWatching({ doc: d, url });
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener';
      if (how === 'download') a.download = d.fileName || d.title;
      a.click();
    } catch (e) {
      toast({ kind: 'error', title: 'Could not open the file', message: e instanceof Error ? e.message : String(e) });
    }
  };

  const add = (
    <Write res="sap">
      <button className="btn btn-primary" onClick={() => setAdding(true)}>
        <Plus size={15} /> Upload
      </button>
    </Write>
  );

  return (
    <>
      <PageHeader eyebrow="SAP" title="Training & SOP" subtitle="Rules & Regulations, PDFs and training videos for each post." actions={add} />
      {sap.error && <div className="callout warn" style={{ marginBottom: 16 }}>{sap.error}</div>}
      <div className="card">
        <div className="card-head ct-head">
          <Tabs value={tab} onChange={setTab} items={[{ value: 'all', label: 'All', count: sap.items.length }, { value: 'Rules', label: 'Rules & Regulations', count: count('Rules') }, { value: 'PDF', label: 'PDFs', count: count('PDF') }, { value: 'Video', label: 'Training videos', count: count('Video') }]} />
          <div className="toolbar ct-toolbar">
            <Search value={q} onChange={setQ} placeholder="Search title or post…" />
            <FilterMenu groups={[{ label: 'For', value: postF, onChange: setPostF, options: [{ value: 'all', label: 'Every post' }, ...posts.map((p) => ({ value: p, label: p }))] }]} />
          </div>
        </div>
        {!sap.loaded ? (
          <div className="card-center-msg">Loading…</div>
        ) : sap.items.length === 0 ? (
          <Empty icon={GraduationCap} title="Nothing here yet" text="Upload the company's rules, SOP PDFs and training videos, and say which post each one is for. New people find what to read and watch here." action={add} />
        ) : rows.length === 0 ? (
          <Empty icon={GraduationCap} title="No matches" text="Try a different search or filter." />
        ) : (
          <>
            <div className="sap-grid">
              {pg.rows.map((d) => {
                const I = KIND_ICON[d.kind];
                return (
                  <div className="sap-card" key={d.id}>
                    <div className="sap-ic"><I size={22} /></div>
                    <div className="sap-body">
                      <div className="strong">{d.title}</div>
                      <div className="sub">
                        <span className="chip">{d.post}</span> {KIND_LABEL[d.kind]} · {size(d.sizeBytes)} · {fmtDate(d.createdAt)}
                      </div>
                      {d.description && <div className="muted text-sm" style={{ marginTop: 6 }}>{d.description}</div>}
                      <div className="sap-actions">
                        <button className="btn btn-primary btn-sm" onClick={() => void open(d, 'view')}>
                          {d.kind === 'Video' ? <><Play size={14} /> Watch</> : <><FileText size={14} /> Open</>}
                        </button>
                        <button className="btn btn-subtle btn-sm" onClick={() => void open(d, 'download')}>
                          <Download size={14} /> Download
                        </button>
                        <Write res="sap">
                          <button className="icon-btn danger" title="Delete" aria-label={`Delete ${d.title}`} onClick={() => setDeleting(d)}>
                            <Trash2 size={15} />
                          </button>
                        </Write>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            {pg.pager}
          </>
        )}
      </div>

      {adding && <UploadModal onClose={() => setAdding(false)} onDone={async () => { setAdding(false); await sap.reload(); }} />}
      {watching && (
        <Modal open size="lg" icon={Play} title={watching.doc.title} subtitle={`${watching.doc.post} · training video`} onClose={() => setWatching(null)} footer={<button className="btn" onClick={() => setWatching(null)}>Close</button>}>
          <video src={watching.url} controls autoPlay style={{ width: '100%', borderRadius: 12, background: '#000' }} />
        </Modal>
      )}
      <Confirm
        open={!!deleting}
        title="Delete from SAP"
        tone="danger"
        confirmLabel="Delete"
        message={deleting ? <>Delete <b>{deleting.title}</b>? The file is removed for everybody.</> : null}
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          const d = deleting!;
          setDeleting(null);
          try {
            await removeSap(d.id);
            await sap.reload();
            toast({ kind: 'success', title: 'Deleted', message: d.title });
          } catch (e) {
            toast({ kind: 'error', title: 'Could not delete', message: e instanceof Error ? e.message : String(e) });
          }
        }}
      />
    </>
  );
}

function UploadModal({ onClose, onDone }: { onClose: () => void; onDone: () => void | Promise<void> }) {
  const { toast } = useStore();
  const [kind, setKind] = useState<SapKind>('PDF');
  const [title, setTitle] = useState('');
  const [post, setPost] = useState('All');
  const [description, setDescription] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const accept = kind === 'Video' ? 'video/mp4,video/webm,video/quicktime' : 'application/pdf,.doc,.docx,.ppt,.pptx,image/*';
  const tooBig = !!file && file.size > MAX_SAP_BYTES;
  const valid = !!file && !tooBig && title.trim() !== '';

  const submit = async () => {
    if (!file || busy) return;
    setBusy(true);
    try {
      await uploadSap(file, kind, title.trim(), post, description.trim(), currentUserName());
      toast({ kind: 'success', title: 'Uploaded', message: title.trim() });
      await onDone();
    } catch (e) {
      toast({ kind: 'error', title: 'Could not upload', message: e instanceof Error ? e.message : String(e) });
      setBusy(false);
    }
  };

  return (
    <Modal dialog open icon={Upload} title="Upload to SAP" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!valid || busy} onClick={() => void submit()}>{busy ? 'Uploading…' : 'Upload'}</button></>}>
      <div className="form-grid">
        <Field label="What is it" required>
          <select value={kind} onChange={(e) => { setKind(e.target.value as SapKind); setFile(null); }}>
            <option value="Rules">Rules & Regulations</option>
            <option value="PDF">PDF / document</option>
            <option value="Video">Training video</option>
          </select>
        </Field>
        <Field label="For which post" hint="Choose or type a post">
          <input className="input" list="sap-posts" value={post} onChange={(e) => setPost(e.target.value)} />
          <datalist id="sap-posts">{SAP_POSTS.map((p) => <option key={p} value={p} />)}</datalist>
        </Field>
        <Field label="Title" required full><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Furnace safety — Supervisors" /></Field>
        <Field label="File" required full error={tooBig ? 'Larger than 200 MB' : null} hint={kind === 'Video' ? 'MP4, WebM or MOV, up to 200 MB' : 'PDF, Word, PowerPoint or a picture, up to 200 MB'}>
          <input className="input" type="file" accept={accept} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        <Field label="Note" full><input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional — what it covers" /></Field>
      </div>
    </Modal>
  );
}
