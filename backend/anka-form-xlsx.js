const XLSX = require('xlsx');

function formatWibDateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Jakarta',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
    }).formatToParts(d);
    const map = {};
    parts.forEach(p => { map[p.type] = p.value; });
    return `${map.day}/${map.month}/${map.year} ${map.hour}:${map.minute}:${map.second} WIB`;
}

function normalizeHexRgb(hex, fallback) {
    const clean = String(hex || '').replace('#', '').trim().toUpperCase();
    if (/^[0-9A-F]{6}$/.test(clean)) return 'FF' + clean;
    return fallback || 'FF4F46E5';
}

function buildStylesXml(accentArgb) {
    // Style indices (xf):
    // 0: default
    // 1: Title banner (bold 13pt accent text, left/middle)
    // 2: Subtitle info (italic 10pt muted gray)
    // 3: Table Header (colored fill, bold white 11pt, center/middle, thin border, wrap)
    // 4: Data row even (white fill, 10.5pt, left/middle, thin light border, wrap)
    // 5: Data row odd (zebra #F8FAFC fill, 10.5pt, left/middle, thin light border, wrap)
    // 6: Data row even centered (No / Persentase)
    // 7: Data row odd centered
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="4">
    <font><sz val="10.5"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="13"/><color rgb="${accentArgb}"/><name val="Calibri"/></font>
    <font><i/><sz val="9.5"/><color rgb="FF64748B"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="5">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="${accentArgb}"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>
  </fills>
  <borders count="3">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
    </border>
    <border>
      <left style="thin"><color rgb="FFE2E8F0"/></left>
      <right style="thin"><color rgb="FFE2E8F0"/></right>
      <top style="thin"><color rgb="FFE2E8F0"/></top>
      <bottom style="thin"><color rgb="FFE2E8F0"/></bottom>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="8">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
  </cellXfs>
</styleSheet>`;
}

function styleWorksheetXml(xml, colCount, totalRows, centeredCols) {
    // Add freeze panes (row 4) inside <sheetViews>
    xml = xml.replace(
        /<sheetViews>[\s\S]*?<\/sheetViews>/,
        '<sheetViews><sheetView workbookViewId="0"><pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    );

    // Style each row's cells & set row heights
    xml = xml.replace(/<row r="(\d+)"([^>]*)>([\s\S]*?)<\/row>/g, (full, rStr, attrs, inner) => {
        const r = Number(rStr);
        let htAttr = '';
        if (r === 1) htAttr = ' ht="28" customHeight="1"';
        else if (r === 2) htAttr = ' ht="19" customHeight="1"';
        else if (r === 4) htAttr = ' ht="26" customHeight="1"';
        else if (r >= 5) htAttr = ' ht="21" customHeight="1"';

        const styledInner = inner.replace(/<c r="([A-Z]+)\d+"([^>]*?)(\/>|>[\s\S]*?<\/c>)/g, (cf, colLetters, cAttrs, tail) => {
            const colIdx = XLSX.utils.decode_col(colLetters);
            let styleId = null;
            if (r === 1) styleId = 1;
            else if (r === 2) styleId = 2;
            else if (r === 4) styleId = 3;
            else if (r >= 5) {
                const isOdd = (r - 5) % 2 === 1;
                if (centeredCols.has(colIdx)) styleId = isOdd ? 7 : 6;
                else styleId = isOdd ? 5 : 4;
            }
            if (styleId === null) return cf;
            const cleanAttrs = cAttrs.replace(/\s+s="\d+"/g, '');
            return `<c r="${colLetters}${rStr}"${cleanAttrs} s="${styleId}"${tail}`;
        });

        const cleanRowAttrs = attrs.replace(/\s+ht="[^"]*"/g, '').replace(/\s+customHeight="[^"]*"/g, '');
        return `<row r="${rStr}"${cleanRowAttrs}${htAttr}>${styledInner}</row>`;
    });

    // Add autoFilter on row 4 header
    const lastCol = XLSX.utils.encode_col(Math.max(0, colCount - 1));
    const lastRow = Math.max(4, totalRows);
    const autoFilter = `<autoFilter ref="A4:${lastCol}${lastRow}"/>`;
    if (xml.includes('<pageMargins')) {
        xml = xml.replace('<pageMargins', autoFilter + '<pageMargins');
    } else {
        xml = xml.replace('</worksheet>', autoFilter + '</worksheet>');
    }
    return xml;
}

function buildStyledFormWorkbook(form, responses) {
    const questions = (form.fields || []).filter(f => f.type !== 'section');
    const accentArgb = normalizeHexRgb(form.theme_color, 'FF4F46E5');
    const exportedAt = formatWibDateTime(new Date().toISOString());

    // Sheet 1: Tanggapan
    const headers1 = ['No', 'Waktu Kirim (WIB)', 'Responden', ...questions.map(q => q.label)];
    const aoa1 = [
        [`ANKA FORM — ${form.title || 'Formulir'}`],
        [`Total: ${responses.length} tanggapan · Diexport: ${exportedAt}`],
        [],
        headers1
    ];
    responses.forEach((r, idx) => {
        const ans = r.answers || {};
        aoa1.push([
            idx + 1,
            formatWibDateTime(r.submitted_at),
            r.respondent_name || 'Anonim',
            ...questions.map(q => {
                const v = ans[q.id];
                return Array.isArray(v) ? v.join(', ') : (v === null || v === undefined ? '' : String(v));
            })
        ]);
    });

    const ws1 = XLSX.utils.aoa_to_sheet(aoa1);
    ws1['!merges'] = [
        { s: { r: 0, c: 0 }, e: { r: 0, c: Math.max(0, headers1.length - 1) } },
        { s: { r: 1, c: 0 }, e: { r: 1, c: Math.max(0, headers1.length - 1) } }
    ];
    ws1['!cols'] = headers1.map((h, ci) => {
        if (ci === 0) return { wch: 7 };
        if (ci === 1) return { wch: 25 };
        let maxLen = String(h || '').length;
        for (let ri = 4; ri < aoa1.length; ri++) {
            const len = String(aoa1[ri][ci] || '').length;
            if (len > maxLen) maxLen = len;
        }
        return { wch: Math.min(48, Math.max(16, maxLen + 4)) };
    });

    // Sheet 2: Ringkasan
    const headers2 = ['Pertanyaan', 'Jawaban / Pilihan', 'Jumlah', 'Persentase'];
    const aoa2 = [
        [`RINGKASAN — ${form.title || 'Formulir'}`],
        [`Total: ${responses.length} tanggapan · Diexport: ${exportedAt}`],
        [],
        headers2
    ];
    questions.forEach(q => {
        const vals = responses
            .map(r => (r.answers || {})[q.id])
            .filter(v => Array.isArray(v) ? v.length > 0 : (v !== undefined && v !== null && String(v).trim() !== ''));
        const counts = {};
        vals.forEach(v => {
            if (Array.isArray(v)) v.forEach(item => { counts[item] = (counts[item] || 0) + 1; });
            else counts[v] = (counts[v] || 0) + 1;
        });
        const total = vals.length || 1;
        const keys = Object.keys(counts);
        if (!keys.length) {
            aoa2.push([q.label, '-', 0, '0%']);
        } else {
            keys.forEach(k => {
                aoa2.push([q.label, k, counts[k], `${Math.round((counts[k] / total) * 100)}%`]);
            });
        }
    });

    const ws2 = XLSX.utils.aoa_to_sheet(aoa2);
    ws2['!merges'] = [
        { s: { r: 0, c: 0 }, e: { r: 0, c: 3 } },
        { s: { r: 1, c: 0 }, e: { r: 1, c: 3 } }
    ];
    ws2['!cols'] = [{ wch: 38 }, { wch: 34 }, { wch: 12 }, { wch: 14 }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws1, 'Tanggapan');
    XLSX.utils.book_append_sheet(wb, ws2, 'Ringkasan');

    const rawBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const cfb = XLSX.CFB.read(rawBuf, { type: 'buffer' });

    const stylesEntry = XLSX.CFB.find(cfb, 'xl/styles.xml');
    if (stylesEntry) {
        stylesEntry.content = Buffer.from(buildStylesXml(accentArgb), 'utf8');
        stylesEntry.size = stylesEntry.content.length;
    }

    const s1Entry = XLSX.CFB.find(cfb, 'xl/worksheets/sheet1.xml');
    if (s1Entry) {
        const xml1 = Buffer.from(s1Entry.content).toString('utf8');
        s1Entry.content = Buffer.from(styleWorksheetXml(xml1, headers1.length, aoa1.length, new Set([0, 1])), 'utf8');
        s1Entry.size = s1Entry.content.length;
    }

    const s2Entry = XLSX.CFB.find(cfb, 'xl/worksheets/sheet2.xml');
    if (s2Entry) {
        const xml2 = Buffer.from(s2Entry.content).toString('utf8');
        s2Entry.content = Buffer.from(styleWorksheetXml(xml2, headers2.length, aoa2.length, new Set([2, 3])), 'utf8');
        s2Entry.size = s2Entry.content.length;
    }

    return Buffer.from(XLSX.CFB.write(cfb, { type: 'buffer', fileType: 'zip' }));
}

module.exports = {
    formatWibDateTime,
    buildStyledFormWorkbook
};
