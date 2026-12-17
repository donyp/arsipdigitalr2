// Uji aturan Rename Invoice. Jalankan: node backend/scripts/test-rename-invoice-rules.js
const assert = require('assert');
const R = require('../../js/rename-invoice-rules.js');

let pass = 0;
function t(name, fn) {
    try { fn(); pass++; console.log('  ✓', name); }
    catch (e) { console.error('  ✗', name, '\n   ', e.message); process.exitCode = 1; }
}

// ---- Teks OCR dari scan contoh ----
const PAGE1_SPPB = `PT GARUDA GEMILANG INDONESIA
Bekasi, 31 Jan 2026
Hal : Perintah Pengiriman Barang (SPPB)
Nomor : 018-3489/01/2026
Dikirim ke : MEGA BAJA BREBES`;

const PAGE2_INVOICE = `PT GARUDA GEMILANG INDONESIA - ANKA PEMALANG
SALES INVOICE
Tgl 31-Jan-2026 / Tgl Cetak : 31-01-2026 11.25   Sales Code : 757716
PT GARUDA GEMILANG INDONESIA
NPWP : 31.460.440.6-413.000
Invoice : 835101811310126002
No Nama Barang Qty Harga Satuan Subtotal`;

const PAGE3_SJ = `SURAT JALAN
Kepada Yth : CV. MEGA BAJA (KARAWANG)   Sales Code : 757716
No. Invoice : 835101811310126002
Tanggal : 31-Jan-2026
Dicetak Tgl : 31-Jan-2026 11:25`;

console.log('Rename Invoice rules');

t('Hal 1 (SPPB) tidak menghasilkan kandidat', () => {
    assert.strictEqual(R.extractFromText(PAGE1_SPPB).best, null);
});

t('Sampel scan: hal 2 & 3 sama -> YAKIN, prefix dikoreksi ke 8351003', () => {
    const r = R.resolveInvoice([{ page: 2, text: PAGE2_INVOICE }, { page: 3, text: PAGE3_SJ }], 3);
    assert.strictEqual(r.status, 'yakin');
    assert.strictEqual(r.number, '835100311310126002');
    assert.strictEqual(r.corrected, true);
});

t('Nomor bersih diawali 8351003 + tanggal cocok -> YAKIN', () => {
    const p2 = 'Tgl 06-Dec-2026\nInvoice : 835100310061226002';
    const p3 = 'No. Invoice : 835100310061226002\nTanggal : 06-Dec-2026';
    const r = R.resolveInvoice([{ page: 2, text: p2 }, { page: 3, text: p3 }], 3);
    assert.strictEqual(r.status, 'yakin');
    assert.strictEqual(r.number, '835100310061226002');
    assert.strictEqual(r.corrected, false);
});

t('Hal 2 gagal, hal 3 jelas -> pakai hal 3', () => {
    const r = R.resolveInvoice([
        { page: 2, text: 'Invoice : ######## buram' },
        { page: 3, text: 'No. Invoice : 835100310021226006\nTanggal : 02-Des-2026' }
    ], 3);
    assert.strictEqual(r.status, 'yakin');
    assert.strictEqual(r.number, '835100310021226006');
});

t('Hal 3 gagal, hal 2 jelas -> pakai hal 2', () => {
    const r = R.resolveInvoice([
        { page: 2, text: 'Tgl 02-12-2026\nInvoice : 835100310021226006' },
        { page: 3, text: '' }
    ], 3);
    assert.strictEqual(r.status, 'yakin');
    assert.strictEqual(r.number, '835100310021226006');
});

t('Hal 2 & 3 berbeda tipis (1-2 digit OCR noise) -> otomatis pilih confidence lebih tinggi (YAKIN)', () => {
    const r = R.resolveInvoice([
        { page: 2, text: 'Tgl 28-05-2026\nInvoice : 835100311280526073', confidence: 68 },
        { page: 3, text: 'Tgl 28-05-2026\nNo. Invoice : 835100311280526023', confidence: 93 }
    ], 3);
    assert.strictEqual(r.status, 'yakin');
    assert.strictEqual(r.number, '835100311280526023');
    assert.ok(r.candidates.length <= 1);
});

t('Hal 2 & 3 jelas tapi berbeda jauh -> CEK MANUAL dengan 1 saran terbaik', () => {
    const r = R.resolveInvoice([
        { page: 2, text: 'Invoice : 835100310021226006' },
        { page: 3, text: 'No. Invoice : 835100310031226007' }
    ], 3);
    assert.strictEqual(r.status, 'cek');
    assert.strictEqual(r.number, null);
    assert.ok(r.suggestion);
    assert.ok(r.candidates.length <= 1);
});

t('Keduanya tidak terbaca -> CEK MANUAL', () => {
    const r = R.resolveInvoice([{ page: 2, text: 'blur' }, { page: 3, text: 'blur' }], 3);
    assert.strictEqual(r.status, 'cek');
    assert.strictEqual(r.suggestion, null);
});

t('4+ halaman dengan 2 invoice berbeda -> CEK MANUAL (gabungan)', () => {
    const r = R.resolveInvoice([
        { page: 2, text: 'Invoice : 835100310021226006' },
        { page: 3, text: 'No. Invoice : 835100310021226006' },
        { page: 4, text: 'Invoice : 835100310031226007' }
    ], 5);
    assert.strictEqual(r.status, 'cek');
    assert.ok(/gabungan/i.test(r.reason));
});

t('OCR membaca O/l sebagai huruf di dalam nomor', () => {
    const r = R.resolveInvoice([
        { page: 2, text: 'Tgl 06-Dec-2026\nInvoice : 8351OO31OO6l226OO2' },
        { page: 3, text: 'No. Invoice : 835100310061226002\nTanggal : 06-Dec-2026' }
    ], 3);
    assert.strictEqual(r.status, 'yakin');
    assert.strictEqual(r.number, '835100310061226002');
});

t('Nomor terpotong spasi oleh OCR tetap terbaca', () => {
    const r = R.resolveInvoice([
        { page: 2, text: 'Invoice : 83510031 0061226002\nTgl 06-Dec-2026' },
        { page: 3, text: 'No. Invoice : 835100310061226002' }
    ], 3);
    assert.strictEqual(r.status, 'yakin');
    assert.strictEqual(r.number, '835100310061226002');
});

t('Satu halaman, prefix salah, tanggal tak cocok -> CEK MANUAL', () => {
    const r = R.resolveInvoice([
        { page: 2, text: 'Tgl 31-Jan-2026\nInvoice : 835101811310126002' }
    ], 2);
    assert.strictEqual(r.status, 'cek');
});

t('Sampel kertas hijau (hal 1 Sales Invoice, hal 2 Surat Jalan, hal 3 PO) -> YAKIN', () => {
    const r = R.resolveInvoice([
        { page: 1, text: 'Tgl 01-Jan-2026\nInvoice\n: 835100310010126004' },
        { page: 2, text: 'No. Invoice : 835100310010126004\nTanggal : 01-Jan-2026' },
        { page: 3, text: 'SURAT PERMOHONAN PURCHASE ORDER (PO)\nNOMOR : 004-101260002' }
    ], 3);
    assert.strictEqual(r.status, 'yakin');
    assert.strictEqual(r.number, '835100310010126004');
});

t('Nomor lain (NPWP, Sales Code, telepon) tidak ikut terbaca', () => {
    const txt = 'NPWP : 31.460.440.6-413.000\nSales Code : 757716\n(021) 8262 8087 - 8262 5034';
    assert.strictEqual(R.extractFromText(txt).best, null);
});

t('Validasi nama manual', () => {
    assert.strictEqual(R.validateManualNumber('835100310061226002').ok, true);
    assert.strictEqual(R.validateManualNumber('835100310061226002.pdf').ok, true);
    assert.strictEqual(R.validateManualNumber('123456789012').ok, false);
    assert.strictEqual(R.validateManualNumber('8351003abc').ok, false);
    assert.strictEqual(R.validateManualNumber('8351003').ok, false);
});

t('Ekstraksi tanggal (teks & angka)', () => {
    const d = R.extractDates('Tgl 31-Jan-2026 / Tgl Cetak : 31-01-2026 dan 6 Desember 2026');
    assert.deepStrictEqual(d, ['310126', '061226']);
});

console.log('\n' + pass + ' test lolos' + (process.exitCode ? ' (ADA YANG GAGAL)' : ''));
