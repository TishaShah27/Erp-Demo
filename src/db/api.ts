// ---------------------------------------------------------------------------
// Every change the app makes goes through one of these calls. Each is a single database function (supabase/migrations 10–12):
// it validates, writes, updates the ledger and activity feed in ONE transaction, and raises the same error texts the old
// in-browser engine did — so a failed action never half-saves and the toast shows the real reason.
//
// Parameter names (p_…) must match the SQL function signatures exactly.
// ---------------------------------------------------------------------------
import { supabase } from './client';
import { announceChange } from './sync';
import { parseMaterialKey } from '../store/engine';
import type { CompleteInput, DispatchBagInput, DispatchInput, HardnessInput, InwardInput, JobInput, QCInput, StartInput } from '../store/engine';
import type { Product, ProcessStage } from '../store/types';
import type { DieInput, MainInput } from '../dies/DieContext';
import type { DieKind, DieStatus } from '../dies/types';
import type { Role, Level } from '../auth/access';
import { saveLocalPageOverride, clearLocalPageOverrides } from '../auth/appResources';

async function call<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> {
  // undefined = "not provided": the function's own default applies
  const clean = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
  const { data, error } = await supabase.rpc(fn, clean);
  if (error) throw new Error(error.message);
  return data as T;
}

const emptyToNull = (s?: string) => (s && s.trim() ? s : null);

// ---------------------------------------------------------- production ---
export const addInward = (i: InwardInput, ts?: string) =>
  call<string>('add_inward', {
    p_material: i.material,
    p_material_type: i.materialType,
    p_od: i.od,
    p_supplier: i.supplier,
    p_inward_date: i.inwardDate,
    p_qty: i.qty,
    p_weight: i.weight,
    p_heat_no: emptyToNull(i.heatNo),
    p_invoice_no: emptyToNull(i.invoiceNo),
    p_purchase_rate: i.purchaseRate ?? null,
    p_ts: ts,
    // only sent when a PO line is chosen, so receiving without a PO keeps working before migration 32 is installed
    ...(i.poItemId ? { p_po_id: i.poId, p_po_item_id: i.poItemId } : {}),
  });

export const createJob = async (i: JobInput, ts?: string) => {
  const { material, od } = parseMaterialKey(i.materialKey);
  const jobNo = await call<string>('create_job', {
    p_product_id: i.productId,
    p_planned_qty: i.plannedQty,
    p_material: material,
    p_od: od,
    p_cutting_length: i.cuttingLength,
    p_customer: emptyToNull(i.customer),
    p_due_date: i.dueDate || null,
    p_priority: i.priority ?? 'Normal',
    p_piece_weight_g: i.pieceWeightG ?? null,
    p_die_no: emptyToNull(i.dieNo),
    p_machine_no: emptyToNull(i.machineNo),
    p_ts: ts,
  });
  if (i.salesOrderNo) await linkSalesOrder(jobNo, i.salesOrderNo, i.salesOrderItemId);
  return jobNo;
};

/** links a new job card to its sales order — and to the order line it is for (migration 97), so that line leaves Pending Sales Orders */
const linkSalesOrder = (jobNo: string, soNo: string, itemId?: number) =>
  call<void>('set_job_sales_order', itemId ? { p_job_no: jobNo, p_so_no: soNo, p_item_id: itemId } : { p_job_no: jobNo, p_so_no: soNo });

/** New Job Card that takes its raw material at once (migration 94): Total Weight (KG) from the lots' weight, and ONLY the Round Bars
 *  Consumed from the bar count. The only stock check is the weight. A product that starts after Cutting takes parts instead. */
export const createJobWithStock = async (i: JobInput & { weightKg: number; bars: number }, ts?: string) => {
  const { material, od } = parseMaterialKey(i.materialKey);
  const jobNo = await call<string>('create_job_with_stock', {
    p_product_id: i.productId,
    p_planned_qty: i.plannedQty,
    p_material: material,
    p_od: od,
    p_weight: i.weightKg,
    p_bars: i.bars,
    p_cutting_length: i.cuttingLength,
    p_customer: emptyToNull(i.customer),
    p_due_date: i.dueDate || null,
    p_priority: i.priority ?? 'Normal',
    p_piece_weight_g: i.pieceWeightG ?? null,
    p_die_no: emptyToNull(i.dieNo),
    p_machine_no: emptyToNull(i.machineNo),
    p_ts: ts,
  });
  if (i.salesOrderNo) await linkSalesOrder(jobNo, i.salesOrderNo, i.salesOrderItemId);
  return jobNo;
};

/** where a raw-material lot is stored: Rack / Floor (migration 94; empty = not set) */
export const setLotLocation = (lotId: string, rack: string, floor: string) => call<null>('set_lot_location', { p_lot_id: lotId, p_rack: rack, p_floor: floor });

/** the bars / pieces a new job card plans to use for Cutting (migration 87); the Cutting form starts with them */
export const setCuttingBars = (jobNo: string, bars: number) => call<void>('set_cutting_bars', { p_job_no: jobNo, p_bars: bars });

/** correct a stage entry that was already saved (migration 90): the OK quantity is passed on to the later stages / QC still waiting */
export const editStage = (stage: ProcessStage, jobNo: string, i: { loss: number; inputQty?: number; operator: string; params: Record<string, string | number | null> }, ts?: string) =>
  call<void>('edit_stage', { p_stage: stage, p_job_no: jobNo, p_loss: i.loss, p_input_qty: i.inputQty ?? null, p_operator: i.operator, p_params: i.params, p_ts: ts ?? null });

/** The end piece (leftover end of a bar) weighed at Cutting: its KG leaves the raw stock and is recorded as a rejection (supabase/migrations/111). */
export const recordCuttingEndPiece = (jobNo: string, kg: number, user: string) => call<void>('record_cutting_end_piece', { p_job_no: jobNo, p_kg: kg, p_user: user });

/** New Job Card on a PARTY's material (migration 114): Total Weight and End Piece come off that party's stock, by weight */
export const createJobPartyStock = (i: { productId: string; plannedQty: number; party: string; material: string; sizeMm?: number; weightKg: number; endPieceKg?: number; processes: Record<string, boolean>; cuttingLength?: number; dueDate?: string; dieNo?: string; machineNo?: string }, user: string, ts?: string) =>
  call<string>('create_job_party_stock', {
    p_product_id: i.productId,
    p_planned_qty: i.plannedQty,
    p_party: i.party,
    p_material: i.material,
    p_size_mm: i.sizeMm ?? null,
    p_weight: i.weightKg,
    p_end_piece: i.endPieceKg ?? 0,
    p_processes: i.processes,
    p_cutting_length: i.cuttingLength ?? null,
    p_due_date: i.dueDate || null,
    p_die_no: emptyToNull(i.dieNo),
    p_machine_no: emptyToNull(i.machineNo),
    p_user: user,
    p_ts: ts,
  });

export const startStage = (stage: ProcessStage, jobNo: string, i: StartInput, ts?: string) =>
  call<void>('start_stage', { p_stage: stage, p_job_no: jobNo, p_input_qty: i.inputQty, p_machine: i.machine, p_operator: i.operator, p_params: i.params, p_ts: ts });

export const completeStage = (stage: ProcessStage, jobNo: string, i: CompleteInput, ts?: string) =>
  call<void>('complete_stage', {
    p_stage: stage,
    p_job_no: jobNo,
    p_loss: i.loss,
    p_input_qty: i.inputQty,
    p_machine: i.machine,
    p_operator: i.operator,
    p_remarks: i.remarks,
    p_params: i.params,
    p_ts: ts,
  });

export const completeQC = (jobNo: string, i: QCInput, ts?: string) =>
  call<string | null>('complete_qc', {
    p_job_no: jobNo,
    p_accepted: i.accepted,
    p_rejected: i.rejected,
    p_inspector: i.inspector,
    p_rejection_reason: i.rejectionReason,
    p_remarks: i.remarks,
    p_dimensional: i.checks.dimensional,
    p_visual: i.checks.visual,
    p_hardness: i.checks.hardness,
    p_ts: ts,
  });

export const createDispatch = (i: DispatchInput, ts?: string) =>
  call<string>('create_dispatch', {
    p_fg_id: i.fgId,
    p_vehicle_no: i.vehicleNo ?? '',
    p_date: i.date,
    p_status: i.status,
    p_bags: i.bags?.map(bagPayload),
    p_qty: i.qty,
    p_bag_count: i.bagCount,
    p_weight: i.weight,
    p_customer: emptyToNull(i.customer),
    p_driver: emptyToNull(i.driver),
    p_invoice_no: emptyToNull(i.invoiceNo),
    p_ts: ts,
  });

/** One bag as the dispatch functions read it (migration 100): weight is the NET material weight; gross / tare / crates / note / packed_at are optional. */
const bagPayload = (b: DispatchBagInput) => ({
  qty: b.qty,
  weight: b.weight,
  ...(b.gross != null && b.gross > 0 ? { gross: b.gross } : {}),
  ...(b.tare ? { tare: b.tare } : {}),
  ...(b.crates != null ? { crates: b.crates } : {}),
  ...(b.note ? { note: b.note } : {}),
  ...(b.packedAt ? { packed_at: b.packedAt } : {}),
});

/** Save a dispatch as a draft (migration 92): new (no number) or an existing draft, whose bags are replaced by these. Nothing leaves yet. */
export const saveDispatchDraft = (dispatchNo: string | null, i: { fgId: string; vehicleNo: string; date: string; bags: DispatchBagInput[] }, ts?: string) =>
  call<string>('save_dispatch_draft', { p_dispatch_no: dispatchNo, p_fg_id: i.fgId, p_vehicle_no: i.vehicleNo, p_date: i.date, p_bags: i.bags.map(bagPayload), p_ts: ts });
/** Saves the empty crates and the scrap of a dispatch; the dispatch weight becomes gross − crates (supabase/migrations/112). */
export const saveDispatchExtras = (dispatchNo: string, crates: { qty: number; weight: number }[], scrap: { type: string; bag?: number; weight: number }[]) =>
  call<void>('save_dispatch_extras', { p_dispatch_no: dispatchNo, p_crates: crates, p_scrap: scrap });
export const markDispatched = (dispatchNo: string, vehicleNo: string, ts?: string) =>
  call<void>('mark_dispatched', { p_dispatch_no: dispatchNo, p_vehicle_no: vehicleNo, p_ts: ts });

export const saveHardnessReport = (i: HardnessInput, ts?: string, id?: string) =>
  call<string>('save_hardness_report', {
    p_payload: {
      job_no: i.jobNo ?? null,
      date: i.date,
      component: i.component,
      material: i.material,
      grade: i.grade,
      supplier: i.supplier,
      inward_qty: i.inwardQty,
      inspected_qty: i.inspectedQty,
      cycle_no: i.cycleNo,
      drawing_no: i.drawingNo,
      checked_by: i.checkedBy,
      scale: i.scale,
      min_hardness: i.min,
      max_hardness: i.max,
      remarks: i.remarks,
      readings: i.readings,
    },
    p_id: id,
    p_ts: ts,
  });

/** The next free automatic product code: PRD-0001, PRD-0002 … (the Product Code field is no longer typed in). */
export function nextProductCode(existing: Product[]): string {
  const used = new Set(existing.map((p) => p.code.toUpperCase()));
  let n = existing.reduce((m, p) => Math.max(m, Number(/^PRD-(\d+)$/i.exec(p.code)?.[1] ?? 0)), 0) + 1;
  while (used.has(`PRD-${String(n).padStart(4, '0')}`)) n++;
  return `PRD-${String(n).padStart(4, '0')}`;
}

/** New products get an id from their code; an id that is already taken is never reused (the function would overwrite it).
 *  A product saved without a code (new products) is given the next automatic code. Heat treatment is optional: 0 / empty is sent as null. */
export const saveProduct = (i: Omit<Product, 'id'>, existing: Product[], id?: string) => {
  const code = i.code.trim() || nextProductCode(existing);
  if (existing.some((p) => p.code.toLowerCase() === code.toLowerCase() && p.id !== id)) throw new Error(`Product code ${code} already belongs to ${existing.find((p) => p.code.toLowerCase() === code.toLowerCase())!.name}.`);
  let pid = id;
  if (!pid) {
    pid = `P-${code.toUpperCase().replace(/[^A-Z0-9]+/g, '')}`;
    while (existing.some((p) => p.id === pid)) pid += '1';
  }
  return call<string>('save_product', {
    p_payload: {
      id: pid,
      code,
      name: i.name.trim(),
      material: i.material,
      od: i.od,
      cutting_length: i.cuttingLength,
      finished_weight: i.finishedWeight,
      ht_temperature: i.htTemperature > 0 ? i.htTemperature : null,
      ht_soak_minutes: i.htSoakMinutes > 0 ? i.htSoakMinutes : null,
      ht_process: i.htProcess.trim(),
      ht_quench: i.htQuench.trim(),
      die_no: i.dieNo.trim(),
      default_customer: i.defaultCustomer.trim(),
      sales_rate: i.salesRate ?? null,
    },
  });
};

// ----------------------------------------------------------------- dies ---
/** Uploads a picked picture (a down-scaled JPEG data URL) to the private bucket and returns its path. */
export async function uploadDieImage(dataUrl: string, side: 'top' | 'bottom'): Promise<string> {
  const blob = await (await fetch(dataUrl)).blob();
  const path = `${crypto.randomUUID()}/${side}.jpg`;
  const { error } = await supabase.storage.from('die-images').upload(path, blob, { contentType: blob.type || 'image/jpeg' });
  if (error) throw new Error(`Picture upload failed: ${error.message}`);
  return path;
}

/** Existing pictures are kept by path; a new data URL is uploaded; an empty value removes the picture. */
async function imagePath(url: string, current: string | undefined, side: 'top' | 'bottom') {
  if (!url) return null;
  if (url.startsWith('data:')) return uploadDieImage(url, side);
  return current ?? null;
}

const dieBody = async (i: DieInput, cur?: { topImg?: string; bottomImg?: string }) => ({
  main_code: i.mainCode,
  material: i.material,
  top_l: i.top.l ?? null,
  top_w: i.top.w ?? null,
  top_h: i.top.h ?? null,
  bottom_l: i.bottom.l ?? null,
  bottom_w: i.bottom.w ?? null,
  bottom_h: i.bottom.h ?? null,
  top_weight: i.topWeight ?? null,
  bottom_weight: i.bottomWeight ?? null,
  making_date: i.makingDate,
  maker: i.maker,
  drawing_no: i.drawingNo,
  revision: i.revision,
  top_img_path: await imagePath(i.topUrl, cur?.topImg, 'top'),
  bottom_img_path: await imagePath(i.bottomUrl, cur?.bottomImg, 'bottom'),
  status: i.status,
  remarks: i.remarks,
  location: i.location,
  cost: i.cost ?? null,
  pieces: i.pieces,
});

export const saveMainDie = (i: MainInput, code?: string) =>
  call<string>('save_main_die', {
    p_payload: { name: i.name, part_code: i.partCode, description: i.description, customer: i.customer, metal: i.metal, created_on: i.createdOn, status: i.status, remarks: i.remarks },
    p_code: code,
  });

export const saveDie = async (kind: DieKind, i: DieInput, code?: string, cur?: { topImg?: string; bottomImg?: string }) =>
  call<string>('save_die', { p_kind: kind, p_payload: await dieBody(i, cur), p_code: code });

export const replaceDie = async (kind: DieKind, oldCode: string, i: DieInput, oldStatus: DieStatus, reason: string) =>
  call<string>('replace_die', { p_kind: kind, p_old_code: oldCode, p_payload: await dieBody(i), p_old_status: oldStatus, p_reason: reason });

export const recordMaintenance = (code: string, v: { date: string; remarks: string; status: DieStatus }) =>
  call<number>('record_maintenance', { p_code: code, p_date: v.date, p_remarks: v.remarks, p_status: v.status });

export const issueDie = (code: string, v: { date: string; issuedTo: string; remarks: string }) =>
  call<number>('issue_die', { p_code: code, p_date: v.date, p_issued_to: v.issuedTo, p_remarks: v.remarks });

export const returnDie = (code: string, v: { date: string; pieces: number; remarks: string; status: DieStatus }) =>
  call<void>('return_die', { p_code: code, p_date: v.date, p_pieces: v.pieces, p_remarks: v.remarks, p_status: v.status });

// ------------------------------------------------------ access settings ---
export const saveRoleAccess = async (
  role: string,
  pages: Record<string, string>,
  fields: Record<string, boolean>,
): Promise<void> => {
  try {
    await call<void>('save_role_access', { p_role: role, p_pages: pages, p_fields: fields });
  } catch (err: unknown) {
    const msg = (err as Error)?.message || String(err);
    // If the database complains about a page not being registered in app_resources:
    const match = msg.match(/Unknown page "([^"]+)"/i);
    if (match) {
      const unknownKey = match[1];
      // Save user's setting to local overrides so it persists immediately
      saveLocalPageOverride(role as Role, unknownKey, pages[unknownKey] as Level);
      // Omit the unknown key and retry saving the rest to Supabase
      const trimmedPages = { ...pages };
      delete trimmedPages[unknownKey];
      return await saveRoleAccess(role, trimmedPages, fields);
    }
    throw err;
  }
};

export const resetRoleAccess = async (role: string): Promise<void> => {
  clearLocalPageOverrides(role as Role);
  await call<void>('reset_role_access', { p_role: role });
};

export const addProtectedColumns = (keys: string[]) => call<number>('add_protected_columns', { p_keys: keys });
export const removeProtectedColumn = (key: string) => call<void>('remove_protected_column', { p_key: key });

// ------------------------------------------------------- sales & orders ---
/** Create (id undefined) or edit one Sales & Orders record (supabase/migrations/21). Returns its number, e.g. QT-2026-0001. */
export const saveSalesRecord = async (kind: string, id: number | undefined, payload: Record<string, string>) => {
  const no = await call<string>('save_sales_record', { p_kind: kind, p_id: id ?? null, p_payload: payload });
  // a task (re)assigned: the person's screen looks for the new notification straight away instead of at its next check
  if (kind === 'task') announceChange('notify');
  return no;
};
/** Delete one Sales & Orders record (needs Write on its page). */
export const deleteSalesRecord = (kind: string, id: number) => call<null>('delete_sales_record', { p_kind: kind, p_id: id });

// ------------------------------------------------------------- units ---
/** Add or change a unit of measure (Settings → Units; Director / Plant Head). factor = how many reference units (PCS / KG / mm / min) one holds. */
export const saveUnit = (code: string, name: string, kind: string, factor: number, active: boolean) => call<string>('save_unit', { p_code: code, p_name: name, p_kind: kind, p_factor: factor, p_active: active });
export const deleteUnit = (code: string) => call<null>('delete_unit', { p_code: code });

// ------------------------------------------------------ editable inward ---
/** Corrects an existing inward lot (supabase/migrations/24). The database keeps quantity ≥ what is already issued and locks material / size once issued. */
export const updateInward = (lotId: string, i: InwardInput, ts?: string) =>
  call<string>('update_inward', {
    p_lot_id: lotId,
    p_material: i.material,
    p_material_type: i.materialType,
    p_od: i.od,
    p_supplier: i.supplier,
    p_inward_date: i.inwardDate,
    p_qty: i.qty,
    p_weight: i.weight,
    p_heat_no: emptyToNull(i.heatNo),
    p_invoice_no: emptyToNull(i.invoiceNo),
    p_purchase_rate: i.purchaseRate ?? null,
    p_ts: ts,
    // undefined = the PO link is not installed (or untouched); null = unlink; a number = book against that PO line
    ...(i.poId !== undefined ? { p_po_id: i.poId, p_po_item_id: i.poItemId ?? null } : {}),
  });

/** Incoming QC on an inward lot (migration 32). Rejected bars are blocked from production stock by the database. */
export const setLotQc = (lotId: string, status: 'Pending' | 'Accepted' | 'Rejected' | 'Partial', accepted: number | null, rejected: number | null, user: string) =>
  call<null>('set_lot_qc', { p_lot_id: lotId, p_status: status, p_accepted_weight: accepted, p_rejected_weight: rejected, p_user: user });

// ------------------------------------------------------------ deletes ---
// Each is one database function that checks the page's Write level and refuses anything already part of the flow
// (supabase/migrations/25): the reason comes back as the error message.
export const deleteInward = (lotId: string, ts?: string) => call<null>('delete_inward', { p_lot_id: lotId, p_ts: ts });
export const deleteProduct = (id: string) => call<null>('delete_product', { p_id: id });
export const deleteJob = (jobNo: string, ts?: string) => call<null>('delete_job', { p_job_no: jobNo, p_ts: ts });
export const deleteHardnessReport = (id: string) => call<null>('delete_hardness_report', { p_id: id });
export const deleteDispatch = (dispatchNo: string, ts?: string) => call<null>('delete_dispatch', { p_dispatch_no: dispatchNo, p_ts: ts });
/** Delete a stage's entry and send the job card back to the stage before it, which is opened again (migration 93).
 *  The first stage of a job card deletes the job card and returns its material. Returns the stage the job is at now, or 'deleted'. */
export const rollbackStage = (stage: ProcessStage | 'qc' | 'finishedGoods', jobNo: string, ts?: string) =>
  call<string>('rollback_stage', { p_stage: stage, p_job_no: jobNo, p_ts: ts });
/** Correct a Finished Goods lot that is not fully dispatched (migration 93): accepted quantity (QC rejection follows), notes, location. */
export const editFinishedGoods = (fgId: string, i: { accepted: number; rejectionReason: string; remarks: string; inspector: string; location: string }, ts?: string) =>
  call<null>('edit_finished_goods', { p_fg_id: fgId, p_accepted: i.accepted, p_rejection_reason: i.rejectionReason, p_remarks: i.remarks, p_inspector: i.inspector, p_location: i.location, p_ts: ts });

// ------------------------------------------------------------ job work ---
export interface JobWorkInput {
  productId: string;
  customer: string;
  challanNo: string;
  challanDate: string;
  itemDescription: string;
  receivedQty: number;
  receivedWeight?: number;
  materialSource: 'customer' | 'own';
  processes: { cutting: boolean; forging: boolean; trimming: boolean; heatTreatment: boolean };
  qcRequired: boolean;
  chargeBasis: 'none' | 'piece' | 'kg' | 'process';
  rate?: number;
  processRates?: Record<string, number>;
  dueDate?: string;
}

/** Receives a customer's parts: creates the job card at the first process that was ticked (supabase/migrations/26). */
export const createJobWork = (i: JobWorkInput, ts?: string) =>
  call<string>('create_job_work', {
    p_payload: {
      product_id: i.productId,
      customer: i.customer.trim(),
      challan_no: i.challanNo.trim(),
      challan_date: i.challanDate || null,
      item_description: i.itemDescription.trim(),
      received_qty: i.receivedQty,
      received_weight: i.receivedWeight ?? null,
      material_source: i.materialSource,
      processes: i.processes,
      qc_required: i.qcRequired,
      charge_basis: i.chargeBasis,
      rate: i.rate ?? null,
      process_rates: i.processRates ?? {},
      due_date: i.dueDate || null,
    },
    p_ts: ts,
  });
/** One line of a Job Work receipt: what came in, and the product its job card makes (migration 91). */
/** receivedQty may be left out when Cutting is ticked (migration 99): the database estimates it from the weight; receivedWeight is required */
export interface JobWorkLine { itemName: string; material: string; sizeMm?: number; productId: string; receivedQty?: number; receivedWeight?: number; bags?: number }
/** Receives a whole Job Work receipt — one job card per line, all or nothing (supabase/migrations/91). Returns the job numbers. */
export const receiveJobWork = (h: Omit<JobWorkInput, 'productId' | 'receivedQty' | 'receivedWeight' | 'itemDescription'>, lines: JobWorkLine[], ts?: string) =>
  call<string[]>('receive_job_work', {
    p_header: {
      customer: h.customer.trim(),
      challan_no: h.challanNo.trim(),
      challan_date: h.challanDate || null,
      material_source: h.materialSource,
      processes: h.processes,
      qc_required: h.qcRequired,
      charge_basis: h.chargeBasis,
      rate: h.rate ?? null,
      process_rates: h.processRates ?? {},
      due_date: h.dueDate || null,
    },
    p_lines: lines.map((l) => ({ item_name: l.itemName.trim(), material: l.material.trim(), size_mm: l.sizeMm ?? null, product_id: l.productId, received_qty: l.receivedQty ?? null, received_weight: l.receivedWeight ?? null, bags: l.bags ?? null })),
    p_ts: ts,
  });
/** Saves a Job Work receipt as WAITING — no job card yet; "Add to workflow" makes them (supabase/migrations/105). id = a receipt being changed. Returns the receipt number. */
export const saveJobWorkReceipt = (id: number | null, h: Omit<JobWorkInput, 'productId' | 'receivedQty' | 'receivedWeight' | 'itemDescription'>, lines: JobWorkLine[], user: string) =>
  call<string>('save_job_work_receipt', {
    p_id: id,
    p_header: {
      customer: h.customer.trim(),
      challan_no: h.challanNo.trim(),
      challan_date: h.challanDate || null,
      material_source: h.materialSource,
      processes: h.processes,
      qc_required: h.qcRequired,
      charge_basis: h.chargeBasis,
      rate: h.rate ?? null,
      process_rates: h.processRates ?? {},
      due_date: h.dueDate || null,
    },
    p_lines: lines.map((l) => ({ item_name: l.itemName.trim(), material: l.material.trim(), size_mm: l.sizeMm ?? null, product_id: l.productId, received_qty: l.receivedQty ?? null, received_weight: l.receivedWeight ?? null, bags: l.bags ?? null })),
    p_user: user,
  });
/** "Do Job Work" on a waiting receipt: the work to be done, QC, due date and charges are given now, and the job cards are made (supabase/migrations/106). Returns the job numbers. */
export const releaseJobWorkReceipt = (id: number, h: Omit<JobWorkInput, 'productId' | 'receivedQty' | 'receivedWeight' | 'itemDescription'>, lines: JobWorkLine[], user: string) =>
  call<string[]>('release_job_work_receipt', {
    p_id: id,
    p_header: {
      customer: h.customer.trim(),
      challan_no: h.challanNo.trim(),
      challan_date: h.challanDate || null,
      material_source: h.materialSource,
      processes: h.processes,
      qc_required: h.qcRequired,
      charge_basis: h.chargeBasis,
      rate: h.rate ?? null,
      process_rates: h.processRates ?? {},
      due_date: h.dueDate || null,
    },
    p_lines: lines.map((l) => ({ item_name: l.itemName.trim(), material: l.material.trim(), size_mm: l.sizeMm ?? null, product_id: l.productId, received_qty: l.receivedQty ?? null, received_weight: l.receivedWeight ?? null, bags: l.bags ?? null })),
    p_user: user,
  });
/** Edits the challan, description, weight, customer, due date and charges of a received batch (supabase/migrations/45). */
export const editJobWork = (jobNo: string, i: { customer: string; challanNo: string; challanDate: string; itemDescription: string; receivedWeight?: number; dueDate: string; chargeBasis: 'none' | 'piece' | 'kg' | 'process'; rate?: number; processRates?: Record<string, number> }, ts?: string) =>
  call<null>('edit_job_work', {
    p_job_no: jobNo,
    p_payload: {
      customer: i.customer.trim(),
      challan_no: i.challanNo.trim(),
      challan_date: i.challanDate || null,
      item_description: i.itemDescription.trim(),
      received_weight: i.receivedWeight ?? null,
      due_date: i.dueDate || null,
      charge_basis: i.chargeBasis,
      rate: i.rate ?? null,
      process_rates: i.processRates ?? {},
    },
    p_ts: ts,
  });
/** Raw lot adjustment: a stock-count difference, scrap, or a return to the supplier (supabase/migrations/61). */
export type RawAdjustKind = 'count_up' | 'count_down' | 'scrap' | 'supplier_return';
export const adjustRawStock = (lotId: string, kind: RawAdjustKind, qty: number, reason: string) => call<null>('adjust_raw_stock', { p_lot_id: lotId, p_kind: kind, p_qty: qty, p_reason: reason });
export type PartsAdjustKind = 'count_up' | 'count_down' | 'scrap';
/** Our stock of parts (Product Master → Stock): a count difference or scrap, with the reason. */
export const adjustSemiStock = (productId: string, stage: string, kind: PartsAdjustKind, qty: number, reason: string) =>
  call<null>('adjust_semi_stock', { p_product: productId, p_stage: stage, p_kind: kind, p_qty: qty, p_reason: reason });
/** Rejected pieces go back to our stock of parts, ready for the chosen process (then a new job card takes them). */
export const sendForRework = (jobNo: string, stage: string, qty: number, reason: string) => call<null>('send_for_rework', { p_job_no: jobNo, p_stage: stage, p_qty: qty, p_reason: reason });
/** Goods a customer sent back come into Finished Goods again. */
export const returnFinishedGoods = (fgId: string, qty: number, reason: string) => call<null>('return_finished_goods', { p_fg_id: fgId, p_qty: qty, p_reason: reason });
/** Replace the scrap / rejection bags of one job-work batch (migration 101); [] clears them. Returns the total KG. */
export const saveJobWorkScrap = (jobNo: string, bags: { heading: string; weight: number }[], ts?: string) =>
  call<number>('save_job_work_scrap', { p_job_no: jobNo, p_bags: bags.map((b) => ({ heading: b.heading, weight: b.weight })), p_ts: ts });
export const deleteJobWork =(jobNo: string, ts?: string) => call<null>('delete_job_work', { p_job_no: jobNo, p_ts: ts });
