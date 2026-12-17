/**
 * Rename Invoice — aturan (rules) pembacaan nomor invoice dari hasil OCR.
 *
 * Struktur dokumen scan (2-3 halaman):
 *   Hal 1  : SPPB / Packing List  -> punya "Nomor : 018-3489/01/2026"  (DIABAIKAN)
 *   Hal 2  : SALES INVOICE        -> label "Invoice : <no>" (kanan atas)
 *   Hal 3  : SURAT JALAN          -> label "No. Invoice : <no>" (kanan atas)
 *
 * Struktur nomor invoice (18 digit):
 *   8351003 | 2 digit | DDMMYY (tanggal invoice) | 3 digit urut
 *   contoh : 8351003 10 061226 002  ->  835100310061226002
 *
 * Aturan validasi:
 *   1. Nomor WAJIB diawali 8351003 (toleransi OCR: selisih <= 2 digit di 7 digit awal
 *      akan dikoreksi otomatis, lalu ditandai "dikoreksi").
 *   2. Panjang normal 18 digit. Panjang lain hanya diterima jika hal 2 & 3 sama.
 *   3. Segmen tanggal (DDMMYY) diverifikasi dengan tanggal yang tertulis di halaman.
 *   4. Hal 2 & hal 3 sama            -> YAKIN
 *      Salah satu gagal, satunya jelas -> pakai yang jelas (YAKIN bila valid penuh)
 *      Keduanya jelas tapi berbeda    -> CEK MANUAL
 *      >1 nomor berbeda dalam 1 file  -> CEK MANUAL (gabungan beberapa invoice)
 *
 * Modul ini berjalan di browser (window.RenameInvoiceRules) maupun Node (require).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.RenameInvoiceRules = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    var PREFIX = '8351003';
    var PREFERRED_LENGTH = 18;
    var MIN_LENGTH = 12;
    var MAX_LENGTH = 20;
    var MAX_PREFIX_DISTANCE = 2;

    // Karakter yang sering salah dibaca OCR di dalam deret angka
    var CONFUSABLE = {
        O: '0', o: '0', D: '0', Q: '0',
        I: '1', i: '1', l: '1', '|': '1', '!': '1',
        Z: '2', z: '2',
        S: '5', s: '5',
        G: '6', B: '8', g: '9', T: '7'
    };
    var NUMBER_CHARS = '0-9OoDQIil|!ZzSsGBgT';
    var RUN_REGEX = new RegExp('[' + NUMBER_CHARS + ' \\t]{' + MIN_LENGTH + ',45}', 'g');

    var MONTHS = {
        jan: 1, januari: 1, feb: 2, februari: 2, mar: 3, maret: 3, apr: 4, april: 4,
        mei: 5, may: 5, jun: 6, juni: 6, jul: 7, juli: 7, agu: 8, agt: 8, agus: 8, agustus: 8, aug: 8,
        sep: 9, sept: 9, september: 9, okt: 10, oktober: 10, oct: 10,
        nov: 11, november: 11, des: 12, desember: 12, dec: 12
    };

    function hamming(a, b) {
        var n = Math.min(a.length, b.length);
        var d = Math.abs(a.length - b.length);
        for (var i = 0; i < n; i++) {
            if (a.charAt(i) !== b.charAt(i)) d++;
        }
        return d;
    }

    function pad2(n) {
        return (n < 10 ? '0' : '') + n;
    }

    /** "31-Jan-2026" / "31/01/2026" / "31 Januari 2026" -> ["310126", ...] */
    function extractDates(text) {
        var found = [];
        var seen = {};
        function add(d, m, y) {
            d = parseInt(d, 10); m = parseInt(m, 10); y = parseInt(y, 10);
            if (!(d >= 1 && d <= 31 && m >= 1 && m <= 12 && y >= 2000 && y <= 2099)) return;
            var code = pad2(d) + pad2(m) + String(y).slice(2);
            if (!seen[code]) { seen[code] = true; found.push(code); }
        }
        var textual = /(\d{1,2})\s*[-\/. ]\s*([A-Za-z]{3,9})\s*[-\/. ]\s*(20\d{2})/g;
        var m;
        while ((m = textual.exec(text)) !== null) {
            var mon = MONTHS[m[2].toLowerCase()];
            if (mon) add(m[1], mon, m[3]);
        }
        var numeric = /(\d{1,2})\s*[-\/.]\s*(\d{1,2})\s*[-\/.]\s*(20\d{2})/g;
        while ((m = numeric.exec(text)) !== null) {
            add(m[1], m[2], m[3]);
        }
        return found;
    }

    function normalizeRun(run) {
        var out = '';
        var compact = run.replace(/[ \t]+/g, '');
        for (var i = 0; i < compact.length; i++) {
            var ch = compact.charAt(i);
            out += CONFUSABLE.hasOwnProperty(ch) ? CONFUSABLE[ch] : ch;
        }
        return out;
    }

    /** Pilih jendela nomor terbaik di dalam deret digit (awali 8351003, toleransi OCR). */
    function pickWindow(digits) {
        var best = null;
        var len = PREFERRED_LENGTH;
        if (digits.length >= len) {
            for (var i = 0; i + len <= digits.length; i++) {
                var w = digits.substr(i, len);
                var dist = hamming(w.substr(0, PREFIX.length), PREFIX);
                if (dist <= MAX_PREFIX_DISTANCE && (!best || dist < best.dist)) {
                    best = { value: w, dist: dist, start: i };
                    if (dist === 0) break;
                }
            }
        }
        if (!best && digits.length >= MIN_LENGTH && digits.length <= MAX_LENGTH) {
            var d = hamming(digits.substr(0, PREFIX.length), PREFIX);
            if (d <= MAX_PREFIX_DISTANCE) best = { value: digits, dist: d, start: 0 };
        }
        return best;
    }

    /** Ambil semua kandidat nomor invoice dari teks OCR satu halaman. */
    function extractFromText(text) {
        text = String(text || '');
        var dates = extractDates(text);
        var lines = text.split(/\r?\n/);
        var candidates = [];
        var seen = {};

        for (var li = 0; li < lines.length; li++) {
            var line = lines[li];
            var labelNear = /invo[il1]ce|inv[o0]ice/i.test(line) ||
                (li > 0 && /invo[il1]ce|inv[o0]ice/i.test(lines[li - 1]));
            var runs = line.match(RUN_REGEX);
            if (!runs) continue;

            for (var ri = 0; ri < runs.length; ri++) {
                var run = runs[ri];
                var digits = normalizeRun(run);
                var realDigits = (digits.match(/[0-9]/g) || []).length;
                if (digits.length < MIN_LENGTH || realDigits < digits.length * 0.95) continue;

                var win = pickWindow(digits);
                if (!win) continue;

                var corrected = win.dist > 0;
                var value = corrected ? PREFIX + win.value.substr(PREFIX.length) : win.value;
                if (seen[value]) continue;
                seen[value] = true;

                var dateSegment = value.length === PREFERRED_LENGTH ? value.substr(9, 6) : null;
                var dateMatch = !!(dateSegment && dates.indexOf(dateSegment) !== -1);

                var score = (corrected ? 2 : 4) +
                    (dateMatch ? 3 : 0) +
                    (labelNear ? 2 : 0) +
                    (value.length === PREFERRED_LENGTH ? 2 : 0);

                candidates.push({
                    value: value,
                    raw: win.value,
                    corrected: corrected,
                    dateMatch: dateMatch,
                    labelNear: labelNear,
                    score: score
                });
            }
        }

        candidates.sort(function (a, b) { return b.score - a.score; });
        return { candidates: candidates, best: candidates[0] || null, dates: dates };
    }

    function uniqueValues(list) {
        var out = [];
        for (var i = 0; i < list.length; i++) {
            if (out.indexOf(list[i]) === -1) out.push(list[i]);
        }
        return out;
    }

    /**
     * Gabungkan hasil per halaman menjadi keputusan akhir.
     * @param {Array<{page:number, text:string|null}>} pages  halaman yang di-OCR (hal 2, 3, ...)
     * @param {number} totalPages jumlah halaman PDF
     */
    function resolveInvoice(pages, totalPages) {
        var perPage = [];
        var allCandidates = [];
        var anyDateFound = false;

        for (var i = 0; i < pages.length; i++) {
            var p = pages[i];
            var ex = extractFromText(p.text);
            if (ex.dates.length) anyDateFound = true;
            perPage.push({
                page: p.page,
                best: ex.best,
                candidates: ex.candidates,
                dates: ex.dates,
                confidence: typeof p.confidence === 'number' ? p.confidence : 0
            });
            for (var c = 0; c < ex.candidates.length; c++) {
                allCandidates.push({ value: ex.candidates[c].value, page: p.page, score: ex.candidates[c].score });
            }
        }

        var picks = perPage.filter(function (x) { return x.best; });
        var values = uniqueValues(picks.map(function (x) { return x.best.value; }));
        var pageLabel = function (list) {
            return 'hal ' + list.map(function (x) { return x.page; }).join(' & ');
        };

        var rankedCandidates = uniqueValues(allCandidates
            .sort(function (a, b) { return b.score - a.score; })
            .map(function (x) { return x.value; }));

        var result = {
            status: 'cek',
            number: null,
            suggestion: null,
            corrected: false,
            note: '',
            reason: '',
            candidates: rankedCandidates.length ? [rankedCandidates[0]] : [],
            pages: perPage.map(function (x) {
                return {
                    page: x.page,
                    value: x.best ? x.best.value : null,
                    corrected: x.best ? x.best.corrected : false,
                    dateMatch: x.best ? x.best.dateMatch : false
                };
            })
        };

        // 4+ halaman dengan lebih dari 1 nomor berbeda -> gabungan beberapa invoice
        if ((totalPages || pages.length) >= 4 && values.length >= 2) {
            result.reason = 'Kemungkinan gabungan beberapa invoice dalam 1 PDF (' + values.length + ' nomor berbeda).';
            result.suggestion = values[0];
            result.candidates = values[0] ? [values[0]] : [];
            return result;
        }

        if (values.length === 0) {
            result.reason = 'Nomor invoice (diawali ' + PREFIX + ') tidak terbaca di halaman 2/3.';
            return result;
        }

        if (values.length >= 2) {
            var ranked = picks.slice().sort(function (a, b) {
                if (b.best.score !== a.best.score) return b.best.score - a.best.score;
                if (b.confidence !== a.confidence) return b.confidence - a.confidence;
                // Prioritaskan halaman 2 (Sales Invoice) jika skor & confidence sama
                if (a.page === 2 && b.page !== 2) return -1;
                if (b.page === 2 && a.page !== 2) return 1;
                return a.page - b.page;
            });
            var top = ranked[0];
            var second = ranked[1];
            var sameLen = top.best.value.length === second.best.value.length;
            var diffCount = sameLen ? hamming(top.best.value, second.best.value) : 99;
            var sameDateSeg = top.best.value.length === PREFERRED_LENGTH &&
                second.best.value.length === PREFERRED_LENGTH &&
                top.best.value.substr(9, 6) === second.best.value.substr(9, 6);
            var scoreGap = top.best.score - second.best.score;
            var topClean = !top.best.corrected && top.best.value.length === PREFERRED_LENGTH && (top.best.dateMatch || !anyDateFound);

            result.suggestion = top.best.value;
            result.corrected = top.best.corrected;
            result.candidates = [top.best.value];

            // Jika hanya beda tipis akibat noise OCR (<= 2 digit pada tanggal yang sama)
            // atau salah satu jauh lebih meyakinkan, langsung ambil 1 nomor terbaik.
            if (topClean && ((diffCount <= 2 && sameDateSeg) || scoreGap >= 2)) {
                result.status = 'yakin';
                result.number = top.best.value;
                result.note = 'Dipilih otomatis dari hal ' + top.page +
                    (top.page === 2 ? ' (Sales Invoice)' : '') +
                    (top.best.dateMatch ? ' · tanggal cocok' : '');
                return result;
            }

            result.reason = 'Nomor ' + pageLabel(picks) + ' berbeda (' + values.join(' vs ') + '), dipilih otomatis yang paling meyakinkan dari hal ' + top.page + '.';
            return result;
        }

        var value = values[0];
        var agree = picks.length >= 2;
        var corrected = picks.some(function (x) { return x.best.corrected; });
        var dateOk = picks.some(function (x) { return x.best.dateMatch; });
        var len18 = value.length === PREFERRED_LENGTH;

        result.suggestion = value;
        result.corrected = corrected;

        if (agree) {
            if (corrected && len18 && anyDateFound && !dateOk) {
                result.reason = 'Prefix dikoreksi ke ' + PREFIX + ' tetapi tanggal pada nomor tidak cocok dengan tanggal dokumen.';
                return result;
            }
            result.status = 'yakin';
            result.number = value;
            result.note = 'Cocok di ' + pageLabel(picks) +
                (corrected ? ' · prefix dikoreksi ke ' + PREFIX : '') +
                (dateOk ? ' · tanggal cocok' : '') +
                (!len18 ? ' · panjang ' + value.length + ' digit' : '');
            return result;
        }

        // Hanya satu halaman yang terbaca
        var single = picks[0];
        var other = pages.length > 1 ? 'halaman lain gagal dibaca' : 'hanya 1 halaman dipindai';
        if (!single.best.corrected && len18 && (single.best.dateMatch || !anyDateFound)) {
            result.status = 'yakin';
            result.number = value;
            result.note = 'Terbaca jelas di hal ' + single.page + ' (' + other + ')' + (single.best.dateMatch ? ' · tanggal cocok' : '');
            return result;
        }

        result.reason = 'Hanya hal ' + single.page + ' yang terbaca (' + other + ')' +
            (single.best.corrected ? ', prefix harus dikoreksi' : '') +
            (!len18 ? ', panjang ' + value.length + ' digit' : '') +
            (!single.best.dateMatch && anyDateFound ? ', tanggal tidak cocok' : '') + '.';
        return result;
    }

    /** Validasi nama manual yang diketik user. */
    function validateManualNumber(value) {
        var v = String(value || '').replace(/\s+/g, '').replace(/\.pdf$/i, '');
        if (!/^\d+$/.test(v)) return { ok: false, value: v, error: 'Hanya boleh angka.' };
        if (v.length < MIN_LENGTH || v.length > MAX_LENGTH) {
            return { ok: false, value: v, error: 'Panjang harus ' + MIN_LENGTH + '–' + MAX_LENGTH + ' digit.' };
        }
        if (v.indexOf(PREFIX) !== 0) {
            return { ok: false, value: v, error: 'Nomor harus diawali ' + PREFIX + '.' };
        }
        return { ok: true, value: v, error: '' };
    }

    return {
        PREFIX: PREFIX,
        PREFERRED_LENGTH: PREFERRED_LENGTH,
        extractDates: extractDates,
        extractFromText: extractFromText,
        resolveInvoice: resolveInvoice,
        validateManualNumber: validateManualNumber
    };
});
