// يملأ قالب Excel الرسمي (ملف واحد على مستوى XML الخام) بصفوف بيانات،
// محافظاً على كل شيء آخر في القالب كما هو: التنسيقات، قوائم التحقق، العناوين، الصف المخفي.
(function (g) {
  const TEXT_CODES = new Set([
    'INVNUM', 'CUST_REG_NO', 'CUST_FILE_NO', 'ADDRESS', 'ID', 'PHONE',
    'PROD_CODE', 'CUST_NAME', 'PROD_NAME', 'PMU'
  ]);
  const DATE_CODES = new Set(['DOC_TIN_NUM']); // فعلياً تاريخ الفاتورة رغم اسم الحقل

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function unescXml(s) {
    return String(s)
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  }

  function colLettersToIndex(letters) {
    let n = 0;
    for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
    return n;
  }
  function colIndexToLetters(n) {
    let s = '';
    while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }

  function excelSerial(y, m, d) {
    const target = Date.UTC(y, m - 1, d);
    const epoch = Date.UTC(1899, 11, 30);
    return Math.round((target - epoch) / 86400000);
  }

  function toNum(s) {
    const t = String(s).trim();
    if (t === '') return null;
    const f = parseFloat(t);
    return isNaN(f) ? null : f;
  }

  function parseSharedStrings(xml) {
    if (!xml) return [];
    const blocks = xml.match(/<si[^>]*>[\s\S]*?<\/si>/g) || [];
    return blocks.map(function (b) {
      const texts = b.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || [];
      return texts.map(function (t) {
        return unescXml(t.replace(/^<t[^>]*>/, '').replace(/<\/t>$/, ''));
      }).join('');
    });
  }

  // يبني خريطة: رقم العمود -> كود الحقل (من الصف الثاني المخفي)
  function readCodeMap(sheetXml, sst) {
    const rowM = /<row r="2"[^>]*>([\s\S]*?)<\/row>/.exec(sheetXml);
    if (!rowM) return {};
    const map = {};
    const cellRe = /<c r="([A-Z]+)2"[^>]*?(?:\/>|>(?:<v>(\d+)<\/v>)?<\/c>)/g;
    let m;
    while ((m = cellRe.exec(rowM[1]))) {
      const col = colLettersToIndex(m[1]);
      const idx = m[2] != null ? parseInt(m[2], 10) : null;
      if (idx != null && sst[idx] != null) map[col] = sst[idx];
    }
    return map;
  }

  // يبني خريطة: رقم العمود -> نمط افتراضي للعمود (من <cols>)
  function readColStyles(sheetXml) {
    const colsM = /<cols>([\s\S]*?)<\/cols>/.exec(sheetXml);
    const styles = {};
    if (!colsM) return styles;
    const tags = colsM[1].match(/<col\b[^>]*\/>/g) || [];
    tags.forEach(function (tag) {
      const minM = /\bmin="(\d+)"/.exec(tag);
      const maxM = /\bmax="(\d+)"/.exec(tag);
      const styleM = /\sstyle="(\d+)"/.exec(tag);
      if (!minM || !maxM) return;
      const min = parseInt(minM[1], 10), max = parseInt(maxM[1], 10), style = styleM ? styleM[1] : '0';
      for (let c = min; c <= max; c++) styles[c] = style;
    });
    return styles;
  }

  function classify(code) {
    if (DATE_CODES.has(code)) return 'date';
    if (TEXT_CODES.has(code)) return 'text';
    return 'number';
  }

  // labels: {CODE: {"1": "نص"}} — عند تمريره تُكتب نصوص الأكواد بدل الأرقام
  function buildCell(ref, style, code, rawVal, labels) {
    let kind = classify(code);
    let val = rawVal == null ? '' : String(rawVal);
    if (labels && labels[code] && val.trim() !== '') {
      const key = val.trim();
      const alt = String(parseFloat(key));
      const t = labels[code][key] != null ? labels[code][key] : labels[code][alt];
      if (t != null) { val = t; kind = 'text'; }
    }
    if (val.trim() === '') return '<c r="' + ref + '" s="' + style + '"/>';
    if (kind === 'date') {
      const mm = /^(\d{4})(\d{2})(\d{2})$/.exec(val.trim());
      if (!mm) return '<c r="' + ref + '" s="' + style + '"/>';
      const serial = excelSerial(parseInt(mm[1], 10), parseInt(mm[2], 10), parseInt(mm[3], 10));
      return '<c r="' + ref + '" s="' + style + '"><v>' + serial + '</v></c>';
    }
    if (kind === 'number') {
      const n = toNum(val);
      if (n == null) return '<c r="' + ref + '" s="' + style + '" t="inlineStr"><is><t xml:space="preserve">' + esc(val) + '</t></is></c>';
      return '<c r="' + ref + '" s="' + style + '"><v>' + n + '</v></c>';
    }
    return '<c r="' + ref + '" s="' + style + '" t="inlineStr"><is><t xml:space="preserve">' + esc(val) + '</t></is></c>';
  }

  // يستخرج النمط الحالي لكل خلية في صف جاهز مسبقاً (صفوف فارغة مجهّزة سلفاً في القالب)
  function readRowCellStyles(rowInner) {
    const styles = {};
    const re = /<c r="([A-Z]+)(\d+)"\s+s="(\d+)"/g;
    let m;
    while ((m = re.exec(rowInner))) styles[colLettersToIndex(m[1])] = m[3];
    return styles;
  }


  // ---------- أنماط مشتقة (لون نص الصف، خط عريض، حد وتظليل الإجماليات) ----------
  const COLOR_ADD = 'FF1B8A3A', COLOR_DISC = 'FFC62828';
  async function styleKit(zip) {
    let styles = await zip.file('xl/styles.xml').async('string');
    const fonts = listItems(styles, 'font'), fills = listItems(styles, 'fill'), borders = listItems(styles, 'border');
    const cx = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles);
    const xfs = cx ? (cx[1].match(/<xf\b[^>]*?\/>|<xf\b[^>]*?>[\s\S]*?<\/xf>/g) || []) : [];
    const cache = {};
    function setAttr(x, name, val) {
      const re = new RegExp('\\s' + name + '="[^"]*"');
      x = x.replace(re, '');
      return x.replace(/<xf\b/, '<xf ' + name + '="' + val + '"');
    }
    function derive(baseS, o) {
      const key = baseS + '|' + (o.color || '') + '|' + (o.bold ? 'b' : '') + '|' + (o.total ? 't' : '');
      if (cache[key] != null) return cache[key];
      let x = xfs[+baseS] || xfs[0] || '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>';
      if (o.color || o.bold) {
        const fm = /fontId="(\d+)"/.exec(x);
        let f = fonts[fm ? +fm[1] : 0] || '<font><sz val="11"/><name val="Calibri"/></font>';
        if (o.color) {
          if (/<color\b[^>]*\/>/.test(f)) f = f.replace(/<color\b[^>]*\/>/, '<color rgb="' + o.color + '"/>');
          else if (/<name\b/.test(f)) f = f.replace(/<name\b/, '<color rgb="' + o.color + '"/><name');
          else f = f.replace(/<\/font>/, '<color rgb="' + o.color + '"/></font>');
        }
        if (o.bold && !/<b\b/.test(f)) f = f.replace(/<font(\s[^>]*)?>/, function (m) { return m + '<b/>'; });
        fonts.push(f);
        x = x.replace(/fontId="\d+"/, 'fontId="' + (fonts.length - 1) + '"');
        x = setAttr(x, 'applyFont', '1');
      }
      if (o.total) {
        fills.push('<fill><patternFill patternType="solid"><fgColor rgb="FFE7F4EC"/><bgColor indexed="64"/></patternFill></fill>');
        borders.push('<border><left/><right/><top style="thin"><color rgb="FF0B7A4B"/></top><bottom style="thin"><color rgb="FF0B7A4B"/></bottom><diagonal/></border>');
        x = x.replace(/fillId="\d+"/, 'fillId="' + (fills.length - 1) + '"').replace(/borderId="\d+"/, 'borderId="' + (borders.length - 1) + '"');
        x = setAttr(setAttr(x, 'applyFill', '1'), 'applyBorder', '1');
      }
      xfs.push(x);
      return (cache[key] = xfs.length - 1);
    }
    async function commit() {
      styles = setSection(styles, 'font', fonts, /<fills\b/);
      styles = setSection(styles, 'fill', fills, /<borders\b/);
      styles = setSection(styles, 'border', borders, /<cellStyleXfs\b|<cellXfs\b/);
      styles = styles.replace(/<cellXfs\b[^>]*>[\s\S]*?<\/cellXfs>/, function () { return '<cellXfs count="' + xfs.length + '">' + xfs.join('') + '</cellXfs>'; });
      zip.file('xl/styles.xml', styles);
    }
    return { derive: derive, commit: commit };
  }

  // نوع المستند: 2 = اشعار إضافة (يُضاف)، 3 = اشعار خصم (يُخصم)، غيرهما مستند عادي
  function noteKind(v) {
    const n = parseInt(String(v == null ? '' : v).trim(), 10);
    return n === 2 ? 'add' : n === 3 ? 'disc' : '';
  }
  const SUM_CODES = ['TAMMOUNT', 'DISC', 'NET_AMM', 'TAX_VAL', 'TOTAL'];
  const r2 = function (n) { return Math.round(n * 100) / 100; };
  // مجاميع الجدول: العادي + الإضافة − الخصم
  function computeTotals(rows, docCode) {
    const t = { base: {}, add: {}, disc: {}, net: {}, hasAdd: false, hasDisc: false };
    SUM_CODES.forEach(function (c) { t.base[c] = 0; t.add[c] = 0; t.disc[c] = 0; });
    rows.forEach(function (row) {
      const k = docCode ? noteKind(row[docCode]) : '';
      if (k === 'add') t.hasAdd = true;
      if (k === 'disc') t.hasDisc = true;
      SUM_CODES.forEach(function (c) {
        const n = toNum(row[c] == null ? '' : row[c]);
        if (n == null) return;
        const a = Math.abs(n);
        if (k === 'add') t.add[c] += a; else if (k === 'disc') t.disc[c] += a; else t.base[c] += n;
      });
    });
    SUM_CODES.forEach(function (c) { t.net[c] = r2(t.base[c] + t.add[c] - t.disc[c]); });
    return t;
  }

  function addExtraHeader(xml, col, title) {
    const L = colIndexToLetters(col);
    const a1 = /<c r="A1"[^>]*?\ss="(\d+)"/.exec(xml);
    xml = xml.replace(/(<row r="1"[^>]*>[\s\S]*?)(<\/row>)/, function (m, a, b) {
      return a.replace(new RegExp('<c r="' + L + '1"[^>]*?(?:/>|>[\\s\\S]*?</c>)'), '') +
        '<c r="' + L + '1" s="' + (a1 ? a1[1] : '0') + '" t="inlineStr"><is><t>' + esc(title) + '</t></is></c>' + b;
    });
    // عرض العمود: نقسم مدى <col> الذي يغطيه
    xml = xml.replace(/<col\b[^>]*\/>/g, function (c) {
      const mn = +/\smin="(\d+)"/.exec(c)[1], mx = +/\smax="(\d+)"/.exec(c)[1];
      if (col < mn || col > mx) return c;
      const at = function (a, b) { return c.replace(/\smin="\d+"/, ' min="' + a + '"').replace(/\smax="\d+"/, ' max="' + b + '"'); };
      let mid = at(col, col).replace(/\swidth="[^"]*"/, '').replace(/\scustomWidth="[^"]*"/, '').replace('<col', '<col width="16" customWidth="1"');
      return (mn < col ? at(mn, col - 1) : '') + mid + (mx > col ? at(col + 1, mx) : '');
    });
    return xml.replace(/(<dimension ref="A1:)[A-Z]+/, '$1' + L);
  }

  async function fillTemplate(arrayBuffer, rows, labels, fopts) {
    const zip = await JSZip.loadAsync(arrayBuffer);
    const sheetPath = 'xl/worksheets/sheet1.xml';
    const sheetXml = await zip.file(sheetPath).async('string');
    const sstFile = zip.file('xl/sharedStrings.xml');
    const sst = parseSharedStrings(sstFile ? await sstFile.async('string') : '');

    const codeMap = readCodeMap(sheetXml, sst); // colIndex -> code
    const colIndexes = Object.keys(codeMap).map(Number).sort((a, b) => a - b);
    const maxCol = colIndexes.length ? Math.max.apply(null, colIndexes) : 24;
    const colStyleDefault = readColStyles(sheetXml);

    const sheetDataM = /<sheetData>([\s\S]*?)<\/sheetData>/.exec(sheetXml);
    const sheetDataInner = sheetDataM[1];

    // صفوف 1 و2 (العناوين والأكواد المخفية) تبقى كما هي حرفياً
    const row1M = /<row r="1"[^>]*>[\s\S]*?<\/row>/.exec(sheetDataInner);
    const row2M = /<row r="2"[^>]*>[\s\S]*?<\/row>/.exec(sheetDataInner);
    const headerRowsXml = (row1M ? row1M[0] : '') + (row2M ? row2M[0] : '');

    // صفوف فارغة مجهّزة مسبقاً في القالب (إن وُجدت)، لإعادة استخدام نمطها الدقيق
    const placeholderRows = {};
    const rowRe = /<row r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g;
    let rm;
    while ((rm = rowRe.exec(sheetDataInner))) {
      const rn = parseInt(rm[1], 10);
      if (rn >= 3) placeholderRows[rn] = readRowCellStyles(rm[2]);
    }

    const extra = fopts && fopts.extra;
    const newRows = [];
    const kit = await styleKit(zip);
    const docCode = colIndexes.map(function (c) { return codeMap[c]; }).filter(function (c) { return c === 'DOC_TYP_S' || c === 'DOC_TYP_P'; })[0] || '';
    rows.forEach(function (row, i) {
      const rNum = 3 + i;
      const styleMap = placeholderRows[rNum] || colStyleDefault;
      const nk = docCode ? noteKind(row[docCode]) : '';   // إضافة = أخضر، خصم = أحمر
      const cells = [];
      for (let c = 1; c <= maxCol; c++) {
        const ref = colIndexToLetters(c) + rNum;
        const code = codeMap[c];
        let style = styleMap[c] != null ? styleMap[c] : '0';
        if (nk) style = kit.derive(style, { color: nk === 'add' ? COLOR_ADD : COLOR_DISC });
        cells.push(buildCell(ref, style, code, code ? row[code] : null, labels));
      }
      if (extra) {
        let st = colStyleDefault[maxCol] != null ? colStyleDefault[maxCol] : '0';
        if (nk) st = kit.derive(st, { color: nk === 'add' ? COLOR_ADD : COLOR_DISC });
        cells.push('<c r="' + colIndexToLetters(maxCol + 1) + rNum + '" s="' + st + '" t="inlineStr"><is><t>' + esc(row[extra.key] || '') + '</t></is></c>');
      }
      newRows.push('<row r="' + rNum + '" spans="1:' + (maxCol + (extra ? 1 : 0)) + '">' + cells.join('') + '</row>');
    });

    // صفوف الإجماليات أسفل الجدول (تُخصم اشعارات الخصم وتُضاف اشعارات الإضافة ضمنيًا)
    let lastRow = 2 + rows.length;
    if (rows.length && !(fopts && fopts.noTotals)) {
      const counted = rows.filter(function (x) { return x.__EFF !== false; });
      const tot = computeTotals(counted, docCode);
      const defStyle = function (c) { const m = placeholderRows[lastRow + 2] || colStyleDefault; return m[c] != null ? m[c] : '0'; };
      const mk = function (rNum, label, vals, o) {
        const cells = [];
        for (let c = 1; c <= maxCol; c++) {
          const ref = colIndexToLetters(c) + rNum, code = codeMap[c];
          const st = kit.derive(defStyle(c), { bold: !!o.bold, color: o.color, total: !!o.total });
          if (c === 1) cells.push('<c r="' + ref + '" s="' + st + '" t="inlineStr"><is><t xml:space="preserve">' + esc(label) + '</t></is></c>');
          else if (code && vals && SUM_CODES.indexOf(code) >= 0) cells.push('<c r="' + ref + '" s="' + st + '"><v>' + r2(vals[code]) + '</v></c>');
          else cells.push('<c r="' + ref + '" s="' + st + '"/>');
        }
        return '<row r="' + rNum + '" spans="1:' + maxCol + '">' + cells.join('') + '</row>';
      };
      let r = lastRow + 2;                       // صف فاصل واحد
      if (counted.length !== rows.length) newRows.push(mk(r++, 'الإجماليات من الإصدار المعتمد لكل شهر فقط (منعًا للتكرار)', null, { bold: true }));
      if (tot.hasAdd || tot.hasDisc) {
        newRows.push(mk(r++, 'إجمالي الفواتير والمستندات الأخرى', tot.base, { bold: true }));
        if (tot.hasAdd) newRows.push(mk(r++, 'إجمالي اشعارات الإضافة (+)', tot.add, { bold: true, color: COLOR_ADD }));
        if (tot.hasDisc) {
          const neg = {}; SUM_CODES.forEach(function (c) { neg[c] = -tot.disc[c]; });
          newRows.push(mk(r++, 'إجمالي اشعارات الخصم (−)', neg, { bold: true, color: COLOR_DISC }));
        }
        newRows.push(mk(r++, 'الإجمالي الصافي (بعد الخصم والإضافة)', tot.net, { bold: true, total: true }));
      } else {
        newRows.push(mk(r++, 'الإجمالي', tot.net, { bold: true, total: true }));
      }
      lastRow = r - 1;
    }
    await kit.commit();
    const newSheetData = '<sheetData>' + headerRowsXml + newRows.join('') + '</sheetData>';
    let newSheetXml = sheetXml.replace(/<sheetData>[\s\S]*?<\/sheetData>/, newSheetData);
    newSheetXml = newSheetXml.replace(
      /<dimension ref="[^"]*"\/>/,
      '<dimension ref="A1:' + colIndexToLetters(maxCol) + lastRow + '"/>'
    );

    if (extra) newSheetXml = addExtraHeader(newSheetXml, maxCol + 1, extra.header);
    zip.file(sheetPath, newSheetXml);
    // base64: يعمل بلا فرق داخل popup (نافذة) أو داخل service worker (بلا DOM/Blob)
    return zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
  }

  // يملأ خلايا محددة بعناوينها (قالب ثابت الحجم مثل ملخص الضريبة) دون المساس بأي شيء آخر.
  // cellMap: { "B7": {value: 12.5}, "B2": {value: "نص", text: true}, ... }
  function patchCell(sheetXml, ref, value, isText) {
    const re = new RegExp('<c r="' + ref + '"([^>]*?)(?:/>|>[\\s\\S]*?</c>)');
    const m = re.exec(sheetXml);
    if (!m) return sheetXml; // الخلية غير موجودة في القالب: تجاهل بأمان
    const sMatch = /\ss="(\d+)"/.exec(m[1]);
    const s = sMatch ? sMatch[1] : '0';
    let cell;
    if (value == null || value === '') {
      cell = '<c r="' + ref + '" s="' + s + '"/>';
    } else if (isText) {
      cell = '<c r="' + ref + '" s="' + s + '" t="inlineStr"><is><t xml:space="preserve">' + esc(value) + '</t></is></c>';
    } else {
      cell = '<c r="' + ref + '" s="' + s + '"><v>' + value + '</v></c>';
    }
    return sheetXml.slice(0, m.index) + cell + sheetXml.slice(m.index + m[0].length);
  }

  async function fillFixedTemplate(arrayBuffer, cellMap) {
    const zip = await JSZip.loadAsync(arrayBuffer);
    const sheetPath = 'xl/worksheets/sheet1.xml';
    let sheetXml = await zip.file(sheetPath).async('string');
    Object.keys(cellMap).forEach(function (ref) {
      const e = cellMap[ref];
      sheetXml = patchCell(sheetXml, ref, e.value, e.text);
    });
    zip.file(sheetPath, sheetXml);
    return zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
  }

  // يبني ملف Excel واحد يضم عدة أوراق (تبويبات)، كل ورقة نسخة من نفس القالب
  // ثابت التصميم (مثل ملخص الضريبة) لكن بقيم مختلفة — يُستخدم لدمج عدة فترات
  // (مثلاً شهر 9 وشهر 10 وشهر 11) في ملف واحد، تبويب لكل فترة.
  // sheets: [{ name: 'عنوان التبويب', cells: {"B7": {value:1}, "B2": {value:"نص", text:true}, ...} }, ...]
  async function buildMultiSheetWorkbook(arrayBuffer, sheets) {
    const zip = await JSZip.loadAsync(arrayBuffer);
    // القالب يحوي ورقتين نموذجيتين: sheet1 = ممول قيمة مضافة، sheet2 = ممول سلع جدول
    const bases = { vat: await zip.file('xl/worksheets/sheet1.xml').async('string') };
    const s2 = zip.file('xl/worksheets/sheet2.xml');
    bases.table = s2 ? await s2.async('string') : bases.vat;

    const wbPath = 'xl/workbook.xml';
    const relsPath = 'xl/_rels/workbook.xml.rels';
    const ctPath = '[Content_Types].xml';

    let wbXml = await zip.file(wbPath).async('string');
    let relsXml = await zip.file(relsPath).async('string');
    let ctXml = await zip.file(ctPath).async('string');

    // أعلى rId مستخدم حالياً (للأنماط/الخط) حتى لا نتعارض معه
    let maxRid = 0;
    const ridRe = /Id="rId(\d+)"/g;
    let rm;
    while ((rm = ridRe.exec(relsXml))) maxRid = Math.max(maxRid, parseInt(rm[1], 10));

    // أزل أي علاقة/ورقة قديمة لـ sheet1.xml الأصلية؛ سنستبدلها بأوراقنا الجديدة
    relsXml = relsXml.replace(/<Relationship[^>]*Target="\/?(?:xl\/)?worksheets\/sheet\d+\.xml"[^>]*\/>/g, '');
    ctXml = ctXml.replace(/<Override PartName="\/xl\/worksheets\/sheet\d+\.xml"[^>]*\/>/g, '');
    zip.remove('xl/worksheets/sheet1.xml');
    zip.remove('xl/worksheets/sheet2.xml');

    const usedNames = {};
    const sheetEntries = [];
    const relEntries = [];
    const ctEntries = [];

    (sheets && sheets.length ? sheets : [{ name: 'ملخص الضريبة', cells: {} }]).forEach(function (sh, i) {
      const num = i + 1;
      const fileName = 'sheet' + num + '.xml';
      const partPath = 'xl/worksheets/' + fileName;

      let xml = bases[sh.kind] || bases.vat;
      Object.keys(sh.cells || {}).forEach(function (ref) {
        const c = sh.cells[ref];
        xml = patchCell(xml, ref, c.value, !!c.text);
      });
      zip.file(partPath, xml);

      let base = esc(String(sh.name || ('Sheet' + num)).replace(/[:\\/?*\[\]]/g, ' ').slice(0, 31)) || ('Sheet' + num);
      let name = base, n = 2;
      while (usedNames[name]) { name = base.slice(0, 28) + ' (' + n + ')'; n++; }
      usedNames[name] = true;

      const rid = 'rId' + (maxRid + num);
      sheetEntries.push('<sheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" name="' + name + '" sheetId="' + num + '" state="visible" r:id="' + rid + '"/>');
      relEntries.push('<Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/' + fileName + '" Id="' + rid + '"/>');
      ctEntries.push('<Override PartName="/' + partPath + '" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>');
    });

    wbXml = wbXml.replace(/<sheets>[\s\S]*?<\/sheets>/, '<sheets>' + sheetEntries.join('') + '</sheets>');
    relsXml = relsXml.replace(/<\/Relationships>/, relEntries.join('') + '</Relationships>');
    ctXml = ctXml.replace(/<\/Types>/, ctEntries.join('') + '</Types>');

    zip.file(wbPath, wbXml);
    zip.file(relsPath, relsXml);
    zip.file(ctPath, ctXml);

    return zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
  }

  // ---------- دمج أوراق من مصنفات أخرى داخل مصنف أساسي (ملف واحد لعدة أوراق) ----------
  function listItems(xml, tag) {
    const sec = new RegExp('<' + tag + 's\\b[^>]*?(?:/>|>([\\s\\S]*?)</' + tag + 's>)').exec(xml);
    if (!sec || !sec[1]) return [];
    const re = new RegExp('<' + tag + '(?:\\s[^>]*)?/>|<' + tag + '(?:\\s[^>]*)?>[\\s\\S]*?</' + tag + '>', 'g');
    return sec[1].match(re) || [];
  }
  function setSection(xml, tag, items, before) {
    const body = '<' + tag + 's count="' + items.length + '">' + items.join('') + '</' + tag + 's>';
    const re = new RegExp('<' + tag + 's\\b[^>]*?(?:/>|>[\\s\\S]*?</' + tag + 's>)');
    if (re.test(xml)) return xml.replace(re, function () { return body; });
    return xml.replace(before, function (m) { return body + m; });
  }
  function sharedStringsOf(xml) {
    const out = [];
    const re = /<si>([\s\S]*?)<\/si>/g; let m;
    while ((m = re.exec(xml || ''))) {
      let t = ''; const tr = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g; let x;
      while ((x = tr.exec(m[1]))) t += x[1];
      out.push(t);
    }
    return out;
  }

  // extras: [{name, b64}] — تُضاف أول ورقة من كل مصنف بتنسيقها الأصلي
  async function appendSheets(baseB64, extras) {
    const zip = await JSZip.loadAsync(baseB64, { base64: true });
    let styles = await zip.file('xl/styles.xml').async('string');
    let wbXml = await zip.file('xl/workbook.xml').async('string');
    let relsXml = await zip.file('xl/_rels/workbook.xml.rels').async('string');
    let ctXml = await zip.file('[Content_Types].xml').async('string');

    let maxRid = 0, maxSheetId = 0, maxPart = 0, m;
    const ridRe = /Id="rId(\d+)"/g; while ((m = ridRe.exec(relsXml))) maxRid = Math.max(maxRid, +m[1]);
    const sidRe = /sheetId="(\d+)"/g; while ((m = sidRe.exec(wbXml))) maxSheetId = Math.max(maxSheetId, +m[1]);
    const partRe = /worksheets\/sheet(\d+)\.xml/g; while ((m = partRe.exec(relsXml))) maxPart = Math.max(maxPart, +m[1]);
    const usedNames = {};
    const nameRe = /<sheet [^>]*name="([^"]*)"/g; while ((m = nameRe.exec(wbXml))) usedNames[m[1]] = true;

    let fonts = listItems(styles, 'font'), fills = listItems(styles, 'fill'), borders = listItems(styles, 'border');
    let xfs = listItems(styles, 'xf').slice(0);
    // cellXfs فقط (وليس cellStyleXfs): نأخذ القسم الصحيح
    const cx = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles);
    xfs = cx ? (cx[1].match(/<xf\b[^>]*?\/>|<xf\b[^>]*?>[\s\S]*?<\/xf>/g) || []) : [];
    let numFmts = listItems(styles, 'numFmt');
    let nextFmt = 164;
    numFmts.forEach(function (f) { const i = /numFmtId="(\d+)"/.exec(f); if (i) nextFmt = Math.max(nextFmt, +i[1] + 1); });

    const sheetEntries = [], relEntries = [], ctEntries = [];
    for (let k = 0; k < extras.length; k++) {
      const ex = extras[k];
      const ez = await JSZip.loadAsync(ex.b64, { base64: true });
      const est = await ez.file('xl/styles.xml').async('string');
      const eFonts = listItems(est, 'font'), eFills = listItems(est, 'fill'), eBorders = listItems(est, 'border');
      const ecx = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(est);
      const eXfs = ecx ? (ecx[1].match(/<xf\b[^>]*?\/>|<xf\b[^>]*?>[\s\S]*?<\/xf>/g) || []) : [];
      const fmtMap = {};
      listItems(est, 'numFmt').forEach(function (f) {
        const id = /numFmtId="(\d+)"/.exec(f)[1];
        const nid = nextFmt++;
        fmtMap[id] = nid;
        numFmts.push(f.replace(/numFmtId="\d+"/, 'numFmtId="' + nid + '"'));
      });
      const fo = fonts.length, fi = fills.length, bo = borders.length, xo = xfs.length;
      fonts = fonts.concat(eFonts); fills = fills.concat(eFills); borders = borders.concat(eBorders);
      eXfs.forEach(function (x) {
        x = x.replace(/fontId="(\d+)"/, function (_, n) { return 'fontId="' + (+n + fo) + '"'; })
             .replace(/fillId="(\d+)"/, function (_, n) { return 'fillId="' + (+n + fi) + '"'; })
             .replace(/borderId="(\d+)"/, function (_, n) { return 'borderId="' + (+n + bo) + '"'; })
             .replace(/numFmtId="(\d+)"/, function (_, n) { return 'numFmtId="' + (fmtMap[n] != null ? fmtMap[n] : n) + '"'; })
             .replace(/xfId="\d+"/, 'xfId="0"');
        xfs.push(x);
      });

      const ss = ez.file('xl/sharedStrings.xml') ? sharedStringsOf(await ez.file('xl/sharedStrings.xml').async('string')) : [];
      let xml = await ez.file('xl/worksheets/sheet1.xml').async('string');
      xml = xml.replace(/<c\s([^>]*?)(\/>|>[\s\S]*?<\/c>)/g, function (all, attrs, tail) {
        attrs = attrs.replace(/\bs="(\d+)"/, function (_, n) { return 's="' + (+n + xo) + '"'; });
        if (/\bt="s"/.test(attrs)) {
          const v = /<v>(\d+)<\/v>/.exec(tail);
          attrs = attrs.replace(/\s*t="s"/, '') + ' t="inlineStr"';
          return '<c ' + attrs + '><is><t xml:space="preserve">' + (v ? (ss[+v[1]] || '') : '') + '</t></is></c>';
        }
        return '<c ' + attrs + tail;
      });
      xml = xml.replace(/<row\s([^>]*?)>/g, function (all, a) { return '<row ' + a.replace(/\bs="(\d+)"/, function (_, n) { return 's="' + (+n + xo) + '"'; }) + '>'; });
      xml = xml.replace(/<col\s([^>]*?)\/>/g, function (all, a) { return '<col ' + a.replace(/\bstyle="(\d+)"/, function (_, n) { return 'style="' + (+n + xo) + '"'; }) + '/>'; });
      xml = xml.replace(/\s*tabSelected="1"/, '');

      const num = maxPart + 1 + k, fileName = 'sheet' + num + '.xml', partPath = 'xl/worksheets/' + fileName;
      zip.file(partPath, xml);
      let name = String(ex.name).replace(/[:\\/?*\[\]]/g, ' ').slice(0, 31), nn = 2, b = name;
      while (usedNames[name]) { name = b.slice(0, 28) + ' (' + nn++ + ')'; }
      usedNames[name] = true;
      const rid = 'rId' + (maxRid + 1 + k);
      sheetEntries.push('<sheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" name="' + esc(name) + '" sheetId="' + (maxSheetId + 1 + k) + '" state="visible" r:id="' + rid + '"/>');
      relEntries.push('<Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/' + fileName + '" Id="' + rid + '"/>');
      ctEntries.push('<Override PartName="/' + partPath + '" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>');
    }

    styles = setSection(styles, 'numFmt', numFmts, /<fonts\b/);
    styles = setSection(styles, 'font', fonts, /<fills\b/);
    styles = setSection(styles, 'fill', fills, /<borders\b/);
    styles = setSection(styles, 'border', borders, /<cellStyleXfs\b|<cellXfs\b/);
    styles = styles.replace(/<cellXfs\b[^>]*>[\s\S]*?<\/cellXfs>/, function () { return '<cellXfs count="' + xfs.length + '">' + xfs.join('') + '</cellXfs>'; });
    wbXml = wbXml.replace(/<\/sheets>/, sheetEntries.join('') + '</sheets>');
    relsXml = relsXml.replace(/<\/Relationships>/, relEntries.join('') + '</Relationships>');
    ctXml = ctXml.replace(/<\/Types>/, ctEntries.join('') + '</Types>');
    zip.file('xl/styles.xml', styles); zip.file('xl/workbook.xml', wbXml);
    zip.file('xl/_rels/workbook.xml.rels', relsXml); zip.file('[Content_Types].xml', ctXml);
    return zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
  }

  g.VTFTemplate = { fillTemplate: fillTemplate, fillFixedTemplate: fillFixedTemplate, buildMultiSheetWorkbook: buildMultiSheetWorkbook, appendSheets: appendSheets };
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : window));
