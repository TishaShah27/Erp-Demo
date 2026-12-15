import { dbMessage, supabase } from '../db/client';
import type { Customer } from './types';

const fail = (e: { message: string } | null) => {
  if (e) throw new Error(/save_customer|save_dropdown_list|save_material|save_master_name|dropdown_lists|schema cache|does not exist/i.test(e.message) ? 'This is not set up in the database yet. Run migration 42 in the Supabase SQL editor.' : dbMessage(e as never));
};

export async function saveCustomer(id: number | null, c: Partial<Customer> & { name: string }): Promise<number> {
  const { data, error } = await supabase.rpc('save_customer', {
    p_id: id,
    p_payload: {
      name: c.name, code: c.code ?? '', contact: c.contact ?? '', phone: c.phone ?? '', email: c.email ?? '', address: c.address ?? '', city: c.city ?? '', state: c.state ?? '',
      gstin: c.gstin ?? '', payment_terms: c.paymentTerms ?? '', notes: c.notes ?? '', active: c.active ?? true,
    },
  });
  fail(error);
  return Number(data);
}

export async function saveOptionList(key: string, items: string[]) {
  fail((await supabase.rpc('save_dropdown_list', { p_key: key, p_items: items })).error);
}

export interface MaterialInput { old?: string; family: string; material: string; grade: string; density: number; defaultOd: number }
export async function saveMaterial(m: MaterialInput) {
  fail((await supabase.rpc('save_material', { p_old: m.old ?? null, p_family: m.family, p_material: m.material, p_grade: m.grade, p_density: m.density, p_default_od: m.defaultOd })).error);
}
/** Plant staff (Settings → Drop-down Lists → Plant Staff, migration 85): add / change a name, or remove it. */
const staffFail = (e: { message: string } | null) => {
  if (e) throw new Error(/save_staff|delete_staff|designation|schema cache|does not exist/i.test(e.message) ? 'The plant staff list is not set up in the database yet. Run migration 85 (85_plant_staff.sql) in the Supabase SQL editor.' : dbMessage(e as never));
};
export async function saveStaff(id: number | null, name: string, designation: string, active: boolean) {
  staffFail((await supabase.rpc('save_staff', { p_id: id, p_name: name, p_designation: designation, p_active: active })).error);
}
export async function deleteStaff(id: number) {
  staffFail((await supabase.rpc('delete_staff', { p_id: id })).error);
}
export async function deleteMaterial(name: string) {
  fail((await supabase.rpc('delete_material', { p_material: name })).error);
}

/** A machine with its own Machine No. (migration 113). */
export async function saveMachine(id: number | null, name: string, machineNo: string, stage: string, active: boolean) {
  fail((await supabase.rpc('save_machine', { p_id: id, p_name: name, p_machine_no: machineNo, p_stage: stage, p_active: active })).error);
}

export async function saveMasterName(kind: 'machine' | 'operator' | 'inspector', id: number | null, name: string, stage: string | null, active: boolean) {
  fail((await supabase.rpc('save_master_name', { p_kind: kind, p_id: id, p_name: name, p_stage: stage, p_active: active })).error);
}

/** Delete a customer (migration 95). The database refuses — with a message saying what uses it — while any document still points to it. */
export async function deleteCustomer(id: number): Promise<string> {
  const { data, error } = await supabase.rpc('delete_customer', { p_id: id });
  if (error) throw new Error(/delete_customer|schema cache|does not exist/i.test(error.message) ? 'Deleting customers is not set up in the database yet. Run migration 95 (95_delete_customer_supplier.sql) in the Supabase SQL editor.' : dbMessage(error));
  return String(data ?? '');
}
