import { useCallback, useEffect, useMemo, useState } from 'react';
import { dbMessage, supabase } from '../db/client';

/** NALCO's price circular: for each grade (IA10, IE07 …) the basic ex-works price per tonne from a date. */
export interface MetalPrice {
  id: number;
  grade: string;
  description: string;
  pricePerMt: number;
  effectiveDate: string;
  source: string;
  note: string;
  createdBy: string;
}
export interface PriceRow {
  grade: string;
  description: string;
  pricePerMt: number;
}

const notSetUp = (m: string) => /v_metal_prices|save_metal_prices|delete_metal_price|schema cache|does not exist|description/i.test(m);
const fail = (e: { message: string } | null) => {
  if (e) throw new Error(notSetUp(e.message) ? 'The metal prices are not set up in the database yet. Run migrations 75 and 76 in the Supabase SQL editor.' : dbMessage(e as never));
};

export async function fetchPrices(limit = 600): Promise<MetalPrice[]> {
  const { data, error } = await supabase.from('v_metal_prices').select('*').order('effective_date', { ascending: false }).order('grade').limit(limit);
  fail(error);
  return (data ?? []).map((r) => ({ id: Number(r.id), grade: r.grade as string, description: (r.description as string) ?? '', pricePerMt: Number(r.price_per_mt), effectiveDate: r.effective_date as string, source: (r.source as string) ?? '', note: (r.note as string) ?? '', createdBy: (r.created_by as string) ?? '' }));
}
export async function savePrices(effective: string, source: string, rows: PriceRow[], user: string): Promise<number> {
  const { data, error } = await supabase.rpc('save_metal_prices', { p_effective: effective, p_source: source, p_rows: rows.map((r) => ({ grade: r.grade, description: r.description, price_per_mt: r.pricePerMt })), p_user: user });
  fail(error);
  return Number(data);
}
export const deletePrice = async (id: number) => fail((await supabase.rpc('delete_metal_price', { p_id: id })).error);

/** the newest price of every grade, with the price it replaced; reloaded every 10 minutes while the Dashboard is open */
export function useMetalPrices() {
  const [items, setItems] = useState<MetalPrice[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    try {
      setItems(await fetchPrices());
      setError('');
    } catch (e) {
      setItems([]);
      setError(e instanceof Error ? e.message : String(e));
    }
    setLoaded(true);
  }, []);
  useEffect(() => {
    void reload();
    const t = window.setInterval(() => void reload(), 600_000);
    return () => window.clearInterval(t);
  }, [reload]);

  const view = useMemo(() => {
    // items are newest date first: the first row of a grade is its current price, the next one the price before
    const seen = new Map<string, { now: MetalPrice; before?: MetalPrice }>();
    for (const p of items) {
      const e = seen.get(p.grade);
      if (!e) seen.set(p.grade, { now: p });
      else if (!e.before) e.before = p;
    }
    const grades = [...seen.values()].sort((a, b) => a.now.grade.localeCompare(b.now.grade));
    const date = items[0]?.effectiveDate ?? '';
    return { grades, date };
  }, [items]);
  return { items, grades: view.grades, date: view.date, loaded, error, reload };
}

/** whole days between an ISO date and today (local) */
export function daysOld(iso: string): number {
  const t = new Date();
  const today = Date.parse(`${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}T00:00:00`);
  return Math.round((today - Date.parse(iso.slice(0, 10) + 'T00:00:00')) / 86400000);
}

/**
 * Reads the circular as it is copied from the PDF or Excel: one line per grade, like "11  ALUMINIUM INGOT  IE07  323650".
 * A line counts when it has a grade code (two letters and two digits) and a price (the last number of 5 or more digits);
 * the date comes from a "10.12.2026" anywhere in the text. Anything it cannot read is left out and counted, never guessed.
 */
export function parseCircular(text: string): { effective: string; rows: PriceRow[]; skipped: number } {
  const dm = /(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(text);
  const effective = dm ? `${dm[3]}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}` : '';
  const byGrade = new Map<string, PriceRow>();
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const code = /\b([A-Z]{2}\d{2})\b/.exec(line);
    const nums = [...line.replace(/(\d),(?=\d)/g, '$1') /* 3,23,650 and 323,650 are both 323650 */.matchAll(/\b\d{5,7}(?:\.\d+)?\b/g)].map((m) => Number(m[0])).filter((n) => n >= 50000 && n <= 2000000); // believable ₹ per tonne; anything else is left out and counted, never saved
    if (!code || !nums.length) {
      if (code || nums.length) skipped++; // half a row (a code without a price, or a price without a code)
      continue;
    }
    const before = line.slice(0, code.index).replace(/^\s*\d{1,3}[\s.)\t]+/, '').trim();
    const description = before ? before.charAt(0).toUpperCase() + before.slice(1).toLowerCase() : '';
    byGrade.set(code[1], { grade: code[1], description, pricePerMt: nums[nums.length - 1] });
  }
  return { effective, rows: [...byGrade.values()], skipped };
}
