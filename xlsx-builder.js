/**
 * Zero-dependency pure-JS OOXML (.xlsx) generator for 시간외 근무 및 명령부.
 * Generates 12 monthly sheets (1월~12월) matching the exact Google Sheets template layout,
 * with merged cells, borders, fonts, underlines, print setup, and numeric/formula totals.
 */
(function (global) {
  "use strict";

  // Precomputed CRC32 table for valid ZIP archives
  const CRC_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    CRC_TABLE[i] = c >>> 0;
  }

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function utf8Bytes(str) {
    return new TextEncoder().encode(str);
  }

  function writeU16(buf, offset, val) {
    buf[offset] = val & 0xff;
    buf[offset + 1] = (val >>> 8) & 0xff;
  }

  function writeU32(buf, offset, val) {
    buf[offset] = val & 0xff;
    buf[offset + 1] = (val >>> 8) & 0xff;
    buf[offset + 2] = (val >>> 16) & 0xff;
    buf[offset + 3] = (val >>> 24) & 0xff;
  }

  function createZip(files) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const file of files) {
      const nameBytes = utf8Bytes(file.name);
      const dataBytes = typeof file.content === "string" ? utf8Bytes(file.content) : file.content;
      const crc = crc32(dataBytes);
      const size = dataBytes.length;

      // Local file header (30 bytes + name)
      const localHeader = new Uint8Array(30 + nameBytes.length);
      writeU32(localHeader, 0, 0x04034b50);
      writeU16(localHeader, 4, 20); // version needed
      writeU16(localHeader, 6, 0x0800); // UTF-8 flag
      writeU16(localHeader, 8, 0); // compression: STORE
      writeU16(localHeader, 10, 0);
      writeU16(localHeader, 12, 0x5421);
      writeU32(localHeader, 14, crc);
      writeU32(localHeader, 18, size);
      writeU32(localHeader, 22, size);
      writeU16(localHeader, 26, nameBytes.length);
      writeU16(localHeader, 28, 0);
      localHeader.set(nameBytes, 30);

      localParts.push(localHeader, dataBytes);

      // Central directory header (46 bytes + name)
      const centralHeader = new Uint8Array(46 + nameBytes.length);
      writeU32(centralHeader, 0, 0x02014b50);
      writeU16(centralHeader, 4, 20);
      writeU16(centralHeader, 6, 20);
      writeU16(centralHeader, 8, 0x0800);
      writeU16(centralHeader, 10, 0);
      writeU16(centralHeader, 12, 0);
      writeU16(centralHeader, 14, 0x5421);
      writeU32(centralHeader, 16, crc);
      writeU32(centralHeader, 20, size);
      writeU32(centralHeader, 24, size);
      writeU16(centralHeader, 28, nameBytes.length);
      writeU16(centralHeader, 30, 0);
      writeU16(centralHeader, 32, 0);
      writeU16(centralHeader, 34, 0);
      writeU16(centralHeader, 36, 0);
      writeU32(centralHeader, 38, 0);
      writeU32(centralHeader, 42, offset);
      centralHeader.set(nameBytes, 46);

      centralParts.push(centralHeader);
      offset += localHeader.length + dataBytes.length;
    }

    const centralOffset = offset;
    let centralSize = 0;
    for (const p of centralParts) centralSize += p.length;

    const endRecord = new Uint8Array(22);
    writeU32(endRecord, 0, 0x06054b50);
    writeU16(endRecord, 4, 0);
    writeU16(endRecord, 6, 0);
    writeU16(endRecord, 8, files.length);
    writeU16(endRecord, 10, files.length);
    writeU32(endRecord, 12, centralSize);
    writeU32(endRecord, 16, centralOffset);
    writeU16(endRecord, 20, 0);

    const totalLen = offset + centralSize + endRecord.length;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const p of localParts) {
      out.set(p, pos);
      pos += p.length;
    }
    for (const p of centralParts) {
      out.set(p, pos);
      pos += p.length;
    }
    out.set(endRecord, pos);
    return out;
  }

  function escapeXml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function colLetter(idx) {
    return String.fromCharCode(65 + idx); // A..K (0..10)
  }

  function cellInline(ref, value, styleId) {
    const s = styleId != null ? ` s="${styleId}"` : "";
    if (value === "" || value == null) {
      return `<c r="${ref}"${s}/>`;
    }
    return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
  }

  function cellNum(ref, num, styleId) {
    const s = styleId != null ? ` s="${styleId}"` : "";
    return `<c r="${ref}"${s}><v>${num}</v></c>`;
  }

  function cellFormula(ref, formula, cachedNum, styleId) {
    const s = styleId != null ? ` s="${styleId}"` : "";
    return `<c r="${ref}"${s}><f>${escapeXml(formula)}</f><v>${cachedNum}</v></c>`;
  }

  /**
   * Style IDs in xl/styles.xml:
   * 0: default
   * 1: Title (bold 20pt underline, center)
   * 2: Employee line (11pt, right bottom)
   * 3: Header cell (9pt bold, thin border, center wrap)
   * 4: Data cell center (8.5pt, thin border, center)
   * 5: Data cell left (8.5pt, thin border, left wrap)
   * 6: Data cell stamp (8pt bold red, thin border, center)
   * 7: Sum label (9.5pt bold, thin border, center)
   * 8: Sum value (9.5pt bold, thin border, center, 0.##)
   * 9: Total bar (11pt bold underline, top medium + bottom medium + left/right thin, center)
   */
  function buildStylesXml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="0.##&quot;시간&quot;"/>
  </numFmts>
  <fonts count="7">
    <font><sz val="10"/><name val="Malgun Gothic"/></font>
    <font><b/><u/><sz val="20"/><name val="Malgun Gothic"/></font>
    <font><sz val="11"/><name val="Malgun Gothic"/></font>
    <font><b/><sz val="9"/><name val="Malgun Gothic"/></font>
    <font><sz val="8.5"/><name val="Malgun Gothic"/></font>
    <font><b/><sz val="8"/><color rgb="FFC81E1E"/><name val="Malgun Gothic"/></font>
    <font><b/><u/><sz val="11"/><name val="Malgun Gothic"/></font>
  </fonts>
  <fills count="2">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
  </fills>
  <borders count="3">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color auto="1"/></left>
      <right style="thin"><color auto="1"/></right>
      <top style="thin"><color auto="1"/></top>
      <bottom style="thin"><color auto="1"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color auto="1"/></left>
      <right style="thin"><color auto="1"/></right>
      <top style="medium"><color auto="1"/></top>
      <bottom style="medium"><color auto="1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="10">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1">
      <alignment horizontal="right" vertical="center"/>
    </xf>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center" wrapText="1"/>
    </xf>
    <xf numFmtId="0" fontId="4" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center" wrapText="1"/>
    </xf>
    <xf numFmtId="0" fontId="4" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="left" vertical="center" wrapText="1"/>
    </xf>
    <xf numFmtId="0" fontId="5" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
    <xf numFmtId="164" fontId="3" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
    <xf numFmtId="0" fontId="6" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1">
      <alignment horizontal="center" vertical="center"/>
    </xf>
  </cellXfs>
</styleSheet>`;
  }

  function buildMonthSheetXml(year, month, employees, getRecords, directorName, formatMinutes) {
    const rowsXml = [];
    const merges = [];
    let rowIdx = 1;

    employees.forEach((emp, empIndex) => {
      const records = getRecords(year, month, emp.id);
      const dataRowCount = Math.max(12, records.length);

      // Spacer row between blocks (matches template row 24)
      if (empIndex > 0) {
        rowsXml.push(`<row r="${rowIdx}" ht="12" customHeight="1"/>`);
        merges.push(`A${rowIdx}:K${rowIdx}`);
        rowIdx++;
      }

      // Title (4 merged rows)
      const titleStart = rowIdx;
      const titleEnd = rowIdx + 3;
      for (let r = titleStart; r <= titleEnd; r++) {
        const c = r === titleStart
          ? cellInline(`A${r}`, `${year}년 ${month}월 시간외 근무 및 명령부`, 1)
          : `<c r="A${r}" s="1"/>`;
        rowsXml.push(`<row r="${r}" ht="16" customHeight="1">${c}</row>`);
      }
      merges.push(`A${titleStart}:K${titleEnd}`);
      rowIdx = titleEnd + 1;

      // Employee info line (3 merged rows)
      const empStart = rowIdx;
      const empEnd = rowIdx + 2;
      for (let r = empStart; r <= empEnd; r++) {
        const c = r === empStart
          ? cellInline(`A${r}`, `직책 : ${emp.role}   성명 : ${emp.name}  (인)`, 2)
          : `<c r="A${r}" s="2"/>`;
        rowsXml.push(`<row r="${r}" ht="13" customHeight="1">${c}</row>`);
      }
      merges.push(`A${empStart}:K${empEnd}`);
      rowIdx = empEnd + 1;

      // Table headers (2 rows)
      const h1 = rowIdx;
      const h2 = rowIdx + 1;
      rowsXml.push(
        `<row r="${h1}" ht="18" customHeight="1">` +
        cellInline(`A${h1}`, "월 / 일", 3) +
        cellInline(`B${h1}`, "업무내용", 3) +
        cellInline(`C${h1}`, "신청 및 명령시간", 3) +
        cellInline(`D${h1}`, "결재", 3) +
        cellInline(`E${h1}`, "", 3) +
        cellInline(`F${h1}`, "월 / 일", 3) +
        cellInline(`G${h1}`, "실근무시간", 3) +
        cellInline(`H${h1}`, "해당인정시간", 3) +
        cellInline(`I${h1}`, "결재", 3) +
        cellInline(`J${h1}`, "", 3) +
        cellInline(`K${h1}`, "비고(대체휴무등)", 3) +
        `</row>`
      );
      rowsXml.push(
        `<row r="${h2}" ht="18" customHeight="1">` +
        cellInline(`A${h2}`, "", 3) +
        cellInline(`B${h2}`, "", 3) +
        cellInline(`C${h2}`, "", 3) +
        cellInline(`D${h2}`, "담당", 3) +
        cellInline(`E${h2}`, "시설장", 3) +
        cellInline(`F${h2}`, "", 3) +
        cellInline(`G${h2}`, "", 3) +
        cellInline(`H${h2}`, "", 3) +
        cellInline(`I${h2}`, "담당", 3) +
        cellInline(`J${h2}`, "시설장", 3) +
        cellInline(`K${h2}`, "", 3) +
        `</row>`
      );
      merges.push(
        `A${h1}:A${h2}`,
        `B${h1}:B${h2}`,
        `C${h1}:C${h2}`,
        `D${h1}:E${h1}`,
        `F${h1}:F${h2}`,
        `G${h1}:G${h2}`,
        `H${h1}:H${h2}`,
        `I${h1}:J${h1}`,
        `K${h1}:K${h2}`
      );
      rowIdx = h2 + 1;

      // Data rows
      const dataStart = rowIdx;
      let totalMinutes = 0;
      for (let i = 0; i < dataRowCount; i++) {
        const rec = records[i];
        const r = rowIdx;
        if (rec) {
          const mins = rec.recognizedMinutes || 0;
          totalMinutes += mins;
          const hoursVal = Math.round((mins / 60) * 100) / 100;
          const applyTime = rec.applyTime || "";
          const actualTime = rec.actualTime || "";
          const applyStaff = rec.applyStaffOk ? emp.name : "";
          const applyDir = rec.applyDirOk ? directorName : "";
          const actualStaff = rec.actualStaffOk ? emp.name : "";
          const actualDir = rec.actualDirOk ? directorName : "";

          rowsXml.push(
            `<row r="${r}" ht="20" customHeight="1">` +
            cellInline(`A${r}`, rec.applyDateShort || "", 4) +
            cellInline(`B${r}`, rec.workContent || "", 5) +
            cellInline(`C${r}`, applyTime, 4) +
            cellInline(`D${r}`, applyStaff, applyStaff ? 6 : 4) +
            cellInline(`E${r}`, applyDir, applyDir ? 6 : 4) +
            cellInline(`F${r}`, rec.actualDateShort || "", 4) +
            cellInline(`G${r}`, actualTime, 4) +
            (mins > 0 ? cellNum(`H${r}`, hoursVal, 8) : cellInline(`H${r}`, rec.recognizedText || "", 4)) +
            cellInline(`I${r}`, actualStaff, actualStaff ? 6 : 4) +
            cellInline(`J${r}`, actualDir, actualDir ? 6 : 4) +
            cellInline(`K${r}`, rec.note || "", 4) +
            `</row>`
          );
        } else {
          let emptyCells = "";
          for (let c = 0; c < 11; c++) {
            emptyCells += `<c r="${colLetter(c)}${r}" s="4"/>`;
          }
          rowsXml.push(`<row r="${r}" ht="20" customHeight="1">${emptyCells}</row>`);
        }
        rowIdx++;
      }
      const dataEnd = rowIdx - 1;

      // 계 row
      const sumRow = rowIdx;
      const totalHoursDecimal = Math.round((totalMinutes / 60) * 100) / 100;
      let sumCells = cellInline(`A${sumRow}`, "계", 7);
      for (let c = 1; c <= 6; c++) sumCells += `<c r="${colLetter(c)}${sumRow}" s="7"/>`;
      sumCells += cellFormula(`H${sumRow}`, `SUM(H${dataStart}:H${dataEnd})`, totalHoursDecimal, 8);
      sumCells += `<c r="I${sumRow}" s="7"/><c r="J${sumRow}" s="7"/><c r="K${sumRow}" s="7"/>`;
      rowsXml.push(`<row r="${sumRow}" ht="22" customHeight="1">${sumCells}</row>`);
      merges.push(`A${sumRow}:G${sumRow}`);
      rowIdx++;

      // 총 시간 row
      const totalRow = rowIdx;
      const totalLabel = totalMinutes > 0
        ? `총    ${formatMinutes(totalMinutes)}`
        : "총          시간";
      let totalCells = cellInline(`A${totalRow}`, totalLabel, 9);
      for (let c = 1; c <= 10; c++) totalCells += `<c r="${colLetter(c)}${totalRow}" s="9"/>`;
      rowsXml.push(`<row r="${totalRow}" ht="26" customHeight="1">${totalCells}</row>`);
      merges.push(`A${totalRow}:K${totalRow}`);
      rowIdx++;
    });

    const mergeXml = merges.map((m) => `<mergeCell ref="${m}"/>`).join("");

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews>
    <sheetView workbookViewId="0"/>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="18"/>
  <cols>
    <col min="1" max="1" width="9" customWidth="1"/>
    <col min="2" max="2" width="18" customWidth="1"/>
    <col min="3" max="3" width="16" customWidth="1"/>
    <col min="4" max="4" width="8.5" customWidth="1"/>
    <col min="5" max="5" width="8.5" customWidth="1"/>
    <col min="6" max="6" width="9" customWidth="1"/>
    <col min="7" max="7" width="16" customWidth="1"/>
    <col min="8" max="8" width="13" customWidth="1"/>
    <col min="9" max="9" width="8.5" customWidth="1"/>
    <col min="10" max="10" width="8.5" customWidth="1"/>
    <col min="11" max="11" width="15" customWidth="1"/>
  </cols>
  <sheetData>
    ${rowsXml.join("")}
  </sheetData>
  <mergeCells count="${merges.length}">${mergeXml}</mergeCells>
  <pageMargins left="0.3" right="0.3" top="0.35" bottom="0.35" header="0.2" footer="0.2"/>
  <pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
  }

  function buildOvertimeXlsx({ year, employees, getRecords, directorName, formatMinutes }) {
    const files = [];

    const sheetOverrides = [];
    const sheetRefs = [];
    const wbRels = [];
    for (let m = 1; m <= 12; m++) {
      sheetOverrides.push(
        `<Override PartName="/xl/worksheets/sheet${m}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      );
      sheetRefs.push(`<sheet name="${m}월" sheetId="${m}" r:id="rId${m}"/>`);
      wbRels.push(
        `<Relationship Id="rId${m}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${m}.xml"/>`
      );
    }

    files.push({
      name: "[Content_Types].xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${sheetOverrides.join("")}
</Types>`,
    });

    files.push({
      name: "_rels/.rels",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    });

    files.push({
      name: "xl/workbook.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${sheetRefs.join("")}</sheets>
</workbook>`,
    });

    files.push({
      name: "xl/_rels/workbook.xml.rels",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${wbRels.join("")}
  <Relationship Id="rId13" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
    });

    files.push({
      name: "xl/styles.xml",
      content: buildStylesXml(),
    });

    for (let m = 1; m <= 12; m++) {
      files.push({
        name: `xl/worksheets/sheet${m}.xml`,
        content: buildMonthSheetXml(year, m, employees, getRecords, directorName, formatMinutes),
      });
    }

    return createZip(files);
  }

  global.OvertimeXlsx = {
    buildOvertimeXlsx,
  };
})(typeof window !== "undefined" ? window : globalThis);
