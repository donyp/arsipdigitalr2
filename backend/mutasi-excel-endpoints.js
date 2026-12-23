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

    // Format Indonesia: 1.250.000,00 atau Inggris: 1,250,000.00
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

        // Group items into visual rows by Y coordinate (top-to-bottom)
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
    // Heuristic fallback based on date/DB/CR pattern
    if (/\b\d{2}\/\d{2}\b.*\b(DB|CR)\b/.test(upper)) return 'bca';
    return 'bca';
}

function extractMetadata(fullText, bank) {
    const lines = String(fullText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const meta = {
        bank: bank.toUpperCase(),
        accountNumber: '-',
        accountName: '-',
        period: '-',
        currency: 'IDR',
        openingBalance: null,
        closingBalance: null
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
        const mOpen = line.match(/SALDO\s*AWAL\s*[:\-]?\s*([\d.,]+)/i);
        if (mOpen && meta.openingBalance === null) {
            meta.openingBalance = parseIdNumber(mOpen[1]);
        }
        const mClose = line.match(/SALDO\s*AKHIR\s*[:\-]?\s*([\d.,]+)/i);
        if (mClose) {
            meta.closingBalance = parseIdNumber(mClose[1]);
        }
    }

    // Also scan last 25 lines for SALDO AKHIR
    for (const line of lines.slice(-25)) {
        const mClose = line.match(/SALDO\s*AKHIR\s*[:\-]?\s*([\d.,]+)/i);
        if (mClose) {
            meta.closingBalance = parseIdNumber(mClose[1]);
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
        /^TANGGAL\s+KETERANGAN/,
        /^TANGGAL\s+URAIAN/,
        /^DATE\s+DESCRIPTION/,
        /^SALDO\s+AWAL\b/,
        /^SALDO\s+AKHIR\b/,
        /^MUTASI\s+(CR|DB|KREDIT|DEBET|DEBIT)\b/,
        /^TOTAL\s+(MUTASI|DEBIT|DEBET|KREDIT)\b/,
        /^CATATAN\s*:/,
        /^APABILA\s+NASABAH/,
        /^PT\s+BANK\s+(CENTRAL ASIA|SYARIAH INDONESIA|MUAMALAT)/,
        /^REKENING\s+TAHAPAN/,
        /^E-?STATEMENT/,
        /^NO\.?\s*REKENING/,
        /^PERIODE\b/,
        /^MATA\s+UANG/
    ];
    return patterns.some((rx) => rx.test(u));
}

function parseBcaPages(pages) {
    const transactions = [];
    let current = null;

    // BCA statement rows start with DD/MM (or DD/MM/YYYY)
    const dateStartRx = /^(\d{2}\/\d{2}(?:\/\d{2,4})?)$/;

    for (const page of pages) {
        let headerCols = null;

        for (const row of page.rows) {
            const text = row.text;
            const upper = text.toUpperCase();

            // Detect BCA header column X positions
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
                if (current) transactions.push(current);

                const dateStr = firstItem.str;
                let cbg = '';
                let descParts = [];
                let debit = 0;
                let kredit = 0;
                let saldo = null;

                // Separate right-side numeric tokens vs description items
                const restItems = row.items.slice(1);
                const numericTokens = [];
                for (let i = 0; i < restItems.length; i++) {
                    const it = restItems[i];
                    const nextIt = restItems[i + 1];
                    const s = it.str.trim();

                    if (/^\d{4}$/.test(s) && headerCols?.cbgX && Math.abs(it.x - headerCols.cbgX) < 35) {
                        cbg = s;
                        continue;
                    }

                    // Handle "1.000.000,00 DB" split across 2 items
                    if (isAmountToken(s)) {
                        let combined = s;
                        let isDb = /\bDB\b/i.test(s);
                        let isCr = /\bCR\b/i.test(s);
                        if (!isDb && !isCr && nextIt && /^(DB|CR)$/i.test(nextIt.str.trim())) {
                            combined += ' ' + nextIt.str.trim();
                            isDb = /^DB$/i.test(nextIt.str.trim());
                            isCr = /^CR$/i.test(nextIt.str.trim());
                            i++;
                        }
                        numericTokens.push({
                            val: parseIdNumber(combined),
                            isDb,
                            isCr,
                            x: it.x
                        });
                    } else if (!/^(DB|CR)$/i.test(s)) {
                        descParts.push(s);
                    }
                }

                // Assign numeric tokens to mutasi (DB/CR) and saldo
                if (numericTokens.length >= 2) {
                    const last = numericTokens[numericTokens.length - 1];
                    const mut = numericTokens[numericTokens.length - 2];
                    saldo = last.val;
                    if (mut.isDb) debit = mut.val || 0;
                    else kredit = mut.val || 0;
                } else if (numericTokens.length === 1) {
                    const tok = numericTokens[0];
                    if (tok.isDb) debit = tok.val || 0;
                    else if (tok.isCr || (headerCols?.mutasiX && headerCols?.saldoX && Math.abs(tok.x - headerCols.mutasiX) < Math.abs(tok.x - headerCols.saldoX))) {
                        kredit = tok.val || 0;
                    } else {
                        saldo = tok.val;
                    }
                }

                current = {
                    tanggal: dateStr,
                    keterangan: descParts.join(' ').trim(),
                    ref: cbg,
                    debit,
                    kredit,
                    saldo
                };
            } else if (current) {
                // Continuation line for current transaction
                const lineParts = [];
                for (let i = 0; i < row.items.length; i++) {
                    const it = row.items[i];
                    const s = it.str.trim();
                    const nextIt = row.items[i + 1];

                    if (isAmountToken(s) && headerCols?.mutasiX && it.x >= headerCols.mutasiX - 30) {
                        let combined = s;
                        let isDb = /\bDB\b/i.test(s);
                        let isCr = /\bCR\b/i.test(s);
                        if (!isDb && !isCr && nextIt && /^(DB|CR)$/i.test(nextIt.str.trim())) {
                            combined += ' ' + nextIt.str.trim();
                            isDb = /^DB$/i.test(nextIt.str.trim());
                            isCr = /^CR$/i.test(nextIt.str.trim());
                            i++;
                        }
                        const val = parseIdNumber(combined);
                        if (headerCols?.saldoX && Math.abs(it.x - headerCols.saldoX) < 40 && !isDb && !isCr) {
                            if (current.saldo === null) current.saldo = val;
                        } else if (isDb) {
                            current.debit = val || 0;
                        } else if (isCr) {
                            current.kredit = val || 0;
                        }
                    } else if (!/^(DB|CR)$/i.test(s)) {
                        lineParts.push(s);
                    }
                }
                if (lineParts.length > 0) {
                    current.keterangan = [current.keterangan, lineParts.join(' ')].filter(Boolean).join(' ').trim();
                }
            }
        }
    }

    if (current) transactions.push(current);
    return transactions;
}

function parseColumnarBankPages(pages, bank) {
    // Supports BSI & Bank Muamalat (explicit Debit, Kredit, Saldo columns)
    const transactions = [];
    let current = null;
    const dateStartRx = /^(\d{2}[\/\-]\d{2}[\/\-]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|Mei|May|Jun|Jul|Agu|Aug|Sep|Okt|Oct|Nov|Des|Dec)\s+\d{2,4})/i;

    let lastCols = null;

    for (const page of pages) {
        let cols = lastCols;

        for (const row of page.rows) {
            const text = row.text;
            const upper = text.toUpperCase();

            // Detect column header row
            if ((/TANGGAL|DATE|TGL/.test(upper)) && (/KETERANGAN|URAIAN|DESKRIPSI|DESCRIPTION|TRANSAKSI/.test(upper)) && (/DEBIT|DEBET|KREDIT|CREDIT|SALDO|BALANCE/.test(upper))) {
                cols = {};
                for (const it of row.items) {
                    const s = it.str.toUpperCase();
                    if (/TANGGAL|DATE|TGL/.test(s)) cols.dateX = it.x;
                    else if (/NO\.?\s*REF|REFERENSI|REF/.test(s)) cols.refX = it.x;
                    else if (/KETERANGAN|URAIAN|DESKRIPSI|DESCRIPTION/.test(s)) cols.descX = it.x;
                    else if (/DEBIT|DEBET|KELUAR/.test(s)) cols.debitX = it.x;
                    else if (/KREDIT|CREDIT|MASUK/.test(s)) cols.kreditX = it.x;
                    else if (/SALDO|BALANCE/.test(s)) cols.saldoX = it.x;
                }
                lastCols = cols;
                continue;
            }

            if (isNoiseLine(text)) continue;

            const firstStr = row.items[0]?.str || '';
            const mDate = text.match(dateStartRx);
            const startsWithDate = Boolean(mDate) && (!cols?.dateX || Math.abs((row.items[0]?.x || 0) - cols.dateX) < 45);

            if (startsWithDate) {
                if (current) transactions.push(current);

                let dateVal = mDate[1];
                let refParts = [];
                let descParts = [];
                let debit = 0;
                let kredit = 0;
                let saldo = null;

                // Optional time right after date (e.g. "08:30:12")
                let idxStart = 1;
                if (row.items[1] && /^\d{2}:\d{2}(:\d{2})?$/.test(row.items[1].str.trim())) {
                    dateVal += ' ' + row.items[1].str.trim();
                    idxStart = 2;
                }

                const amountCandidates = [];
                for (let i = idxStart; i < row.items.length; i++) {
                    const it = row.items[i];
                    const s = it.str.trim();
                    if (isAmountToken(s)) {
                        amountCandidates.push({
                            val: parseIdNumber(s),
                            isDb: /\b(DB|D)\b/i.test(s),
                            isCr: /\b(CR|K)\b/i.test(s),
                            x: it.x
                        });
                    } else if (cols?.refX && Math.abs(it.x - cols.refX) < 40 && /^[A-Z0-9\-\/]{4,24}$/i.test(s)) {
                        refParts.push(s);
                    } else if (!/^(DB|CR|D|K)$/i.test(s)) {
                        descParts.push(s);
                    }
                }

                // Map amounts using X-coordinate distance to Debit / Kredit / Saldo headers
                if (cols && (cols.debitX !== undefined || cols.kreditX !== undefined) && cols.saldoX !== undefined) {
                    for (const cand of amountCandidates) {
                        const distDebit = cols.debitX !== undefined ? Math.abs(cand.x - cols.debitX) : 9999;
                        const distKredit = cols.kreditX !== undefined ? Math.abs(cand.x - cols.kreditX) : 9999;
                        const distSaldo = Math.abs(cand.x - cols.saldoX);

                        if (distSaldo <= distDebit && distSaldo <= distKredit) {
                            saldo = cand.val;
                        } else if (cand.isDb || distDebit < distKredit) {
                            debit = cand.val || 0;
                        } else {
                            kredit = cand.val || 0;
                        }
                    }
                } else if (amountCandidates.length >= 3) {
                    debit = amountCandidates[amountCandidates.length - 3].val || 0;
                    kredit = amountCandidates[amountCandidates.length - 2].val || 0;
                    saldo = amountCandidates[amountCandidates.length - 1].val;
                } else if (amountCandidates.length === 2) {
                    const mut = amountCandidates[0];
                    saldo = amountCandidates[1].val;
                    if (mut.isDb) debit = mut.val || 0;
                    else if (mut.isCr) kredit = mut.val || 0;
                    else if (bank === 'bsi' || bank === 'muamalat') kredit = mut.val || 0;
                } else if (amountCandidates.length === 1) {
                    saldo = amountCandidates[0].val;
                }

                current = {
                    tanggal: dateVal,
                    keterangan: descParts.join(' ').trim(),
                    ref: refParts.join(' ').trim(),
                    debit,
                    kredit,
                    saldo
                };
            } else if (current) {
                const extraParts = [];
                for (const it of row.items) {
                    const s = it.str.trim();
                    if (!isAmountToken(s) && !/^(DB|CR|D|K)$/i.test(s)) {
                        extraParts.push(s);
                    }
                }
                if (extraParts.length > 0) {
                    current.keterangan = [current.keterangan, extraParts.join(' ')].filter(Boolean).join(' ').trim();
                }
            }
        }
    }

    if (current) transactions.push(current);
    return transactions;
}

function parseCsvOrTxtMutasi(text, forcedBank) {
    const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const detected = forcedBank && forcedBank !== 'auto' ? forcedBank : detectBank(text);
    const metadata = extractMetadata(text, detected);
    const transactions = [];

    const splitCsvLine = (line, delim) => {
        const out = [];
        let cur = '';
        let inQ = false;
        for (let i = 0; i < line.length; i++) {
            const ch = line[i];
            if (ch === '"') {
                inQ = !inQ;
            } else if (ch === delim && !inQ) {
                out.push(cur.trim());
                cur = '';
            } else {
                cur += ch;
            }
        }
        out.push(cur.trim());
        return out;
    };

    const delim = (lines.find((l) => l.includes(';') || l.includes(',')) || '').includes(';') ? ';' : ',';
    let headerIdx = -1;
    let colIdx = { date: 0, desc: 1, ref: -1, debit: -1, kredit: -1, mutasi: -1, type: -1, saldo: -1 };

    for (let i = 0; i < Math.min(lines.length, 40); i++) {
        const cols = splitCsvLine(lines[i], delim).map((c) => c.toUpperCase());
        if (cols.some((c) => /TANGGAL|DATE/.test(c)) && cols.some((c) => /KETERANGAN|URAIAN|DESKRIPSI/.test(c))) {
            headerIdx = i;
            cols.forEach((c, idx) => {
                if (/TANGGAL|DATE/.test(c)) colIdx.date = idx;
                else if (/KETERANGAN|URAIAN|DESKRIPSI/.test(c)) colIdx.desc = idx;
                else if (/CBG|CABANG|REF/.test(c)) colIdx.ref = idx;
                else if (/DEBIT|DEBET|KELUAR/.test(c)) colIdx.debit = idx;
                else if (/KREDIT|CREDIT|MASUK/.test(c)) colIdx.kredit = idx;
                else if (/MUTASI|JUMLAH|AMOUNT/.test(c)) colIdx.mutasi = idx;
                else if (/TIPE|JENIS|DB\/CR/.test(c)) colIdx.type = idx;
                else if (/SALDO|BALANCE/.test(c)) colIdx.saldo = idx;
            });
            break;
        }
    }

    for (let i = headerIdx + 1; i < lines.length; i++) {
        const cols = splitCsvLine(lines[i], delim);
        if (cols.length < 3) continue;
        const tgl = cols[colIdx.date] || '';
        if (!/\d{2}[\/\-]\d{2}/.test(tgl)) continue;

        let debit = 0;
        let kredit = 0;
        if (colIdx.debit >= 0 || colIdx.kredit >= 0) {
            debit = colIdx.debit >= 0 ? (parseIdNumber(cols[colIdx.debit]) || 0) : 0;
            kredit = colIdx.kredit >= 0 ? (parseIdNumber(cols[colIdx.kredit]) || 0) : 0;
        } else if (colIdx.mutasi >= 0) {
            const rawMut = cols[colIdx.mutasi] || '';
            const val = parseIdNumber(rawMut) || 0;
            const flag = (colIdx.type >= 0 ? cols[colIdx.type] : rawMut).toUpperCase();
            if (/DB|DEBIT|DEBET|\bD\b/.test(flag)) debit = val;
            else kredit = val;
        }

        transactions.push({
            tanggal: tgl,
            keterangan: (cols[colIdx.desc] || '').replace(/^"|"$/g, ''),
            ref: colIdx.ref >= 0 ? (cols[colIdx.ref] || '') : '',
            debit,
            kredit,
            saldo: colIdx.saldo >= 0 ? parseIdNumber(cols[colIdx.saldo]) : null
        });
    }

    return { bank: detected, metadata, transactions };
}

function reconcileTransactions(transactions, metadata) {
    let totalDebit = 0;
    let totalKredit = 0;
    let mismatchCount = 0;

    // Infer opening balance from first transaction if missing
    let prevSaldo = metadata.openingBalance;
    if (prevSaldo === null && transactions.length > 0 && transactions[0].saldo !== null) {
        prevSaldo = transactions[0].saldo - (transactions[0].kredit || 0) + (transactions[0].debit || 0);
        metadata.openingBalance = prevSaldo;
    }

    const verified = transactions.map((tx, idx) => {
        const debit = Number(tx.debit) || 0;
        const kredit = Number(tx.kredit) || 0;
        const saldo = tx.saldo !== null && tx.saldo !== undefined ? Number(tx.saldo) : null;
        totalDebit += debit;
        totalKredit += kredit;

        let statusCek = 'OK';
        if (prevSaldo !== null && saldo !== null) {
            const expected = prevSaldo + kredit - debit;
            if (Math.abs(expected - saldo) > 1.5) {
                statusCek = 'Cek Selisih';
                mismatchCount++;
            }
        }
        if (saldo !== null) prevSaldo = saldo;

        return {
            no: idx + 1,
            tanggal: tx.tanggal || '',
            keterangan: tx.keterangan || '',
            ref: tx.ref || '',
            debit,
            kredit,
            saldo,
            status_cek: statusCek
        };
    });

    const lastSaldo = verified.length > 0 ? verified[verified.length - 1].saldo : metadata.closingBalance;
    if (metadata.closingBalance === null && lastSaldo !== null) {
        metadata.closingBalance = lastSaldo;
    }

    return {
        transactions: verified,
        summary: {
            totalTransactions: verified.length,
            totalDebit,
            totalKredit,
            netFlow: totalKredit - totalDebit,
            openingBalance: metadata.openingBalance,
            closingBalance: metadata.closingBalance,
            mismatchCount
        }
    };
}

function buildMutasiStylesXml(accentArgb) {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1">
    <numFmt numFmtId="164" formatCode="#,##0"/>
  </numFmts>
  <fonts count="6">
    <font><sz val="10.5"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="14"/><color rgb="${accentArgb}"/><name val="Calibri"/></font>
    <font><i/><sz val="9.5"/><color rgb="FF64748B"/><name val="Calibri"/></font>
    <font><b/><sz val="10.5"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10.5"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="10.5"/><color rgb="FFB91C1C"/><name val="Calibri"/></font>
  </fonts>
  <fills count="5">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="${accentArgb}"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
  </fills>
  <borders count="3">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FF94A3B8"/></left>
      <right style="thin"><color rgb="FF94A3B8"/></right>
      <top style="medium"><color rgb="FF334155"/></top>
      <bottom style="double"><color rgb="FF334155"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="13">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="4" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="4" fillId="4" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
</styleSheet>`;
}

function buildMutasiWorkbookBuffer(bank, metadata, transactions) {
    const bankUpper = String(bank || metadata?.bank || 'BCA').toUpperCase();
    const accentMap = {
        BCA: 'FF1D4ED8',
        BSI: 'FF0D9488',
        MUAMALAT: 'FF6D28D9'
    };
    const accentArgb = accentMap[bankUpper] || 'FF1D4ED8';

    const reconciled = reconcileTransactions(transactions || [], metadata || {});
    const rows = reconciled.transactions;
    const summary = reconciled.summary;

    const wb = XLSX.utils.book_new();

    // Sheet 1: Mutasi Rekening
    const aoa = [
        [`LAPORAN MUTASI REKENING — BANK ${bankUpper}`],
        [`No. Rekening: ${metadata?.accountNumber || '-'}  |  Pemilik: ${metadata?.accountName || '-'}  |  Periode: ${metadata?.period || '-'}`],
        [],
        ['No', 'Tanggal', 'Keterangan / Uraian', 'Cabang / Ref', 'Debit (Keluar)', 'Kredit (Masuk)', 'Saldo', 'Status Cek']
    ];

    const headerRowIdx = 3; // 0-indexed row 4
    rows.forEach((tx) => {
        aoa.push([
            tx.no,
            tx.tanggal,
            tx.keterangan,
            tx.ref || '-',
            tx.debit || 0,
            tx.kredit || 0,
            tx.saldo !== null ? tx.saldo : '',
            tx.status_cek || 'OK'
        ]);
    });

    const firstDataExcelRow = headerRowIdx + 2; // 1-based row 5
    const lastDataExcelRow = firstDataExcelRow + Math.max(0, rows.length - 1);
    const totalRowIdx = aoa.length;
    aoa.push([
        '',
        '',
        'TOTAL MUTASI',
        `${rows.length} Transaksi`,
        rows.length > 0 ? { f: `SUM(E${firstDataExcelRow}:E${lastDataExcelRow})` } : 0,
        rows.length > 0 ? { f: `SUM(F${firstDataExcelRow}:F${lastDataExcelRow})` } : 0,
        summary.closingBalance !== null ? summary.closingBalance : '',
        summary.mismatchCount === 0 ? 'Balance OK' : `${summary.mismatchCount} Selisih`
    ]);

    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!merges'] = [
        { s: { r: 0, c: 0 }, e: { r: 0, c: 7 } },
        { s: { r: 1, c: 0 }, e: { r: 1, c: 7 } }
    ];
    ws['!cols'] = [
        { wch: 6 },
        { wch: 18 },
        { wch: 52 },
        { wch: 16 },
        { wch: 18 },
        { wch: 18 },
        { wch: 20 },
        { wch: 14 }
    ];
    ws['!rows'] = [{ hpt: 28 }, { hpt: 20 }, { hpt: 10 }, { hpt: 26 }];
    for (let r = headerRowIdx + 1; r < totalRowIdx; r++) {
        ws['!rows'].push({ hpt: 24 });
    }
    ws['!rows'].push({ hpt: 26 });

    // Apply styles
    const setStyle = (r, c, s) => {
        const ref = XLSX.utils.encode_cell({ r, c });
        if (ws[ref]) ws[ref].s = s;
    };
    setStyle(0, 0, 1);
    setStyle(1, 0, 2);
    for (let c = 0; c < 8; c++) setStyle(headerRowIdx, c, 3);

    for (let i = 0; i < rows.length; i++) {
        const r = headerRowIdx + 1 + i;
        const odd = i % 2 === 1;
        setStyle(r, 0, odd ? 7 : 6);
        setStyle(r, 1, odd ? 7 : 6);
        setStyle(r, 2, odd ? 5 : 4);
        setStyle(r, 3, odd ? 7 : 6);
        setStyle(r, 4, odd ? 9 : 8);
        setStyle(r, 5, odd ? 9 : 8);
        setStyle(r, 6, odd ? 9 : 8);
        setStyle(r, 7, rows[i].status_cek !== 'OK' ? 12 : (odd ? 7 : 6));
    }

    for (let c = 0; c < 8; c++) {
        setStyle(totalRowIdx, c, (c >= 4 && c <= 6) ? 11 : 10);
    }

    XLSX.utils.book_append_sheet(wb, ws, 'Mutasi Rekening');

    // Sheet 2: Ringkasan
    const sumAoa = [
        [`RINGKASAN MUTASI REKENING — BANK ${bankUpper}`],
        [],
        ['Parameter', 'Nilai'],
        ['Bank', bankUpper],
        ['Nomor Rekening', metadata?.accountNumber || '-'],
        ['Nama Pemilik', metadata?.accountName || '-'],
        ['Periode', metadata?.period || '-'],
        ['Jumlah Transaksi', summary.totalTransactions],
        ['Saldo Awal', summary.openingBalance ?? '-'],
        ['Total Kredit (Masuk)', summary.totalKredit],
        ['Total Debit (Keluar)', summary.totalDebit],
        ['Selisih Bersih (Net)', summary.netFlow],
        ['Saldo Akhir', summary.closingBalance ?? '-'],
        ['Status Rekonsiliasi', summary.mismatchCount === 0 ? 'Akurat (0 selisih)' : `Perlu cek (${summary.mismatchCount} baris selisih)`]
    ];
    const wsSum = XLSX.utils.aoa_to_sheet(sumAoa);
    wsSum['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }];
    wsSum['!cols'] = [{ wch: 26 }, { wch: 36 }];
    wsSum['!rows'] = [{ hpt: 28 }, { hpt: 10 }, { hpt: 24 }];
    if (wsSum['A1']) wsSum['A1'].s = 1;
    if (wsSum['A3']) wsSum['A3'].s = 3;
    if (wsSum['B3']) wsSum['B3'].s = 3;
    for (let r = 3; r < sumAoa.length; r++) {
        const odd = r % 2 === 1;
        const aRef = XLSX.utils.encode_cell({ r, c: 0 });
        const bRef = XLSX.utils.encode_cell({ r, c: 1 });
        if (wsSum[aRef]) wsSum[aRef].s = odd ? 5 : 4;
        if (wsSum[bRef]) {
            const isNum = typeof sumAoa[r][1] === 'number' && r >= 8;
            wsSum[bRef].s = isNum ? (odd ? 9 : 8) : (odd ? 5 : 4);
        }
    }
    XLSX.utils.book_append_sheet(wb, wsSum, 'Ringkasan');

    // Inject custom OOXML styles.xml and cell style indices via XLSX.CFB (matching anka-form-xlsx.js)
    const rawBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const cfb = XLSX.CFB.read(rawBuf, { type: 'buffer' });

    const stylesEntry = XLSX.CFB.find(cfb, 'xl/styles.xml');
    if (stylesEntry) {
        stylesEntry.content = Buffer.from(buildMutasiStylesXml(accentArgb), 'utf8');
        stylesEntry.size = stylesEntry.content.length;
    }

    const applyXmlCellStyles = (xml, styleResolver) => {
        return xml.replace(/<c r="([A-Z]+)(\d+)"([^>]*)>/g, (full, colLetters, rowStr, attrs) => {
            const rowNum = parseInt(rowStr, 10) - 1; // 0-based
            let colIdx = 0;
            for (let i = 0; i < colLetters.length; i++) {
                colIdx = colIdx * 26 + (colLetters.charCodeAt(i) - 64);
            }
            colIdx -= 1;
            const sIdx = styleResolver(rowNum, colIdx);
            if (sIdx === null || sIdx === undefined) return full;
            const cleaned = attrs.replace(/\s+s="\d+"/g, '');
            return `<c r="${colLetters}${rowStr}" s="${sIdx}"${cleaned}>`;
        });
    };

    const s1Entry = XLSX.CFB.find(cfb, 'xl/worksheets/sheet1.xml');
    if (s1Entry) {
        const xml1 = Buffer.from(s1Entry.content).toString('utf8');
        const styled1 = applyXmlCellStyles(xml1, (r, c) => {
            if (r === 0 && c === 0) return 1;
            if (r === 1 && c === 0) return 2;
            if (r === headerRowIdx) return 3;
            if (r === totalRowIdx) return (c >= 4 && c <= 6) ? 11 : 10;
            if (r > headerRowIdx && r < totalRowIdx) {
                const i = r - (headerRowIdx + 1);
                const odd = i % 2 === 1;
                if (c === 2) return odd ? 5 : 4;
                if (c >= 4 && c <= 6) return odd ? 9 : 8;
                if (c === 7 && rows[i]?.status_cek !== 'OK') return 12;
                return odd ? 7 : 6;
            }
            return null;
        });
        s1Entry.content = Buffer.from(styled1, 'utf8');
        s1Entry.size = s1Entry.content.length;
    }

    const s2Entry = XLSX.CFB.find(cfb, 'xl/worksheets/sheet2.xml');
    if (s2Entry) {
        const xml2 = Buffer.from(s2Entry.content).toString('utf8');
        const styled2 = applyXmlCellStyles(xml2, (r, c) => {
            if (r === 0 && c === 0) return 1;
            if (r === 2) return 3;
            if (r >= 3) {
                const odd = r % 2 === 1;
                if (c === 1 && typeof sumAoa[r]?.[1] === 'number' && r >= 8) {
                    return odd ? 9 : 8;
                }
                return odd ? 5 : 4;
            }
            return null;
        });
        s2Entry.content = Buffer.from(styled2, 'utf8');
        s2Entry.size = s2Entry.content.length;
    }

    return { buffer: Buffer.from(XLSX.CFB.write(cfb, { type: 'buffer', fileType: 'zip' })) };
}

function addMutasiExcelEndpoints(app, authenticateToken) {
    // POST /api/mutasi/parse - Parse PDF/CSV/TXT mutasi rekening (BCA, BSI, Muamalat)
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
            let rawTransactions = [];

            if (isPdf) {
                const { pages, fullText, numPages } = await extractPdfRowsByPage(req.file.buffer);
                bank = (forcedBank && forcedBank !== 'auto') ? forcedBank : detectBank(fullText);
                metadata = extractMetadata(fullText, bank);
                metadata.numPages = numPages;
                metadata.fileName = req.file.originalname;

                if (bank === 'bca') {
                    rawTransactions = parseBcaPages(pages);
                } else {
                    rawTransactions = parseColumnarBankPages(pages, bank);
                }
            } else {
                const text = req.file.buffer.toString('utf8');
                const parsed = parseCsvOrTxtMutasi(text, forcedBank);
                bank = parsed.bank;
                metadata = parsed.metadata;
                metadata.fileName = req.file.originalname;
                rawTransactions = parsed.transactions;
            }

            const reconciled = reconcileTransactions(rawTransactions, metadata);

            return res.json({
                success: true,
                bank,
                metadata,
                summary: reconciled.summary,
                transactions: reconciled.transactions
            });
        } catch (err) {
            console.error('[MutasiExcel] Parse error:', err);
            return res.status(500).json({ error: 'Gagal memproses file mutasi: ' + err.message });
        }
    });

    // POST /api/mutasi/export-excel - Generate styled .xlsx file
    app.post('/api/mutasi/export-excel', authenticateToken, async (req, res) => {
        try {
            const { bank = 'bca', metadata = {}, transactions = [] } = req.body || {};
            if (!Array.isArray(transactions) || transactions.length === 0) {
                return res.status(400).json({ error: 'Tidak ada data transaksi untuk diexport.' });
            }

            const { buffer } = buildMutasiWorkbookBuffer(bank, metadata, transactions);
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
