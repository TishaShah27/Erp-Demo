// Packing list of a dispatch — printed in the company layout (logo header, ruled tables, signatures) and as an Excel form.
// Customer, vehicle, invoice and amount are left out for roles that may not see them.
import { canSee, colOk, currentUserName } from '../auth/access';
import { printHtml } from '../components/printHtml';
import { ROUTE_CARD_CSS } from '../components/routeCard';
import { FORM_FORMATS, downloadFormSheet } from '../export/xlsxSheet';
import { SALES_CSS, detailTable, dmy, esc, inr, party, type Pair } from '../sales/print';
import { dispatchGross, dispatchTare, getJob, getProduct } from '../store/engine';
import type { Dispatch, ERPState } from '../store/types';
import type { DispatchExtras } from './extras';

const bagNo = (d: Dispatch, n: number) => `${d.dispatchNo}/B${String(n).padStart(2, '0')}`;
const kg = (n: number) => n.toFixed(3);
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * The weights of a dispatch: Gross (what the bags weighed) − Empty Crates = Net Material Weight; Scrap is its own list, ADDED up per type and never subtracted.
 * A dispatch made with the old per-bag empty crate keeps showing its crate beside each bag.
 */
export function packSummary(d: Dispatch, x?: DispatchExtras) {
  const legacy = dispatchTare(d) > 0;
  const gross = legacy ? dispatchGross(d) : r3(d.bags.reduce((t, b) => t + b.weight, 0));
  const crates = { qty: x?.cratesQty ?? 0, weight: x?.cratesWeight ?? 0 };
  const types = new Map<string, { type: string; bags: number; weight: number }>();
  for (const s of x?.scrap ?? []) {
    const g = types.get(s.type) ?? { type: s.type, bags: 0, weight: 0 };
    g.bags += 1;
    g.weight = r3(g.weight + s.weight);
    types.set(s.type, g);
  }
  return { legacy, gross, crates, net: d.weight, scrap: [...types.values()], scrapTotal: r3([...types.values()].reduce((t, g) => t + g.weight, 0)) };
}

function pairs(s: ERPState, d: Dispatch, x?: DispatchExtras): Pair[] {
  const sm = packSummary(d, x);
  const job = getJob(s, d.jobNo);
  const p = getProduct(s, d.productId);
  return [
    ['Customer', party(d.customer || job.customer), true],
    ['Job No.', d.jobNo],
    ['Product', p.name],
    ['Part No.', p.code],
    ...(colOk('dispatch.vehicle') ? ([['Vehicle No.', d.vehicleNo], ['Driver', d.driver]] as Pair[]) : []),
    ...(canSee('invoices') && d.invoiceNo ? ([['Invoice No.', d.invoiceNo]] as Pair[]) : []),
    ['Total Nags', String(d.qty)],
    ...(sm.legacy
      ? ([['Gross Weight', `${kg(sm.gross)} KG`], ['Empty Crates / Bags', `${kg(dispatchTare(d))} KG`], ['Net Material Weight', `${kg(d.weight)} KG`]] as Pair[])
      : sm.crates.weight > 0
        ? ([['Gross Weight', `${kg(sm.gross)} KG`], ['Empty Crates', `${sm.crates.qty} · ${kg(sm.crates.weight)} KG`], ['Net Weight', `${kg(d.weight)} KG`]] as Pair[])
        : ([['Total Weight', `${kg(d.weight)} KG`]] as Pair[])),
    ...(sm.scrapTotal > 0 ? ([['Scrap Total', `${kg(sm.scrapTotal)} KG`]] as Pair[]) : []),
    ['Bags', String(d.bags.length)],
    ['Status', d.status],
  ];
}

export function packingListHtml(s: ERPState, d: Dispatch, x?: DispatchExtras) {
  const p = getProduct(s, d.productId);
  const sm = packSummary(d, x);
  const tare = sm.legacy;
  // with an empty crate / bag deducted, the scale reading and the crate are shown beside the NET weight
  const wCells = (b: { weight: number; tare?: number }) => (tare ? `<td>${kg(b.weight + (b.tare ?? 0))}</td><td>${kg(b.tare ?? 0)}</td>` : '') + `<td>${kg(b.weight)}</td>`;
  const rows = d.bags.map((b) => `<tr><td class="n">${b.no}</td><td>${esc(bagNo(d, b.no))}</td><td>${esc(p.name)}</td><td>${b.qty}</td>${wCells(b)}</tr>`).join('');
  return `<div class="rc sd pl">
  <table class="hd">
    <tr><td style="width:34%"><div class="brand"><img class="logo-img" src="/everest-logo.png" alt="Everest Auto Forge"/></div></td>
        <td class="ttl">PACKING LIST</td>
        <td class="fm" style="width:24%">Form No. : ${FORM_FORMATS.packingList.formNo}<br/>Rev. No. &amp; Date : ${FORM_FORMATS.packingList.revision}</td></tr>
  </table>
  <table class="no"><tr><td class="l" style="width:50%">Dispatch No. &nbsp;<span class="v">${esc(d.dispatchNo)}</span></td><td class="l" style="text-align:right">Date : <span class="v">${dmy(d.date)}</span></td></tr></table>
  ${detailTable(pairs(s, d, x))}
  <table class="pt">
    <tr><th style="width:50px">Sr.</th><th>Bag No.</th><th>Product</th><th>Qty (nags)</th>${tare ? '<th>Gross (KG)</th><th>Crate / Bag (KG)</th><th>Net Weight (KG)</th>' : '<th>Gross Weight (KG)</th>'}</tr>
    ${rows}
    <tr class="tot"><td colspan="3" style="text-align:right">Total</td><td>${d.qty}</td>${tare ? wCells({ weight: d.weight, tare: dispatchTare(d) }) : `<td>${kg(sm.gross)}</td>`}</tr>
  </table>
  ${!tare && sm.crates.weight > 0 ? `<table class="pt"><tr><th>Empty Crates</th><th>Qty (nags)</th><th>Weight (KG)</th></tr>${(x?.crates ?? []).map((c, i) => `<tr><td>Crate ${i + 1}</td><td>${c.qty}</td><td>${kg(c.weight)}</td></tr>`).join('')}<tr class="tot"><td style="text-align:right">Total Empty Crates</td><td>${sm.crates.qty}</td><td>${kg(sm.crates.weight)}</td></tr><tr class="tot"><td colspan="2" style="text-align:right">Net Weight (Gross − Empty Crates)</td><td>${kg(sm.net)}</td></tr></table>` : ''}
  ${sm.scrapTotal > 0 ? `<table class="pt"><tr><th>Scrap type</th><th>Bags</th><th>Weight (KG)</th></tr>${sm.scrap.map((g) => `<tr><td>${esc(g.type)}</td><td>${g.bags}</td><td>${kg(g.weight)}</td></tr>`).join('')}<tr class="tot"><td colspan="2" style="text-align:right">Scrap Total</td><td>${kg(sm.scrapTotal)}</td></tr></table>` : ''}
  ${canSee('sales_rates') && d.salesRate ? `<table class="pt"><tr class="tot"><td class="l" style="text-align:left">Invoice value : <b>${inr(d.qty * d.salesRate)}</b></td></tr></table>` : ''}
  <table class="rem"><tr><td class="l">Remarks : <span class="v" style="font-weight:600;font-size:13px"></span></td></tr></table>
  <table class="sign"><tr><td>Packed By:<small>Signature &amp; date</small></td><td>Checked By: ${esc(currentUserName())}<small>Signature &amp; date</small></td><td>Received By:<small>Signature &amp; date</small></td></tr></table>
  <div class="foot"><span>Everest Auto Forge Pvt. Ltd.</span><span>${esc(d.dispatchNo)} · printed ${dmy(new Date().toISOString())}</span></div>
</div>`;
}

// equal signature boxes, and a compact remarks / signature area so the whole list stays on one page
const PACKING_CSS = `.pl .sign{table-layout:fixed;width:100%}.pl .sign td{width:33.33%!important;height:62px!important}.pl .rem td{height:56px!important}`;

export const printPackingList = (s: ERPState, d: Dispatch, x?: DispatchExtras) => printHtml(`Packing List ${d.dispatchNo}`, packingListHtml(s, d, x), ROUTE_CARD_CSS + SALES_CSS + PACKING_CSS);

export async function exportPackingListXlsx(s: ERPState, d: Dispatch, user: string, x?: DispatchExtras) {
  const p = getProduct(s, d.productId);
  const job = getJob(s, d.jobNo);
  const sm = packSummary(d, x);
  const tare = sm.legacy;
  const w3 = (b: { weight: number; tare?: number }) => (tare ? [r3(b.weight + (b.tare ?? 0)), r3(b.tare ?? 0), r3(b.weight)] : [r3(b.weight)]);
  await downloadFormSheet({
    filename: `Packing-List-${d.dispatchNo}`,
    sheet: d.dispatchNo,
    form: FORM_FORMATS.packingList,
    title: 'Packing List',
    info: [
      [`Dispatch No :- ${d.dispatchNo}`, `Date :- ${dmy(d.date)}`, `Job No :- ${d.jobNo}`],
      [`Customer :- ${canSee('party_names') ? d.customer || job.customer || '' : ''}`, `Product :- ${p.name}`, `Part No :- ${p.code}`],
      ...(colOk('dispatch.vehicle') ? [[`Vehicle No :- ${d.vehicleNo || ''}`, `Driver :- ${d.driver || ''}`, ...(canSee('invoices') ? [`Invoice No :- ${d.invoiceNo || ''}`] : [])]] : []),
    ],
    widths: tare ? [8, 20, 28, 14, 14, 14, 14] : [8, 22, 34, 16, 16],
    blocks: [
      {
        headers: ['Sr. No.', 'Bag No.', 'Product', 'Qty (nags)', ...(tare ? ['Gross (KG)', 'Crate / Bag (KG)', 'Net Weight (KG)'] : ['Gross Weight (KG)'])],
        align: ['center', 'left', 'left', 'right', 'right', ...(tare ? (['right', 'right'] as const) : [])],
        rows: [
          ...d.bags.map((b) => ({ cells: [b.no, bagNo(d, b.no), p.name, b.qty, ...w3(b)] })),
          { cells: ['', '', 'Total', d.qty, ...(tare ? w3({ weight: d.weight, tare: dispatchTare(d) }) : [sm.gross])], bold: true },
        ],
      },
      ...(!tare && sm.crates.weight > 0
        ? [{
            heading: 'Empty Crates',
            headers: ['Sr. No.', '', 'Crate', 'Qty (nags)', 'Weight (KG)'],
            align: ['center', 'left', 'left', 'right', 'right'] as ('left' | 'center' | 'right')[],
            rows: [
              ...(x?.crates ?? []).map((c, i) => ({ cells: [i + 1, '', `Crate ${i + 1}`, c.qty, r3(c.weight)] })),
              { cells: ['', '', 'Total Empty Crates', sm.crates.qty, r3(sm.crates.weight)], bold: true },
              { cells: ['', '', 'Net Weight (Gross − Empty Crates)', '', r3(sm.net)], bold: true },
            ],
          }]
        : []),
      ...(sm.scrapTotal > 0
        ? [{
            heading: 'Scrap',
            headers: ['Sr. No.', '', 'Scrap type', 'Bags', 'Weight (KG)'],
            align: ['center', 'left', 'left', 'right', 'right'] as ('left' | 'center' | 'right')[],
            rows: [
              ...sm.scrap.map((g, i) => ({ cells: [i + 1, '', g.type, g.bags, g.weight] })),
              { cells: ['', '', 'Scrap Total', sm.scrap.reduce((t, g) => t + g.bags, 0), sm.scrapTotal], bold: true },
            ],
          }]
        : []),
    ],
    checkedBy: user,
  });
}
