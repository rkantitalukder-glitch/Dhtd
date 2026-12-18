(function (root) {
  "use strict";

  var encoder = new TextEncoder();

  var CRC_TABLE = (function () {
    var table = new Uint32Array(256);
    for (var i = 0; i < 256; i++) {
      var c = i;
      for (var k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    var crc = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function escapeXml(value) {
    var str = value === null || value === undefined ? "" : String(value);
    return str
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function colIndexToName(idx) {
    var name = "";
    var n = idx + 1;
    while (n > 0) {
      var rem = (n - 1) % 26;
      name = String.fromCharCode(65 + rem) + name;
      n = Math.floor((n - 1) / 26);
    }
    return name;
  }

  function sanitizeSheetName(name) {
    var cleaned = String(name || "Sheet1").replace(/[\\/?*\[\]:]/g, "_").trim();
    if (!cleaned) cleaned = "Sheet1";
    return cleaned.slice(0, 31);
  }

  function jsonToSheet(rows, opts) {
    var list = Array.isArray(rows) ? rows : [];
    var headerOrder = (opts && Array.isArray(opts.header) && opts.header.length)
      ? opts.header.slice()
      : [];

    if (!headerOrder.length) {
      var seen = Object.create(null);
      for (var i = 0; i < list.length; i++) {
        var row = list[i];
        if (row && typeof row === "object") {
          var keys = Object.keys(row);
          for (var j = 0; j < keys.length; j++) {
            if (!seen[keys[j]]) {
              seen[keys[j]] = true;
              headerOrder.push(keys[j]);
            }
          }
        }
      }
    }

    var matrix = [];
    if (headerOrder.length) {
      matrix.push(headerOrder);
      for (var r = 0; r < list.length; r++) {
        var item = list[r] || {};
        var line = [];
        for (var c = 0; c < headerOrder.length; c++) {
          var val = item[headerOrder[c]];
          line.push(val === undefined || val === null ? "" : val);
        }
        matrix.push(line);
      }
    }

    return {
      _type: "sheet",
      headers: headerOrder,
      rows: matrix
    };
  }

  function aoaToSheet(aoa) {
    var matrix = Array.isArray(aoa) ? aoa : [];
    return {
      _type: "sheet",
      headers: matrix[0] || [],
      rows: matrix
    };
  }

  function bookNew() {
    return {
      SheetNames: [],
      Sheets: {}
    };
  }

  function bookAppendSheet(wb, sheet, name) {
    var safeName = sanitizeSheetName(name || ("Sheet" + (wb.SheetNames.length + 1)));
    wb.SheetNames.push(safeName);
    wb.Sheets[safeName] = sheet;
  }

  function buildWorksheetXml(sheet) {
    var matrix = (sheet && Array.isArray(sheet.rows)) ? sheet.rows : [];
    var colWidths = [];

    for (var r = 0; r < matrix.length; r++) {
      var row = matrix[r] || [];
      for (var c = 0; c < row.length; c++) {
        var len = String(row[c] === undefined || row[c] === null ? "" : row[c]).length;
        var width = Math.min(Math.max(len + 4, 12), 48);
        if (!colWidths[c] || width > colWidths[c]) {
          colWidths[c] = width;
        }
      }
    }

    var parts = [];
    parts.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>');
    parts.push('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">');

    if (colWidths.length) {
      parts.push("<cols>");
      for (var ci = 0; ci < colWidths.length; ci++) {
        var w = colWidths[ci] || 14;
        parts.push('<col min="' + (ci + 1) + '" max="' + (ci + 1) + '" width="' + w + '" customWidth="1"/>');
      }
      parts.push("</cols>");
    }

    parts.push("<sheetData>");
    for (var rowIdx = 0; rowIdx < matrix.length; rowIdx++) {
      var rowCells = matrix[rowIdx] || [];
      var rNum = rowIdx + 1;
      parts.push('<row r="' + rNum + '">');
      for (var colIdx = 0; colIdx < rowCells.length; colIdx++) {
        var cellRef = colIndexToName(colIdx) + rNum;
        var raw = rowCells[colIdx];
        var styleIdx = rowIdx === 0 ? 1 : 0;

        if (typeof raw === "number" && isFinite(raw)) {
          parts.push('<c r="' + cellRef + '" s="' + styleIdx + '"><v>' + raw + "</v></c>");
        } else {
          var text = escapeXml(raw === undefined || raw === null ? "" : String(raw));
          parts.push(
            '<c r="' + cellRef + '" t="inlineStr" s="' + styleIdx + '"><is><t xml:space="preserve">' +
            text +
            "</t></is></c>"
          );
        }
      }
      parts.push("</row>");
    }
    parts.push("</sheetData></worksheet>");
    return parts.join("");
  }

  function buildZip(entries) {
    var now = new Date();
    var dosTime =
      ((now.getHours() & 0x1f) << 11) |
      ((now.getMinutes() & 0x3f) << 5) |
      ((now.getSeconds() >> 1) & 0x1f);
    var dosDate =
      (((Math.max(now.getFullYear(), 1980) - 1980) & 0x7f) << 9) |
      (((now.getMonth() + 1) & 0x0f) << 5) |
      (now.getDate() & 0x1f);

    var localChunks = [];
    var centralChunks = [];
    var offset = 0;

    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i];
      var nameBytes = encoder.encode(entry.name);
      var dataBytes = typeof entry.content === "string"
        ? encoder.encode(entry.content)
        : entry.content;
      var crc = crc32(dataBytes);
      var size = dataBytes.length;

      var localHeader = new Uint8Array(30 + nameBytes.length);
      var lv = new DataView(localHeader.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      localHeader.set(nameBytes, 30);

      localChunks.push(localHeader, dataBytes);

      var centralHeader = new Uint8Array(46 + nameBytes.length);
      var cv = new DataView(centralHeader.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      centralHeader.set(nameBytes, 46);

      centralChunks.push(centralHeader);
      offset += localHeader.length + dataBytes.length;
    }

    var centralSize = 0;
    for (var j = 0; j < centralChunks.length; j++) {
      centralSize += centralChunks[j].length;
    }

    var eocd = new Uint8Array(22);
    var ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    var totalLen = offset + centralSize + eocd.length;
    var out = new Uint8Array(totalLen);
    var pos = 0;

    for (var a = 0; a < localChunks.length; a++) {
      out.set(localChunks[a], pos);
      pos += localChunks[a].length;
    }
    for (var b = 0; b < centralChunks.length; b++) {
      out.set(centralChunks[b], pos);
      pos += centralChunks[b].length;
    }
    out.set(eocd, pos);

    return out;
  }

  function write(wb, opts) {
    var sheetNames = (wb && Array.isArray(wb.SheetNames) && wb.SheetNames.length)
      ? wb.SheetNames
      : ["Sheet1"];

    var contentTypesParts = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
      '<Default Extension="xml" ContentType="application/xml"/>',
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    ];

    var workbookSheetsXml = [];
    var workbookRelsXml = [];
    var entries = [];

    for (var i = 0; i < sheetNames.length; i++) {
      var idx = i + 1;
      var sName = sanitizeSheetName(sheetNames[i]);
      var sheetObj = (wb && wb.Sheets && wb.Sheets[sheetNames[i]]) || { rows: [] };

      contentTypesParts.push(
        '<Override PartName="/xl/worksheets/sheet' + idx + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
      );
      workbookSheetsXml.push(
        '<sheet name="' + escapeXml(sName) + '" sheetId="' + idx + '" r:id="rId' + idx + '"/>'
      );
      workbookRelsXml.push(
        '<Relationship Id="rId' + idx + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + idx + '.xml"/>'
      );

      entries.push({
        name: "xl/worksheets/sheet" + idx + ".xml",
        content: buildWorksheetXml(sheetObj)
      });
    }

    contentTypesParts.push("</Types>");

    var stylesRid = sheetNames.length + 1;
    workbookRelsXml.push(
      '<Relationship Id="rId' + stylesRid + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    );

    entries.unshift(
      {
        name: "[Content_Types].xml",
        content: contentTypesParts.join("")
      },
      {
        name: "_rels/.rels",
        content:
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
          "</Relationships>"
      },
      {
        name: "xl/workbook.xml",
        content:
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
          "<sheets>" + workbookSheetsXml.join("") + "</sheets>" +
          "</workbook>"
      },
      {
        name: "xl/_rels/workbook.xml.rels",
        content:
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          workbookRelsXml.join("") +
          "</Relationships>"
      },
      {
        name: "xl/styles.xml",
        content:
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
          '<fonts count="2">' +
          '<font><sz val="11"/><name val="Calibri"/></font>' +
          '<font><b/><sz val="11"/><name val="Calibri"/></font>' +
          "</fonts>" +
          '<fills count="2">' +
          '<fill><patternFill patternType="none"/></fill>' +
          '<fill><patternFill patternType="gray125"/></fill>' +
          "</fills>" +
          '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
          '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
          '<cellXfs count="2">' +
          '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
          '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
          "</cellXfs>" +
          "</styleSheet>"
      }
    );

    var bytes = buildZip(entries);
    if (opts && opts.type === "array") {
      return bytes;
    }
    return bytes;
  }

  function writeFile(wb, filename) {
    var bytes = write(wb, { type: "array" });
    var blob = new Blob([bytes], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename || "meta_accounts.xlsx";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      if (a.parentNode) a.parentNode.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1500);
    return bytes;
  }

  var XLSX = {
    version: "1.0.0-oo-store",
    utils: {
      json_to_sheet: jsonToSheet,
      aoa_to_sheet: aoaToSheet,
      book_new: bookNew,
      book_append_sheet: bookAppendSheet
    },
    write: write,
    writeFile: writeFile
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = XLSX;
  }
  if (root) {
    root.XLSX = XLSX;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
