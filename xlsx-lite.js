/*
 * xlsx-lite — a tiny, dependency-free .xlsx writer for DPD Log.
 * Builds a real Office Open XML workbook (styles, formulas, frozen header,
 * merged title) and zips it in the browser. No network needed.
 */
(function (global) {
  'use strict';

  const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const enc = new TextEncoder();

  /* ---------- zip (store, no compression) ---------- */
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function zip(files) {
    const now = new Date();
    const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
    const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const parts = [];
    const central = [];
    let offset = 0;

    for (const f of files) {
      const name = enc.encode(f.name);
      const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
      const crc = crc32(data);

      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true);
      lh.setUint16(4, 20, true);
      lh.setUint16(6, 0x0800, true); // UTF-8 names
      lh.setUint16(8, 0, true); // stored
      lh.setUint16(10, dosTime, true);
      lh.setUint16(12, dosDate, true);
      lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true);
      lh.setUint32(22, data.length, true);
      lh.setUint16(26, name.length, true);
      lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), name, data);

      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true);
      ch.setUint16(4, 20, true);
      ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true);
      ch.setUint16(10, 0, true);
      ch.setUint16(12, dosTime, true);
      ch.setUint16(14, dosDate, true);
      ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true);
      ch.setUint32(24, data.length, true);
      ch.setUint16(28, name.length, true);
      ch.setUint16(30, 0, true);
      ch.setUint16(32, 0, true);
      ch.setUint16(34, 0, true);
      ch.setUint16(36, 0, true);
      ch.setUint32(38, 0, true);
      ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);

      offset += 30 + name.length + data.length;
    }

    const cdSize = central.reduce((s, a) => s + a.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(4, 0, true);
    end.setUint16(6, 0, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, offset, true);
    end.setUint16(20, 0, true);

    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: MIME });
  }

  /* ---------- styles ---------- */
  const FONT = (o = {}) =>
    `<font>${o.b ? '<b/>' : ''}<sz val="${o.sz || 11}"/><color rgb="${o.color || 'FF1C1C1E'}"/><name val="Calibri"/><family val="2"/></font>`;
  const FONTS = [
    FONT(), // 0 normal
    FONT({ b: 1 }), // 1 bold
    FONT({ b: 1, sz: 16, color: 'FFFFFFFF' }), // 2 title
    FONT({ b: 1, color: 'FFFFFFFF' }), // 3 header
    FONT({ sz: 10, color: 'FF6E6E73' }), // 4 subtitle
    FONT({ b: 1, sz: 14 }), // 5 big
  ];
  const SOLID = rgb => `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;
  const FILLS = [
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
    SOLID('FFDC0032'), // 2 header red
    SOLID('FFF2F2F7'), // 3 totals grey
    SOLID('FF1C1C1E'), // 4 title dark
  ];
  const BORDERS = [
    '<border><left/><right/><top/><bottom/><diagonal/></border>',
    '<border><left/><right/><top/><bottom style="thin"><color rgb="FFE5E5EA"/></bottom><diagonal/></border>',
    '<border><left/><right/><top style="medium"><color rgb="FF1C1C1E"/></top><bottom style="medium"><color rgb="FF1C1C1E"/></bottom><diagonal/></border>',
  ];
  const NUMFMTS = [
    [164, 'dd/mm/yyyy'],
    [165, '[$£-809]#,##0.00'],
    [166, '[$£-809]0.00##'],
  ];
  const A_LEFT = '<alignment horizontal="left" vertical="center"/>';
  const A_CENTER = '<alignment horizontal="center" vertical="center"/>';
  const A_VCENTER = '<alignment vertical="center"/>';
  const A_TITLE = '<alignment vertical="center" indent="1"/>';
  const A_HEAD = '<alignment horizontal="center" vertical="center" wrapText="1"/>';

  // Named cell styles -> xf definition. Order fixes the style index.
  const STYLE_DEFS = {
    normal: {},
    title: { font: 2, fill: 4, align: A_TITLE },
    subtitle: { font: 4, align: A_TITLE },
    header: { font: 3, fill: 2, align: A_HEAD },
    date: { fmt: 164, border: 1, align: A_LEFT },
    text: { border: 1, align: A_VCENTER },
    center: { border: 1, align: A_CENTER },
    int: { fmt: 3, border: 1, align: A_CENTER },
    rate: { fmt: 166, font: 4, border: 1, align: A_CENTER },
    money: { fmt: 165, border: 1, align: A_VCENTER },
    moneyBold: { fmt: 165, font: 1, border: 1, align: A_VCENTER },
    totLabel: { font: 1, fill: 3, border: 2, align: A_VCENTER },
    totInt: { fmt: 3, font: 1, fill: 3, border: 2, align: A_CENTER },
    totMoney: { fmt: 165, font: 1, fill: 3, border: 2, align: A_VCENTER },
    totBlank: { fill: 3, border: 2 },
    label: { font: 1, align: A_VCENTER },
    value: { align: A_LEFT },
    valueInt: { fmt: 3, align: A_LEFT },
    valueMoney: { fmt: 165, align: A_LEFT },
    bigLabel: { font: 5, align: A_VCENTER },
    bigMoney: { fmt: 165, font: 5, align: A_LEFT },
  };
  const STYLE_INDEX = {};
  Object.keys(STYLE_DEFS).forEach((k, i) => (STYLE_INDEX[k] = i));

  function stylesXml() {
    const xfs = Object.values(STYLE_DEFS).map(d => {
      const a =
        `<xf numFmtId="${d.fmt || 0}" fontId="${d.font || 0}" fillId="${d.fill || 0}" borderId="${d.border || 0}" xfId="0"` +
        (d.fmt ? ' applyNumberFormat="1"' : '') +
        (d.font ? ' applyFont="1"' : '') +
        (d.fill ? ' applyFill="1"' : '') +
        (d.border ? ' applyBorder="1"' : '');
      return d.align ? `${a} applyAlignment="1">${d.align}</xf>` : `${a}/>`;
    });
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      `<numFmts count="${NUMFMTS.length}">${NUMFMTS.map(([id, code]) => `<numFmt numFmtId="${id}" formatCode="${esc(code)}"/>`).join('')}</numFmts>` +
      `<fonts count="${FONTS.length}">${FONTS.join('')}</fonts>` +
      `<fills count="${FILLS.length}">${FILLS.join('')}</fills>` +
      `<borders count="${BORDERS.length}">${BORDERS.join('')}</borders>` +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>` +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>'
    );
  }

  /* ---------- sheets ---------- */
  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  }

  function colName(i) {
    let s = '';
    i += 1;
    while (i > 0) {
      const m = (i - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      i = Math.floor((i - 1) / 26);
    }
    return s;
  }

  function cellXml(cell, ref) {
    if (cell === null || cell === undefined) return '';
    if (typeof cell !== 'object') cell = { v: cell };
    const s = cell.s ? ` s="${STYLE_INDEX[cell.s] ?? 0}"` : '';
    if (cell.f) {
      const v = typeof cell.v === 'number' && Number.isFinite(cell.v) ? `<v>${cell.v}</v>` : '';
      return `<c r="${ref}"${s}><f>${esc(cell.f)}</f>${v}</c>`;
    }
    if (typeof cell.v === 'number' && Number.isFinite(cell.v)) return `<c r="${ref}"${s}><v>${cell.v}</v></c>`;
    if (cell.v !== undefined && cell.v !== null && cell.v !== '')
      return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(cell.v)}</t></is></c>`;
    return s ? `<c r="${ref}"${s}/>` : '';
  }

  function sheetXml(sheet, first) {
    const rows = sheet.rows
      .map((row, ri) => {
        const r = ri + 1;
        const cells = (row.cells || []).map((c, ci) => cellXml(c, colName(ci) + r)).join('');
        const ht = row.h ? ` ht="${row.h}" customHeight="1"` : '';
        return `<row r="${r}"${ht}>${cells}</row>`;
      })
      .join('');
    const f = sheet.freeze;
    const pane = f
      ? `<pane ySplit="${f}" topLeftCell="A${f + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${f + 1}" sqref="A${f + 1}"/>`
      : '';
    const cols = (sheet.cols || []).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
    const merges = (sheet.merges || []).length
      ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map(m => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`
      : '';
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
      `<sheetViews><sheetView workbookViewId="0" showGridLines="0"${first ? ' tabSelected="1"' : ''}>${pane}</sheetView></sheetViews>` +
      '<sheetFormatPr defaultRowHeight="15"/>' +
      (cols ? `<cols>${cols}</cols>` : '') +
      `<sheetData>${rows}</sheetData>` +
      merges +
      '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>' +
      `<pageSetup paperSize="9" orientation="${sheet.landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>` +
      '</worksheet>'
    );
  }

  function safeSheetName(n, i) {
    const s = String(n || `Sheet${i + 1}`).replace(/[\[\]:*?/\\]/g, ' ').slice(0, 31).trim();
    return s || `Sheet${i + 1}`;
  }

  /**
   * build([{ name, cols:[widths], rows:[{h, cells:[...]}], merges:['A1:L1'], freeze: n, landscape }], { title, author })
   * cell: number | string | { v, s: styleName, f: formula }
   */
  function build(sheets, meta = {}) {
    const stamp = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    const files = [];
    files.push({
      name: '[Content_Types].xml',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        sheets
          .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
          .join('') +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
        '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
        '</Types>',
    });
    files.push({
      name: '_rels/.rels',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
        '</Relationships>',
    });
    files.push({
      name: 'docProps/core.xml',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
        `<dc:title>${esc(meta.title || 'Report')}</dc:title>` +
        `<dc:creator>${esc(meta.author || 'DPD Log')}</dc:creator>` +
        `<dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created>` +
        `<dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified>` +
        '</cp:coreProperties>',
    });
    files.push({
      name: 'docProps/app.xml',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>DPD Log</Application></Properties>',
    });
    files.push({
      name: 'xl/workbook.xml',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="14000"/></bookViews>' +
        `<sheets>${sheets.map((s, i) => `<sheet name="${esc(safeSheetName(s.name, i))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>` +
        definedNames(sheets) +
        '<calcPr calcId="191029" fullCalcOnLoad="1"/>' +
        '</workbook>',
    });
    files.push({
      name: 'xl/_rels/workbook.xml.rels',
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets
          .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
          .join('') +
        `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        '</Relationships>',
    });
    files.push({ name: 'xl/styles.xml', data: stylesXml() });
    sheets.forEach((s, i) => files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s, i === 0) }));
    return zip(files);
  }

  // Repeat header rows on every printed page.
  function definedNames(sheets) {
    const names = sheets
      .map((s, i) => (s.printTitles ? `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${esc(safeSheetName(s.name, i).replace(/'/g, "''"))}'!${s.printTitles}</definedName>` : ''))
      .join('');
    return names ? `<definedNames>${names}</definedNames>` : '';
  }

  /** Excel serial number for a YYYY-MM-DD date. */
  function serial(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000);
  }

  global.XLSXLite = { build, serial, colName, MIME };
})(typeof window !== 'undefined' ? window : globalThis);
