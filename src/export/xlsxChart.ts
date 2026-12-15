// A NATIVE Excel chart: written into the .xlsx as a real chart object whose series point at cells of the sheet (the Time and Temperature
// columns), so it can be edited in Excel and follows the cells when they are changed. The Excel writer used for the sheets can only place
// pictures, so the chart parts are added to the file afterwards (a chart part, a drawing anchor, its relationships and content types).
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

export interface NativeChart {
  /** which table of the sheet holds the data (index in `blocks`) */
  block: number;
  /** the columns (0-based, in that table) with the X values (time) and the Y values (temperature) */
  xCol: number;
  yCol: number;
  type: 'scatter' | 'smooth' | 'area' | 'bar';
  title: string;
  xTitle: string;
  yTitle: string;
}

export interface ChartData extends NativeChart {
  sheetName: string;
  /** 1-based sheet rows of the first and last data row */
  firstRow: number;
  lastRow: number;
  /** the values, for the chart's cache (Excel draws from the cells; the cache is for viewers that do not recalculate) */
  xs: number[];
  ys: number[];
  /** how many sheet columns wide the chart is */
  columns: number;
  /** the 1-based sheet row the chart's top edge sits on */
  atRow: number;
}

const colLetter = (n: number) => {
  let s = '';
  for (let c = n + 1; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s;
  return s;
};
const xml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const NS_C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_XDR = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';

const range = (sheet: string, col: number, a: number, b: number) => `'${sheet.replace(/'/g, "''")}'!$${colLetter(col)}$${a}:$${colLetter(col)}$${b}`;
const cache = (v: number[]) => `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${v.length}"/>${v.map((x, i) => `<c:pt idx="${i}"><c:v>${x}</c:v></c:pt>`).join('')}</c:numCache>`;
const numRef = (f: string, v: number[]) => `<c:numRef><c:f>${xml(f)}</c:f>${cache(v)}</c:numRef>`;
const title = (t: string, size = 1100) => `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size}" b="1"/></a:pPr><a:r><a:rPr lang="en-IN" sz="${size}" b="1"/><a:t>${xml(t)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
const line = '<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="2563EB"/></a:solidFill><a:round/></a:ln></c:spPr>';

export function chartXml(d: ChartData): string {
  const xf = range(d.sheetName, d.xCol, d.firstRow, d.lastRow);
  const yf = range(d.sheetName, d.yCol, d.firstRow, d.lastRow);
  const name = `<c:tx><c:v>${xml(d.yTitle)}</c:v></c:tx>`;
  const grid = '<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>';
  let plot: string;
  if (d.type === 'area' || d.type === 'bar') {
    const ser = `<c:ser><c:idx val="0"/><c:order val="0"/>${name}<c:spPr><a:solidFill><a:srgbClr val="2563EB"><a:alpha val="${d.type === 'area' ? 55000 : 90000}"/></a:srgbClr></a:solidFill></c:spPr>${d.type === 'bar' ? '<c:invertIfNegative val="0"/>' : ''}<c:cat>${numRef(xf, d.xs)}</c:cat><c:val>${numRef(yf, d.ys)}</c:val></c:ser>`;
    plot =
      (d.type === 'area'
        ? `<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}<c:axId val="50010"/><c:axId val="50020"/></c:areaChart>`
        : `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${ser}<c:gapWidth val="60"/><c:axId val="50010"/><c:axId val="50020"/></c:barChart>`) +
      `<c:catAx><c:axId val="50010"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>${title(d.xTitle, 1000)}<c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="50020"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>` +
      `<c:valAx><c:axId val="50020"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/>${grid}${title(d.yTitle, 1000)}<c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="50010"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  } else {
    // time against temperature: a scatter chart with lines, so a gap between two readings is drawn to scale
    const ser = `<c:ser><c:idx val="0"/><c:order val="0"/>${name}${line}<c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr><a:solidFill><a:srgbClr val="2563EB"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:marker><c:xVal>${numRef(xf, d.xs)}</c:xVal><c:yVal>${numRef(yf, d.ys)}</c:yVal><c:smooth val="${d.type === 'smooth' ? 1 : 0}"/></c:ser>`;
    plot =
      `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${ser}<c:axId val="50010"/><c:axId val="50020"/></c:scatterChart>` +
      `<c:valAx><c:axId val="50010"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>${grid}${title(d.xTitle, 1000)}<c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="50020"/><c:crosses val="autoZero"/><c:crossBetween val="midCat"/></c:valAx>` +
      `<c:valAx><c:axId val="50020"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/>${grid}${title(d.yTitle, 1000)}<c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="50010"/><c:crosses val="autoZero"/><c:crossBetween val="midCat"/></c:valAx>`;
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="${NS_C}" xmlns:a="${NS_A}" xmlns:r="${NS_R}"><c:roundedCorners val="0"/><c:chart>${title(d.title, 1200)}<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>${plot}</c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="BFBFBF"/></a:solidFill></a:ln></c:spPr></c:chartSpace>`;
}

const anchor = (d: ChartData, rid: string, id: number) =>
  `<xdr:twoCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${d.atRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${d.columns}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${d.atRow + 22}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>` +
  `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${id}" name="Chart ${id}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>` +
  `<a:graphic><a:graphicData uri="${NS_C}"><c:chart xmlns:c="${NS_C}" xmlns:r="${NS_R}" r:id="${rid}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;

const REL_CHART = `${NS_R}/chart`;
const REL_DRAWING = `${NS_R}/drawing`;

/** adds the chart to the first sheet of the .xlsx (a file written by the Excel writer) */
export function addNativeChart(xlsx: Uint8Array, d: ChartData): Uint8Array {
  const files = unzipSync(xlsx);
  const sheetPath = 'xl/worksheets/sheet1.xml';
  const sheetRels = 'xl/worksheets/_rels/sheet1.xml.rels';
  const types = '[Content_Types].xml';
  if (!files[sheetPath] || !files[types]) throw new Error('The sheet could not be read to add the chart.');

  files['xl/charts/chart1.xml'] = strToU8(chartXml(d));

  let drawingPath = '';
  let sheet = strFromU8(files[sheetPath]);
  const rels = files[sheetRels] ? strFromU8(files[sheetRels]) : '';
  const dm = /<drawing[^>]*r:id="([^"]+)"/.exec(sheet);
  if (dm) {
    // the sheet already has a drawing (the logo): the chart is one more anchor in it
    const rm = new RegExp(`<Relationship[^>]*Id="${dm[1]}"[^>]*Target="([^"]+)"|<Relationship[^>]*Target="([^"]+)"[^>]*Id="${dm[1]}"`).exec(rels);
    const target = rm?.[1] ?? rm?.[2];
    if (!target) throw new Error('The sheet drawing could not be found.');
    drawingPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\.\//, '')}`;
  } else {
    drawingPath = 'xl/drawings/drawing1.xml';
    files[drawingPath] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="${NS_XDR}" xmlns:a="${NS_A}"></xdr:wsDr>`);
    files[sheetRels] = strToU8(
      files[sheetRels]
        ? strFromU8(files[sheetRels]).replace('</Relationships>', `<Relationship Id="rIdDrw1" Type="${REL_DRAWING}" Target="../drawings/drawing1.xml"/></Relationships>`)
        : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdDrw1" Type="${REL_DRAWING}" Target="../drawings/drawing1.xml"/></Relationships>`,
    );
    sheet = sheet.includes('xmlns:r=') ? sheet : sheet.replace(/<worksheet /, `<worksheet xmlns:r="${NS_R}" `);
    sheet = sheet.replace('</worksheet>', '<drawing r:id="rIdDrw1"/></worksheet>');
    files[sheetPath] = strToU8(sheet);
    files[types] = strToU8(strFromU8(files[types]).replace('</Types>', '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>'));
  }

  // the drawing: one more anchor + the relationship to the chart part
  const drawRels = drawingPath.replace('drawings/', 'drawings/_rels/') + '.rels';
  let drawing = strFromU8(files[drawingPath]);
  if (!/xmlns:a=/.test(drawing.slice(0, 400))) drawing = drawing.replace(/<xdr:wsDr /, `<xdr:wsDr xmlns:a="${NS_A}" `);
  drawing = drawing.replace('</xdr:wsDr>', `${anchor(d, 'rIdChart1', 4242)}</xdr:wsDr>`);
  files[drawingPath] = strToU8(drawing);
  const rel = `<Relationship Id="rIdChart1" Type="${REL_CHART}" Target="../charts/chart1.xml"/>`;
  files[drawRels] = strToU8(
    files[drawRels]
      ? strFromU8(files[drawRels]).replace('</Relationships>', `${rel}</Relationships>`)
      : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel}</Relationships>`,
  );
  files[types] = strToU8(strFromU8(files[types]).replace('</Types>', '<Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>'));
  return zipSync(files);
}
