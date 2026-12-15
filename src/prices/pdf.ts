// Reads the text of a PDF in the browser (the circular is uploaded as a file and nothing leaves the computer). The reader is loaded only when a
// PDF is chosen, so the rest of the app does not carry it. The text goes through the same reader as pasted text (parseCircular) and is shown
// for checking before anything is saved.

export interface TextBit {
  str: string;
  x: number;
  y: number;
  w: number;
}

/** puts the pieces of text of one page back into lines: pieces at the same height are one line, in left-to-right order, a wide gap becomes a tab */
export function linesFromBits(bits: TextBit[]): string {
  const rows: { y: number; bits: TextBit[] }[] = [];
  for (const b of bits) {
    if (!b.str.trim()) continue;
    const row = rows.find((r) => Math.abs(r.y - b.y) <= 3);
    if (row) row.bits.push(b);
    else rows.push({ y: b.y, bits: [b] });
  }
  rows.sort((a, b) => b.y - a.y); // the top of a page has the biggest y
  return rows
    .map((r) => {
      r.bits.sort((a, b) => a.x - b.x);
      let out = '';
      let end = -Infinity;
      for (const b of r.bits) {
        out += (out ? (b.x - end > 6 ? '\t' : ' ') : '') + b.str.trim();
        end = b.x + b.w;
      }
      return out;
    })
    .join('\n');
}

export const MAX_PDF_BYTES = 10 * 1024 * 1024;

export async function pdfToText(file: File): Promise<string> {
  if (file.size > MAX_PDF_BYTES) throw new Error('That PDF is larger than 10 MB. Choose the circular itself, not a bundle of papers.');
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages: string[] = [];
  for (let n = 1; n <= Math.min(doc.numPages, 20); n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    const bits: TextBit[] = [];
    for (const it of content.items) {
      if ('str' in it) bits.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width });
    }
    pages.push(linesFromBits(bits));
  }
  const text = pages.join('\n');
  if (!text.trim()) throw new Error('This PDF has no readable text (it may be a scan or a picture). Paste the table instead, or use the text version of the circular.');
  return text;
}
