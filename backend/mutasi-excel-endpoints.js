const multer = require('multer');
const XLSX = require('xlsx');

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024 }
});

function parseIdNumber(raw) {
    if (raw === null || raw === undefined) return null;
    let s = String(raw).trim();
    if (!s) return null;
    s = s.replace(/\s*(DB|CR|D|K)\s*$/i, '').trim();
    s = s.replace(/[^\d.,-]/g, '');
    if (!s || s === '-' || s === '.' || s === ',') return null;

    const lastDot = s.lastIndexOf('.');
    const lastComma = s.lastIndexOf(',');

    if (lastComma > -1 && lastDot > -1) {
        if (lastComma > lastDot) {
            s = s.replace(/\./g, '').replace(',', '.');
        } else {
            s = s.replace(/,/g, '');
        }
    } else if (lastComma > -1) {
        const decLen = s.length - lastComma - 1;
        if (decLen === 2 || decLen === 1) {
            s = s.replace(/\./g, '').replace(',', '.');
        } else {
            s = s.replace(/,/g, '');
        }
    } else if (lastDot > -1) {
        const parts = s.split('.');
        const decLen = parts[parts.length - 1].length;
        if (parts.length > 2 || decLen === 3) {
            s = s.replace(/\./g, '');
        }
    }

    const num = Number(s);
    return Number.isFinite(num) ? num : null;
}

function isAmountToken(str) {
    if (!str) return false;
    const s = String(str).trim();
    return /^-?[\d]{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?(?:\s*(?:DB|CR|D|K))?$/i.test(s) && /\d/.test(s);
}

async function extractPdfRowsByPage(buffer) {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const loadingTask = pdfjs.getDocument({
        data: new Uint8Array(buffer),
        useSystemFonts: true,
        verbosity: 0
    });
    const pdf = await loadingTask.promise;
    const pages = [];
    let fullText = '';

    for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const content = await page.getTextContent();
        const items = [];
        for (const it of content.items || []) {
            const text = String(it.str || '').trim();
            if (!text) continue;
            const tr = it.transform || [1, 0, 0, 1, 0, 0];
            items.push({
                str: text,
                x: Number(tr[4]) || 0,
                y: Number(tr[5]) || 0,
                w: Number(it.width) || 0
            });
        }

        items.sort((a, b) => (b.y - a.y) || (a.x - b.x));
        const rows = [];
        for (const item of items) {
            let row = rows.find((r) => Math.abs(r.y - item.y) <= 2.8);
            if (!row) {
                row = { y: item.y, items: [] };
                rows.push(row);
            }
            row.items.push(item);
        }

        for (const row of rows) {
            row.items.sort((a, b) => a.x - b.x);
            row.text = row.items.map((i) => i.str).join(' ').replace(/\s+/g, ' ').trim();
        }

        fullText += rows.map((r) => r.text).join('\n') + '\n';
        pages.push({ pageNumber: p, rows });
    }

    try { await pdf.destroy(); } catch (_) {}
    return { pages, fullText, numPages: pdf.numPages };
}

function detectBank(fullText) {
    const upper = String(fullText || '').toUpperCase();
    if (upper.includes('BANK SYARIAH INDONESIA') || upper.includes('PT BANK SYARIAH INDONESIA') || /\bBSI\b/.test(upper)) {
        return 'bsi';
    }
    if (upper.includes('BANK MUAMALAT') || upper.includes('MUAMALAT INDONESIA') || /\bMADINA\b/.test(upper) || /\bMDIN\b/.test(upper)) {
        return 'muamalat';
    }
    if (upper.includes('BANK CENTRAL ASIA') || upper.includes('REKENING TAHAPAN') || upper.includes('KLIKBCA') || /\bBCA\b/.test(upper)) {
        return 'bca';
    }
    if (/\b\d{2}\/\d{2}\b.*\b(DB|CR)\b/.test(upper)) return 'bca';
    return 'bca';
}

function extractMetadata(fullText, bank) {
    const lines = String(fullText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const meta = {
        bank: bank.toUpperCase(),
        accountNumber: '-',
        accountName: '-',
        period: '-'
    };

    for (const line of lines.slice(0, 45)) {
        if (meta.accountNumber === '-') {
            const mAcc = line.match(/(?:NO\.?\s*REKENING|NOMOR\s*REKENING|REKENING|ACCOUNT\s*(?:NO|NUMBER)|NO\.?\s*REK)\s*[:\-]?\s*([0-9\- ]{6,24})/i);
            if (mAcc) meta.accountNumber = mAcc[1].replace(/\s+/g, '').trim();
        }
        if (meta.accountName === '-') {
            const mName = line.match(/(?:NAMA\s*(?:PEMILIK|NASABAH|REKENING)?|ACCOUNT\s*NAME)\s*[:\-]\s*([A-Z0-9 .,'&\/\-]{3,60})/i);
            if (mName && !/REKENING|PERIODE|MATA UANG/i.test(mName[1])) {
                meta.accountName = mName[1].trim();
            }
        }
        if (meta.period === '-') {
            const mPer = line.match(/(?:PERIODE|PERIOD|TANGGAL)\s*[:\-]?\s*(\d{1,2}[\/\- ]\w+[\/\- ]\d{2,4}\s*(?:s\.?d\.?|[-–]|to)\s*\d{1,2}[\/\- ]\w+[\/\- ]\d{2,4}|\w+\s+\d{4})/i);
            if (mPer) meta.period = mPer[1].trim();
        }
    }
    return meta;
}

function isNoiseLine(text) {
    const u = String(text || '').trim().toUpperCase();
    if (!u) return true;
    const patterns = [
        /^BERSAMBUNG KE HALAMAN/,
        /^HALAMAN\s+\d+/,
        /^PAGE\s+\d+/,
        /^CATATAN\s*:/,
        /^APABILA\s+NASABAH/,
        /^PT\s+BANK\s+(CENTRAL ASIA|SYARIAH INDONESIA|MUAMALAT)/,
        /^REKENING\s+TAHAPAN/,
        /^E-?STATEMENT/,
        /^NO\.?\s*REKENING/,
        /^PERIODE\b/,
        /^MATA\s+UANG/,
        /^SALDO\s+AWAL\b/,
        /^SALDO\s+AKHIR\b/,
        /^MUTASI\s+(CR|DB|KREDIT|DEBET|DEBIT)\b/,
        /^TOTAL\s+(MUTASI|DEBIT|DEBET|KREDIT)\b/
    ];
    return patterns.some((rx) => rx.test(u));
}

function parseBcaExact(pages) {
    const columns = ['TANGGAL', 'KETERANGAN', 'CBG', 'MUTASI', 'DB/CR', 'SALDO'];
    const rowsOut = [];
    let current = null;
    const dateStartRx = /^(\d{2}\/\d{2}(?:\/\d{2,4})?)$/;

    for (const page of pages) {
        let headerCols = null;

        for (const row of page.rows) {
            const text = row.text;
            const upper = text.toUpperCase();

            if (/TANGGAL/.test(upper) && (/KETERANGAN/.test(upper) || /URAIAN/.test(upper)) && /SALDO/.test(upper)) {
                headerCols = {};
                for (const it of row.items) {
                    const s = it.str.toUpperCase();
                    if (s.includes('TANGGAL')) headerCols.dateX = it.x;
                    else if (s.includes('KETERANGAN') || s.includes('URAIAN')) headerCols.descX = it.x;
                    else if (s.includes('CBG')) headerCols.cbgX = it.x;
                    else if (s.includes('MUTASI')) headerCols.mutasiX = it.x;
                    else if (s.includes('SALDO')) headerCols.saldoX = it.x;
                }
                continue;
            }

            if (isNoiseLine(text)) continue;

            const firstItem = row.items[0];
            const startsWithDate = firstItem && dateStartRx.test(firstItem.str) && (!headerCols?.dateX || Math.abs(firstItem.x - headerCols.dateX) < 35);

            if (startsWithDate) {
                if (current) rowsOut.push(current);

                let cbg = '';
                const descParts = [];
                const numericTokens = [];
                const restItems = row.items.slice(1);

                for (let i = 0; i < restItems.length; i++) {
                    const it = restItems[i];
                    const nextIt = restItems[i + 1];
                    const s = it.str.trim();

                    if (/^\d{4}$/.test(s) && headerCols?.cbgX && Math.abs(it.x - headerCols.cbgX) < 35) {
                        cbg = s;
                        continue;
                    }

                    if (isAmountToken(s)) {
                        let combined = s;
                        let flag = /\b(DB|CR)\b/i.test(s) ? s.match(/\b(DB|CR)\b/i)[1].toUpperCase() : '';
                        if (!flag && nextIt && /^(DB|CR)$/i.test(nextIt.str.trim())) {
                            flag = nextIt.str.trim().toUpperCase();
                            combined += ' ' + flag;
                            i++;
                        }
                        numericTokens.push({ val: parseIdNumber(combined), flag, x: it.x });
                    } else if (!/^(DB|CR)$/i.test(s)) {
                        descParts.push(s);
                    }
                }

                let mutasi = '';
                let mutasiType = '';
                let saldo = '';

                if (numericTokens.length >= 2) {
                    const last = numericTokens[numericTokens.length - 1];
                    const mut = numericTokens[numericTokens.length - 2];
                    saldo = last.val ?? '';
                    mutasi = mut.val ?? '';
                    mutasiType = mut.flag || '';
                } else if (numericTokens.length === 1) {
                    const tok = numericTokens[0];
                    if (tok.flag || (headerCols?.mutasiX && headerCols?.saldoX && Math.abs(tok.x - headerCols.mutasiX) < Math.abs(tok.x - headerCols.saldoX))) {
                        mutasi = tok.val ?? '';
                        mutasiType = tok.flag || '';
                    } else {
                        saldo = tok.val ?? '';
                    }
                }

                current = [firstItem.str, descParts.join(' ').trim(), cbg, mutasi, mutasiType, saldo];
            } else if (current) {
                const lineParts = [];
                for (let i = 0; i < row.items.length; i++) {
                    const it = row.items[i];
                    const s = it.str.trim();
                    const nextIt = row.items[i + 1];

                    if (isAmountToken(s) && headerCols?.mutasiX && it.x >= headerCols.mutasiX - 30) {
                        let combined = s;
                        let flag = /\b(DB|CR)\b/i.test(s) ? s.match(/\b(DB|CR)\b/i)[1].toUpperCase() : '';
                        if (!flag && nextIt && /^(DB|CR)$/i.test(nextIt.str.trim())) {
                            flag = nextIt.str.trim().toUpperCase();
                            combined += ' ' + flag;
                            i++;
                        }
                        const val = parseIdNumber(combined);
                        if (headerCols?.saldoX && Math.abs(it.x - headerCols.saldoX) < 40 && !flag) {
                            if (current[5] === '') current[5] = val ?? '';
                        } else {
                            if (current[3] === '') current[3] = val ?? '';
                            if (current[4] === '' && flag) current[4] = flag;
                        }
                    } else if (!/^(DB|CR)$/i.test(s)) {
                        lineParts.push(s);
                    }
                }
                if (lineParts.length > 0) {
                    current[1] = [current[1], lineParts.join(' ')].filter(Boolean).join(' ').trim();
                }
            }
        }
    }

    if (current) rowsOut.push(current);
    return { columns, rows: rowsOut };
}

function parseColumnarPdfExact(pages) {
    // Detect exact header columns from PDF (BSI / Muamalat) and map every cell by X coordinate
    let detectedHeaders = null;
    const rowsOut = [];
    let current = null;
    const dateStartRx = /^(\d{2}[\/\-]\d{2}[\/\-]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|Mei|May|Jun|Jul|Agu|Aug|Sep|Okt|Oct|Nov|Des|Dec)\s+\d{2,4})/i;

    const buildHeaderClusters = (rowItems) => {
        const clusters = [];
        for (const it of rowItems) {
            const prev = clusters[clusters.length - 1];
            if (prev && (it.x - prev.endX) <= 14) {
                prev.label += ' ' + it.str.trim();
                prev.endX = it.x + it.w;
            } else {
                clusters.push({ label: it.str.trim(), x: it.x, endX: it.x + it.w });
            }
        }
        return clusters;
    };

    for (const page of pages) {
        for (const row of page.rows) {
            const text = row.text;
            const upper = text.toUpperCase();

            if ((/TANGGAL|DATE|TGL/.test(upper)) && (/KETERANGAN|URAIAN|DESKRIPSI|DESCRIPTION|TRANSAKSI/.test(upper)) && (/DEBIT|DEBET|KREDIT|CREDIT|SALDO|BALANCE/.test(upper))) {
                const clusters = buildHeaderClusters(row.items);
                if (clusters.length >= 4 && !detectedHeaders) {
                    detectedHeaders = clusters;
                }
                continue;
            }

            if (isNoiseLine(text)) continue;

            if (!detectedHeaders) {
                detectedHeaders = [
                    { label: 'TANGGAL', x: 30 },
                    { label: 'NO. REFERENSI', x: 110 },
                    { label: 'KETERANGAN', x: 190 },
                    { label: 'DEBIT', x: 360 },
                    { label: 'KREDIT', x: 440 },
                    { label: 'SALDO', x: 520 }
                ];
            }

            const dateColX = detectedHeaders[0].x;
            const mDate = text.match(dateStartRx);
            const startsWithDate = Boolean(mDate) && Math.abs((row.items[0]?.x || 0) - dateColX) < 48;

            const nearestColIdx = (x, str) => {
                // Keep numeric tokens on numeric columns when possible
                let bestIdx = 0;
                let bestDist = Infinity;
                for (let c = 0; c < detectedHeaders.length; c++) {
                    const lbl = detectedHeaders[c].label.toUpperCase();
                    const isNumCol = /DEBIT|DEBET|KREDIT|CREDIT|SALDO|BALANCE|MUTASI|NOMINAL|JUMLAH/.test(lbl);
                    if (isAmountToken(str) && c > 0 && !isNumCol && detectedHeaders.some((h) => /DEBIT|DEBET|KREDIT|CREDIT|SALDO|BALANCE/.test(h.label.toUpperCase()))) {
                        continue;
                    }
                    const dist = Math.abs(x - detectedHeaders[c].x);
                    if (dist < bestDist) {
                        bestDist = dist;
                        bestIdx = c;
                    }
                }
                return bestIdx;
            };

            if (startsWithDate) {
                if (current) rowsOut.push(current);
                current = new Array(detectedHeaders.length).fill('');
                for (const it of row.items) {
                    const cIdx = nearestColIdx(it.x, it.str);
                    current[cIdx] = current[cIdx] ? `${current[cIdx]} ${it.str}`.trim() : it.str.trim();
                }
                // Convert numeric columns to actual numbers when parseable
                for (let c = 0; c < detectedHeaders.length; c++) {
                    const lbl = detectedHeaders[c].label.toUpperCase();
                    if (/DEBIT|DEBET|KREDIT|CREDIT|SALDO|BALANCE|MUTASI|NOMINAL|JUMLAH/.test(lbl) && current[c]) {
                        const n = parseIdNumber(current[c]);
                        if (n !== null) current[c] = n;
                    }
                }
            } else if (current) {
                // Continuation text belongs to description column (or nearest non-numeric column)
                let descColIdx = detectedHeaders.findIndex((h) => /KETERANGAN|URAIAN|DESKRIPSI|DESCRIPTION|TRANSAKSI/i.test(h.label));
                if (descColIdx < 0) descColIdx = Math.min(1, detectedHeaders.length - 1);
                const extra = row.items.map((it) => it.str.trim()).filter(Boolean).join(' ');
                if (extra) {
                    current[descColIdx] = [current[descColIdx], extra].filter(Boolean).join(' ').trim();
                }
            }
        }
    }

    if (current) rowsOut.push(current);
    const columns = (detectedHeaders || []).map((h) => h.label);
    return { columns, rows: rowsOut };
}

function parseCsvOrTxtExact(text, forcedBank) {
    const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const bank = forcedBank && forcedBank !== 'auto' ? forcedBank : detectBank(text);
    const metadata = extractMetadata(text, bank);

    const splitCsvLine = (line, delim) => {
        const out = [];
        let cur = '';
        let inQ = false;
        for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (ch === '"') inQ = !inQ;
            else if (ch === delim && !inQ) { out.push(cur.trim()); cur = ''; }
            else cur += ch;
        }
        out.push(cur.trim());
        return out;
    };

    const delim = (lines.find((l) => l.includes(';') || l.includes(',')) || '').includes(';') ? ';' : ',';
    let headerIdx = -1;
    let columns = [];

    for (let i = 0; i < Math.min(lines.length, 40); i++) {
        const cols = splitCsvLine(lines[i], delim);
        if (cols.some((c) => /TANGGAL|DATE/i.test(c)) && cols.some((c) => /KETERANGAN|URAIAN|DESKRIPSI/i.test(c))) {
            headerIdx = i;
            columns = cols;
            break;
        }
    }

    const rows = [];
    if (headerIdx >= 0) {
        for (let i = headerIdx + 1; i < lines.length; i++) {
            const cols = splitCsvLine(lines[i], delim);
            if (cols.length < 2) continue;
            if (!/\d{2}[\/\-]\d{2}/.test(cols[0] || '')) continue;
            const row = columns.map((h, idx) => {
                const raw = (cols[idx] ?? '').replace(/^"|"$/g, '').trim();
                if (/DEBIT|DEBET|KREDIT|CREDIT|SALDO|BALANCE|MUTASI|JUMLAH|AMOUNT/i.test(h) && raw) {
                    const n = parseIdNumber(raw);
                    return n !== null ? n : raw;
                }
                return raw;
            });
            rows.push(row);
        }
    }

    return { bank, metadata, columns, rows };
}

function buildMutasiStylesXml(accentArgb) {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="#,##0"/>
  </numFmts>
  <fonts count="2">
    <font><sz val="10.5"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="10.5"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="${accentArgb}"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="6">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;
}

function buildMutasiWorkbookBuffer(bank, columns, rows) {
    const bankUpper = String(bank || 'BCA').toUpperCase();
    const accentMap = {
        BCA: 'FF1D4ED8',
        BSI: 'FF0D9488',
        MUAMALAT: 'FF6D28D9'
    };
    const accentArgb = accentMap[bankUpper] || 'FF1D4ED8';

    const safeCols = Array.isArray(columns) && columns.length > 0 ? columns : ['TANGGAL', 'KETERANGAN', 'MUTASI', 'SALDO'];
    const safeRows = Array.isArray(rows) ? rows : [];
    const aoa = [safeCols, ...safeRows];

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(aoa);

    // Auto-fit column widths neatly based on actual content
    ws['!cols'] = safeCols.map((colName, cIdx) => {
        let maxLen = String(colName || '').length + 4;
        for (let r = 0; r < Math.min(safeRows.length, 300); r++) {
            const val = safeRows[r]?.[cIdx];
            const len = String(val ?? '').length;
            if (len > maxLen) maxLen = len;
        }
        const isDesc = /KETERANGAN|URAIAN|DESKRIPSI|DESCRIPTION/i.test(String(colName));
        return { wch: Math.min(isDesc ? 55 : 26, Math.max(10, maxLen + 2)) };
    });

    ws['!rows'] = [{ hpt: 25 }];
    for (let i = 0; i < safeRows.length; i++) {
        ws['!rows'].push({ hpt: 22 });
    }

    XLSX.utils.book_append_sheet(wb, ws, 'Mutasi');

    const rawBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const cfb = XLSX.CFB.read(rawBuf, { type: 'buffer' });

    const stylesEntry = XLSX.CFB.find(cfb, 'xl/styles.xml');
    if (stylesEntry) {
        stylesEntry.content = Buffer.from(buildMutasiStylesXml(accentArgb), 'utf8');
        stylesEntry.size = stylesEntry.content.length;
    }

    const s1Entry = XLSX.CFB.find(cfb, 'xl/worksheets/sheet1.xml');
    if (s1Entry) {
        const xml = Buffer.from(s1Entry.content).toString('utf8');
        const styled = xml.replace(/<c r="([A-Z]+)(\d+)"([^>]*)>/g, (full, colLetters, rowStr, attrs) => {
            const r = parseInt(rowStr, 10) - 1;
            let c = 0;
            for (let i = 0; i < colLetters.length; i++) {
                c = c * 26 + (colLetters.charCodeAt(i) - 64);
            }
            c -= 1;
            let sIdx = 2;
            if (r === 0) {
                sIdx = 1;
            } else {
                const odd = (r - 1) % 2 === 1;
                const val = safeRows[r - 1]?.[c];
                const isNum = typeof val === 'number';
                sIdx = isNum ? (odd ? 5 : 4) : (odd ? 3 : 2);
            }
            const cleaned = attrs.replace(/\s+s="\d+"/g, '');
            return `<c r="${colLetters}${rowStr}" s="${sIdx}"${cleaned}>`;
        });
        s1Entry.content = Buffer.from(styled, 'utf8');
        s1Entry.size = s1Entry.content.length;
    }

    return Buffer.from(XLSX.CFB.write(cfb, { type: 'buffer', fileType: 'zip' }));
}

function addMutasiExcelEndpoints(app, authenticateToken) {
    app.post('/api/mutasi/parse', authenticateToken, upload.single('file'), async (req, res) => {
        try {
            if (!req.file) {
                return res.status(400).json({ error: 'File mutasi rekening belum dipilih.' });
            }

            const forcedBank = String(req.body?.bank || 'auto').toLowerCase();
            const fileName = String(req.file.originalname || '').toLowerCase();
            const isPdf = fileName.endsWith('.pdf') || req.file.mimetype === 'application/pdf';

            let bank = forcedBank;
            let metadata;
            let columns = [];
            let rows = [];

            if (isPdf) {
                const { pages, fullText, numPages } = await extractPdfRowsByPage(req.file.buffer);
                bank = (forcedBank && forcedBank !== 'auto') ? forcedBank : detectBank(fullText);
                metadata = extractMetadata(fullText, bank);
                metadata.numPages = numPages;
                metadata.fileName = req.file.originalname;

                const parsed = bank === 'bca' ? parseBcaExact(pages) : parseColumnarPdfExact(pages);
                columns = parsed.columns;
                rows = parsed.rows;
            } else {
                const text = req.file.buffer.toString('utf8');
                const parsed = parseCsvOrTxtExact(text, forcedBank);
                bank = parsed.bank;
                metadata = parsed.metadata;
                metadata.fileName = req.file.originalname;
                columns = parsed.columns;
                rows = parsed.rows;
            }

            return res.json({
                success: true,
                bank,
                metadata,
                columns,
                rows
            });
        } catch (err) {
            console.error('[MutasiExcel] Parse error:', err);
            return res.status(500).json({ error: 'Gagal memproses file mutasi: ' + err.message });
        }
    });

    app.post('/api/mutasi/export-excel', authenticateToken, async (req, res) => {
        try {
            const { bank = 'bca', columns = [], rows = [] } = req.body || {};
            if (!Array.isArray(rows) || rows.length === 0) {
                return res.status(400).json({ error: 'Tidak ada data transaksi untuk diexport.' });
            }

            const buffer = buildMutasiWorkbookBuffer(bank, columns, rows);
            const safeBank = String(bank || 'mutasi').toUpperCase().replace(/[^A-Z0-9]/g, '');
            const today = new Date().toISOString().slice(0, 10);
            const outName = `Mutasi_${safeBank}_${today}.xlsx`;

            res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            res.setHeader('Content-Disposition', `attachment; filename="${outName}"`);
            return res.send(buffer);
        } catch (err) {
            console.error('[MutasiExcel] Export error:', err);
            return res.status(500).json({ error: 'Gagal membuat file Excel: ' + err.message });
        }
    });
}

module.exports = { addMutasiExcelEndpoints };
