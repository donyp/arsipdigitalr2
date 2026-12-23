// Rename Invoice — scan PDF (hasil scan 2-3 halaman) lalu rename menjadi <no_invoice>.pdf
// Seluruh proses (render PDF + OCR) berjalan di browser: file tidak diunggah ke server.
// Aturan pembacaan nomor ada di /js/rename-invoice-rules.js (RenameInvoiceRules).

(function () {
    'use strict';

    var CDN = 'https://cdn.jsdelivr.net/npm/';
    var LIBS = {
        pdfjs: CDN + 'pdfjs-dist@3.11.174/build/pdf.min.js',
        pdfWorker: CDN + 'pdfjs-dist@3.11.174/build/pdf.worker.min.js',
        tesseract: CDN + 'tesseract.js@5.1.1/dist/tesseract.min.js',
        tessWorker: CDN + 'tesseract.js@5.1.1/dist/worker.min.js',
        tessCore: CDN + 'tesseract.js-core@5.1.1',
        tessLang: CDN + '@tesseract.js-data/eng/4.0.0_best_int',
        jszip: CDN + 'jszip@3.10.1/dist/jszip.min.js'
    };

    var MAX_FILES = 100;
    var MAX_FILE_MB = 25;
    var Rules = window.RenameInvoiceRules;

    var state = {
        mode: 'invoice',
        items: [],
        filter: 'all',
        running: false,
        cancel: false,
        seq: 0,
        workers: [],
        libsReady: false,
        libsPromise: null
    };

    var scriptCache = {};

    function loadScript(url) {
        if (scriptCache[url]) return scriptCache[url];
        scriptCache[url] = new Promise(function (resolve, reject) {
            var s = document.createElement('script');
            s.src = url;
            s.async = true;
            s.onload = resolve;
            s.onerror = function () { reject(new Error('Gagal memuat library: ' + url)); };
            document.head.appendChild(s);
        });
        return scriptCache[url];
    }

    function $(id) { return document.getElementById(id); }

    function esc(v) {
        return String(v == null ? '' : v)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;')
            .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function fmtSize(bytes) {
        if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + ' MB';
        return Math.max(1, Math.round(bytes / 1024)) + ' KB';
    }

    function notice(message, type) {
        var box = $('riNotice');
        if (!box) return;
        box.className = 'ri-notice show ' + (type || 'info');
        box.textContent = message;
        clearTimeout(notice._t);
        notice._t = setTimeout(function () { box.classList.remove('show'); }, 4500);
    }

    // Library & OCR worker
    function setEngineStatus(text) {
        var el = $('riEngineStatus');
        if (el) el.textContent = text || '';
    }

    async function ensureLibs() {
        if (state.libsReady) return;
        if (state.libsPromise) return state.libsPromise;

        state.libsPromise = (async function () {
            setEngineStatus('Memuat mesin PDF & OCR…');
            await Promise.all([loadScript(LIBS.pdfjs), loadScript(LIBS.tesseract)]);

            // pdf.js worker dari CDN harus lewat Blob agar lolos CSP (worker-src 'self' blob:)
            if (!window.__riPdfWorkerBlob) {
                var res = await fetch(LIBS.pdfWorker);
                var code = await res.text();
                window.__riPdfWorkerBlob = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
            }
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = window.__riPdfWorkerBlob;

            var count = Math.max(2, Math.min(4, Math.floor((navigator.hardwareConcurrency || 4) / 2) || 2));
            setEngineStatus('Menyiapkan ' + count + ' mesin OCR…');
            var created = await Promise.all(Array.from({ length: count }, function () {
                return window.Tesseract.createWorker('eng', 1, {
                    workerPath: LIBS.tessWorker,
                    corePath: LIBS.tessCore,
                    langPath: LIBS.tessLang
                });
            }));
            state.workers = created;
            state.libsReady = true;
            setEngineStatus('');
        })();

        try {
            await state.libsPromise;
        } catch (err) {
            state.libsPromise = null;
            setEngineStatus('');
            throw err;
        }
    }

    // Render & preprocess
    async function renderPage(pdf, pageNumber, targetWidth) {
        var page = await pdf.getPage(pageNumber);
        var base = page.getViewport({ scale: 1 });
        var scale = Math.min(4, Math.max(1.2, targetWidth / base.width));
        var viewport = page.getViewport({ scale: scale });
        var canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        var ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: viewport }).promise;
        page.cleanup();
        return canvas;
    }

    // Pilih kanal warna terbaik otomatis (merah untuk kertas pink, hijau untuk kertas hijau, biru untuk biru)
    // agar teks biru/gelap selalu punya kontras maksimal terhadap warna kertas scan.
    function preprocess(canvas) {
        var ctx = canvas.getContext('2d', { willReadFrequently: true });
        var img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        var d = img.data;
        var sumR = 0, sumG = 0, sumB = 0, samples = 0;
        var i;
        for (i = 0; i < d.length; i += 64) {
            sumR += d[i];
            sumG += d[i + 1];
            sumB += d[i + 2];
            samples++;
        }
        var ch = 0;
        if (samples > 0) {
            if (sumG >= sumR && sumG >= sumB) ch = 1;
            else if (sumB >= sumR && sumB >= sumG) ch = 2;
        }

        var hist = new Uint32Array(256);
        var total = canvas.width * canvas.height;
        for (i = 0; i < d.length; i += 4) hist[d[i + ch]]++;

        var lowCut = total * 0.01;
        var highCut = total * 0.01;
        var lo = 0, hi = 255, acc = 0;
        for (i = 0; i < 256; i++) { acc += hist[i]; if (acc >= lowCut) { lo = i; break; } }
        acc = 0;
        for (i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= highCut) { hi = i; break; } }
        if (hi - lo < 30) { lo = 0; hi = 255; }
        var range = hi - lo;

        for (i = 0; i < d.length; i += 4) {
            var v = ((d[i + ch] - lo) * 255) / range;
            v = v < 0 ? 0 : v > 255 ? 255 : v;
            // dorong latar ke putih bersih tanpa menghapus goresan tipis dot-matrix (mis. kaki angka 2)
            if (v > 225) {
                v = 255;
            } else {
                v = Math.pow(v / 225, 1.2) * 225;
            }
            d[i] = d[i + 1] = d[i + 2] = v;
        }
        ctx.putImageData(img, 0, 0);
        return canvas;
    }

    function cropTop(canvas, fraction) {
        var h = Math.floor(canvas.height * fraction);
        var out = document.createElement('canvas');
        out.width = canvas.width;
        out.height = h;
        out.getContext('2d').drawImage(canvas, 0, 0, canvas.width, h, 0, 0, canvas.width, h);
        return out;
    }

    function cropRect(canvas, xFrac, yFrac, wFrac, hFrac, upscale) {
        var sx = Math.floor(canvas.width * xFrac);
        var sy = Math.floor(canvas.height * yFrac);
        var sw = Math.max(1, Math.floor(canvas.width * wFrac));
        var sh = Math.max(1, Math.floor(canvas.height * hFrac));
        var scale = upscale || 1;
        var out = document.createElement('canvas');
        out.width = Math.floor(sw * scale);
        out.height = Math.floor(sh * scale);
        var ctx = out.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
        return out;
    }

    function previewDataUrl(canvas) {
        var maxW = 560;
        var scale = Math.min(1, maxW / canvas.width);
        var out = document.createElement('canvas');
        out.width = Math.floor(canvas.width * scale);
        out.height = Math.floor(canvas.height * scale);
        out.getContext('2d').drawImage(canvas, 0, 0, out.width, out.height);
        return out.toDataURL('image/jpeg', 0.7);
    }

    function releaseCanvas(canvas) {
        if (canvas) { canvas.width = 1; canvas.height = 1; }
    }

    async function ocr(worker, canvas, psm) {
        await worker.setParameters({ tessedit_pageseg_mode: String(psm), user_defined_dpi: '300' });
        var res = await worker.recognize(canvas);
        return {
            text: (res && res.data && res.data.text) || '',
            confidence: (res && res.data && typeof res.data.confidence === 'number') ? res.data.confidence : 0
        };
    }

    // Scan satu file
    function pagesToScan(totalPages) {
        var max = state.mode === 'hijau'
            ? (totalPages >= 4 ? Math.min(totalPages, 6) : Math.min(totalPages, 2))
            : Math.min(totalPages, 6);
        var list = [];
        for (var p = 1; p <= max; p++) list.push(p);
        return list;
    }

    async function scanItem(item, worker) {
        item.status = 'scanning';
        renderRow(item);

        var pdf = null;
        try {
            var buf = await item.file.arrayBuffer();
            if (!item.blob) {
                item.blob = new Blob([buf], { type: 'application/pdf' });
            }
            pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
            item.pageCount = pdf.numPages;

            var results = [];
            var scan = pagesToScan(pdf.numPages);

            for (var s = 0; s < scan.length; s++) {
                var pageNo = scan[s];
                var full = await renderPage(pdf, pageNo, 1800);
                preprocess(full);

                // Pass A1: zoom 2x area kanan-atas (posisi No. Invoice pada Sales Invoice & Surat Jalan)
                var zoomBox = cropRect(full, 0.48, 0.07, 0.52, 0.25, 2);
                var zoomRes = await ocr(worker, zoomBox, 6);
                releaseCanvas(zoomBox);

                var text = zoomRes.text;
                var exZoom = Rules.extractFromText(zoomRes.text);
                var cleanZoom = !!(exZoom.best && !exZoom.best.corrected && exZoom.best.value.length === 18);
                var bestConfidence = zoomRes.confidence;

                // Pada halaman 1 yang tidak punya nomor invoice (mis. SPPB), langsung lanjut ke halaman 2 tanpa full OCR
                if (pageNo === 1 && !exZoom.best && pdf.numPages >= 2) {
                    releaseCanvas(full);
                    continue;
                }

                // Pass A2: area header penuh hanya dijalankan bila Pass A1 belum bersih
                if (!cleanZoom) {
                    var head = cropTop(full, 0.44);
                    var headRes = await ocr(worker, head, 6);
                    text += '\n' + headRes.text;
                    if (!item.preview) item.preview = previewDataUrl(head);
                    if (!exZoom.best) bestConfidence = headRes.confidence;
                    releaseCanvas(head);
                } else if (!item.preview) {
                    var headPrev = cropTop(full, 0.36);
                    item.preview = previewDataUrl(headPrev);
                    releaseCanvas(headPrev);
                }

                // Pass B: fallback seluruh halaman hanya bila masih belum terbaca
                var ex = cleanZoom ? exZoom : Rules.extractFromText(text);
                var needFallback = !ex.best || (ex.best.corrected && !ex.best.dateMatch);
                if (needFallback) {
                    var fullRes = await ocr(worker, full, 6);
                    text += '\n' + fullRes.text;
                    if (!ex.best && fullRes.confidence > bestConfidence) bestConfidence = fullRes.confidence;
                }

                releaseCanvas(full);
                results.push({ page: pageNo, text: text, confidence: bestConfidence });

                // Skip halaman berikutnya pada PDF 2–3 halaman jika halaman Sales Invoice (1 atau 2) sudah benar-benar yakin
                if (pdf.numPages <= 3 && pageNo <= 2 && cleanZoom && exZoom.best.labelNear && zoomRes.confidence >= 88) {
                    break;
                }
            }

            var resolved = Rules.resolveInvoice(results, pdf.numPages);
            item.result = resolved;
            item.input = resolved.number || resolved.suggestion || '';
            item.confirmed = resolved.status === 'yakin';
            item.status = resolved.status === 'yakin' ? 'yakin' : 'cek';
        } catch (err) {
            console.error('[RenameInvoice] Gagal memindai', item.file.name, err);
            item.status = 'error';
            item.error = err && err.message ? err.message : 'Gagal membaca PDF';
            item.input = '';
            item.confirmed = false;
        } finally {
            if (pdf) { try { await pdf.destroy(); } catch (e) { /* abaikan */ } }
        }
    }

    // Proses batch
    async function startScan() {
        if (state.running) return;
        var queue = state.items.filter(function (it) { return it.status === 'queued' || it.status === 'error'; });
        if (!queue.length) {
            notice('Tidak ada file baru untuk dipindai.', 'info');
            return;
        }

        state.running = true;
        state.cancel = false;
        updateToolbar();

        try {
            await ensureLibs();
        } catch (err) {
            state.running = false;
            updateToolbar();
            notice(err.message + ' — periksa koneksi internet lalu coba lagi.', 'error');
            return;
        }

        var startedAt = Date.now();
        var pool = queue.slice();
        var total = pool.length;
        var done = 0;
        pool.forEach(function (it) { it.status = 'queued'; it.error = ''; renderRow(it); });
        updateProgress(0, total);

        await Promise.all(state.workers.map(async function (worker) {
            while (pool.length && !state.cancel) {
                var item = pool.shift();
                await scanItem(item, worker);
                done++;
                renderRow(item);
                markDuplicates();
                updateProgress(done, total);
                updateSummary();
                try {
                    var tk = localStorage.getItem('jwt_token');
                    if (tk) {
                        var activeTool = (window.location.pathname || '').toLowerCase().indexOf('hijau') !== -1 ? 'rename_hijau' : 'rename_invoice';
                        fetch('/api/rename-audit/log', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tk },
                            body: JSON.stringify({
                                tool: activeTool,
                                action: item.status === 'error' ? 'rename_failed' : 'scan_rename',
                                status: item.status === 'error' ? 'failed' : (item.status === 'yakin' ? 'success' : 'manual'),
                                oldFilename: item.file ? item.file.name : '',
                                newFilename: item.input ? (item.input + '.pdf') : '',
                                detectedNumber: item.input || '',
                                fileSizeBytes: item.file ? item.file.size : 0,
                                pageCount: item.pageCount || 0,
                                errorReason: item.error || '',
                                notes: item.status === 'cek' ? 'Perlu cek manual' : ''
                            })
                        }).catch(function () {});
                    }
                } catch (e) {}
            }
        }));

        state.running = false;
        var secs = Math.round((Date.now() - startedAt) / 1000);
        updateProgress(done, total, true);
        updateToolbar();
        updateSummary();
        notice((state.cancel ? 'Pemindaian dihentikan. ' : 'Selesai memindai ' + done + ' file dalam ' + secs + ' detik. ') +
            'Periksa baris "Cek manual" bila ada.', state.cancel ? 'info' : 'success');
    }

    // Duplikat & kesiapan
    function validNumber(item) {
        return Rules.validateManualNumber(item.input);
    }

    function isReady(item) {
        if (item.status !== 'yakin' && item.status !== 'cek') return false;
        if (!item.confirmed || item.duplicate) return false;
        return validNumber(item).ok;
    }

    function markDuplicates() {
        var count = {};
        state.items.forEach(function (it) {
            it.duplicate = false;
            if ((it.status === 'yakin' || it.status === 'cek') && it.confirmed) {
                var v = validNumber(it);
                if (v.ok) count[v.value] = (count[v.value] || 0) + 1;
            }
        });
        state.items.forEach(function (it) {
            if ((it.status === 'yakin' || it.status === 'cek') && it.confirmed) {
                var v = validNumber(it);
                if (v.ok && count[v.value] > 1) it.duplicate = true;
            }
        });
        state.items.forEach(renderRow);
    }

    // Render UI
    var CHIP = {
        queued: ['ri-chip-idle', 'Antre'],
        scanning: ['ri-chip-scan', 'Memindai…'],
        yakin: ['ri-chip-ok', 'Yakin'],
        cek: ['ri-chip-warn', 'Cek manual'],
        error: ['ri-chip-err', 'Gagal']
    };

    function rowHtml(item) {
        var chipKey = item.status;
        var chip = CHIP[chipKey] || CHIP.queued;
        var chipClass = chip[0];
        var chipText = chip[1];
        if ((item.status === 'yakin' || item.status === 'cek') && item.confirmed && item.status === 'cek') {
            chipClass = 'ri-chip-ok';
            chipText = 'Dikonfirmasi';
        }
        if (item.duplicate) { chipClass = 'ri-chip-dup'; chipText = 'Duplikat'; }

        var meta = fmtSize(item.file.size) + (item.pageCount ? ' · ' + item.pageCount + ' hal' : '');
        var showEditor = item.status === 'yakin' || item.status === 'cek';
        var v = showEditor ? validNumber(item) : null;
        var ready = isReady(item);

        var detail = '';
        if (item.status === 'error') {
            detail = '<div class="ri-note ri-note-err">' + esc(item.error) + '</div>';
        } else if (item.status === 'scanning') {
            detail = '<div class="ri-note">Memindai nomor invoice…</div>';
        } else if (item.status === 'queued') {
            detail = '<div class="ri-note">Menunggu giliran dipindai.</div>';
        } else if (item.result) {
            if (item.result.status === 'yakin') {
                detail = '<div class="ri-note ri-note-ok"><i class="fas fa-circle-check"></i> ' + esc(item.result.note) + '</div>';
            } else {
                detail = '<div class="ri-note ri-note-warn"><i class="fas fa-triangle-exclamation"></i> ' + esc(item.result.reason) + '</div>';
            }
            if (item.duplicate) {
                detail += '<div class="ri-note ri-note-err"><i class="fas fa-clone"></i> Nomor ini dipakai file lain — ubah salah satu agar tidak menimpa.</div>';
            }
        }

        var chips = '';

        var editor = '';
        if (showEditor) {
            var invalid = v && !v.ok && item.input;
            editor =
                '<div class="ri-edit">' +
                    '<div class="ri-input-wrap' + (invalid ? ' invalid' : '') + '">' +
                        '<input class="ri-input" data-act="input" value="' + esc(item.input) + '" placeholder="nomor invoice (8351003…)" spellcheck="false" inputmode="numeric" />' +
                        '<span class="ri-ext">.pdf</span>' +
                    '</div>' +
                    (invalid ? '<div class="ri-note ri-note-err">' + esc(v.error) + '</div>' : '') +
                '</div>';
        }

        var actions = '';
        if (item.status === 'cek' && !item.confirmed) {
            actions += '<button type="button" class="ri-btn ri-btn-confirm" data-act="confirm"' + (v && v.ok ? '' : ' disabled') + ' title="Konfirmasi nomor ini"><i class="fas fa-check"></i> Konfirmasi</button>';
        }
        if (ready) {
            actions += '<button type="button" class="ri-btn ri-btn-dl" data-act="download" title="Download PDF dengan nama baru"><i class="fas fa-download"></i></button>';
        }
        if (item.status === 'error') {
            actions += '<button type="button" class="ri-btn" data-act="retry" title="Coba lagi"><i class="fas fa-rotate-right"></i></button>';
        }
        actions += '<button type="button" class="ri-btn ri-btn-del" data-act="remove" title="Hapus dari daftar"' + (item.status === 'scanning' ? ' disabled' : '') + '><i class="fas fa-xmark"></i></button>';

        var thumb = item.preview && item.status === 'cek'
            ? '<img class="ri-thumb" src="' + item.preview + '" alt="Pratinjau header halaman" title="Pratinjau area nomor invoice (halaman yang dipindai)" />'
            : '';

        return '' +
            '<div class="ri-main">' +
                '<div class="ri-file">' +
                    '<div class="ri-file-icon"><i class="fas fa-file-pdf"></i></div>' +
                    '<div class="ri-file-text">' +
                        '<div class="ri-file-name" title="' + esc(item.file.name) + '">' + esc(item.file.name) + '</div>' +
                        '<div class="ri-file-meta">' + esc(meta) + '</div>' +
                    '</div>' +
                '</div>' +
                '<div class="ri-arrow"><i class="fas fa-arrow-right"></i></div>' +
                '<div class="ri-new">' +
                    editor + chips + detail +
                '</div>' +
            '</div>' +
            '<div class="ri-side">' +
                '<span class="ri-chip ' + chipClass + '">' + (item.status === 'scanning' ? '<span class="ri-spin"></span>' : '') + esc(chipText) + '</span>' +
                '<div class="ri-actions">' + actions + '</div>' +
            '</div>' + thumb;
    }

    function renderRow(item) {
        var host = $('riList');
        if (!host) return;
        var el = host.querySelector('[data-id="' + item.id + '"]');
        if (!el) {
            el = document.createElement('div');
            el.className = 'ri-row';
            el.setAttribute('data-id', item.id);
            host.appendChild(el);
        }
        // pertahankan fokus saat mengetik
        var active = document.activeElement;
        var keepFocus = active && el.contains(active) && active.classList.contains('ri-input');
        var caret = keepFocus ? active.selectionStart : null;

        el.className = 'ri-row ri-s-' + item.status + (item.duplicate ? ' ri-dup' : '') + (isHidden(item) ? ' ri-hidden' : '');
        el.innerHTML = rowHtml(item);

        if (keepFocus) {
            var inp = el.querySelector('.ri-input');
            if (inp) { inp.focus(); try { inp.setSelectionRange(caret, caret); } catch (e) { /* abaikan */ } }
        }
    }

    function isHidden(item) {
        if (state.filter === 'all') return false;
        if (state.filter === 'yakin') return item.status !== 'yakin';
        if (state.filter === 'cek') return !(item.status === 'cek' || item.status === 'error' || item.duplicate);
        return false;
    }

    function renderAll() {
        var host = $('riList');
        if (host) host.innerHTML = '';
        state.items.forEach(renderRow);
        $('riEmpty').style.display = state.items.length ? 'none' : 'flex';
        $('riResults').style.display = state.items.length ? 'block' : 'none';
        updateSummary();
        updateToolbar();
    }

    function updateSummary() {
        var c = { total: state.items.length, yakin: 0, cek: 0, ready: 0, error: 0, dup: 0 };
        state.items.forEach(function (it) {
            if (it.status === 'yakin') c.yakin++;
            if (it.status === 'cek') c.cek++;
            if (it.status === 'error') c.error++;
            if (it.duplicate) c.dup++;
            if (isReady(it)) c.ready++;
        });
        function set(id, v) { var e = $(id); if (e) e.textContent = v; }
        set('riStatTotal', c.total);
        set('riStatYakin', c.yakin);
        set('riStatCek', c.cek + c.error + c.dup);
        set('riStatReady', c.ready);
        set('riCountAll', c.total);
        set('riCountYakin', c.yakin);
        set('riCountCek', c.cek + c.error);
        var zipBtn = $('riZipBtn');
        if (zipBtn) {
            zipBtn.disabled = c.ready === 0 || state.running;
            zipBtn.querySelector('span').textContent = 'Download ZIP (' + c.ready + ')';
        }
    }

    function updateToolbar() {
        var startBtn = $('riStartBtn');
        var stopBtn = $('riStopBtn');
        var pending = state.items.filter(function (it) { return it.status === 'queued' || it.status === 'error'; }).length;
        if (startBtn) {
            startBtn.disabled = state.running || pending === 0;
            startBtn.querySelector('span').textContent = state.running ? 'Memindai…' : 'Scan & Rename (' + pending + ')';
        }
        if (stopBtn) stopBtn.style.display = state.running ? 'inline-flex' : 'none';
        var clearBtn = $('riClearBtn');
        if (clearBtn) clearBtn.disabled = state.running || state.items.length === 0;
    }

    function updateProgress(done, total, finished) {
        var wrap = $('riProgress');
        if (!wrap) return;
        wrap.style.display = total ? 'block' : 'none';
        var pct = total ? Math.round((done / total) * 100) : 0;
        $('riProgressBar').style.width = pct + '%';
        $('riProgressText').textContent = finished ? ('Selesai · ' + done + '/' + total + ' file') : (done + '/' + total + ' file dipindai');
    }

    // Tambah file
    function addFiles(fileList) {
        var files = Array.prototype.slice.call(fileList || []);
        var skipped = { type: 0, size: 0, dup: 0, limit: 0 };
        var added = 0;

        files.forEach(function (file) {
            var isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
            if (!isPdf) { skipped.type++; return; }
            if (file.size > MAX_FILE_MB * 1048576) { skipped.size++; return; }
            if (state.items.length >= MAX_FILES) { skipped.limit++; return; }
            var exists = state.items.some(function (it) {
                return it.file.name === file.name && it.file.size === file.size && it.file.lastModified === file.lastModified;
            });
            if (exists) { skipped.dup++; return; }

            state.items.push({
                id: ++state.seq, file: file, status: 'queued', result: null,
                input: '', confirmed: false, duplicate: false, preview: '', pageCount: 0, error: ''
            });
            added++;
        });

        var msgs = [];
        if (skipped.type) msgs.push(skipped.type + ' bukan PDF');
        if (skipped.size) msgs.push(skipped.size + ' melebihi ' + MAX_FILE_MB + ' MB');
        if (skipped.dup) msgs.push(skipped.dup + ' sudah ada');
        if (skipped.limit) msgs.push(skipped.limit + ' melewati batas ' + MAX_FILES + ' file');
        if (msgs.length) notice('Dilewati: ' + msgs.join(', ') + '.', 'warn');
        else if (added) notice(added + ' file ditambahkan. Klik "Scan & Rename".', 'success');

        renderAll();
    }

    // Download
    function triggerDownload(blob, filename) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    }

    function downloadOne(item) {
        if (!isReady(item)) return;
        var outName = validNumber(item).value + '.pdf';
        triggerDownload(item.blob || item.file, outName);
        try {
            var tk = localStorage.getItem('jwt_token');
            if (tk) {
                var activeTool = (window.location.pathname || '').toLowerCase().indexOf('hijau') !== -1 ? 'rename_hijau' : 'rename_invoice';
                fetch('/api/rename-audit/log', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tk },
                    body: JSON.stringify({
                        tool: activeTool,
                        action: 'download_single',
                        status: 'success',
                        oldFilename: item.file ? item.file.name : '',
                        newFilename: outName,
                        detectedNumber: validNumber(item).value,
                        fileSizeBytes: item.file ? item.file.size : 0,
                        pageCount: item.pageCount || 0
                    })
                }).catch(function () {});
            }
        } catch (e) {}
    }

    async function downloadZip() {
        var ready = state.items.filter(isReady);
        if (!ready.length) return;
        var btn = $('riZipBtn');
        btn.disabled = true;
        try {
            await loadScript(LIBS.jszip);
            var zip = new window.JSZip();
            for (var i = 0; i < ready.length; i++) {
                var it = ready[i];
                var data = it.blob;
                if (!data) {
                    try {
                        var ab = await it.file.arrayBuffer();
                        data = new Blob([ab], { type: 'application/pdf' });
                        it.blob = data;
                    } catch (readErr) {
                        throw new Error('File "' + it.file.name + '" tidak lagi tersedia di disk (' + readErr.message + '). Silakan pilih ulang file tersebut.');
                    }
                }
                zip.file(validNumber(it).value + '.pdf', data);
            }
            var blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
            var d = new Date();
            var p = function (n) { return (n < 10 ? '0' : '') + n; };
            var zipName = 'rename-invoice_' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + '.zip';
            triggerDownload(blob, zipName);
            notice(ready.length + ' file dikemas dalam ZIP.', 'success');
            try {
                var tk = localStorage.getItem('jwt_token');
                if (tk) {
                    var activeTool = (window.location.pathname || '').toLowerCase().indexOf('hijau') !== -1 ? 'rename_hijau' : 'rename_invoice';
                    fetch('/api/rename-audit/log', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tk },
                        body: JSON.stringify({
                            tool: activeTool,
                            action: 'download_zip',
                            status: 'success',
                            newFilename: zipName,
                            fileCount: ready.length,
                            fileSizeBytes: blob.size || 0,
                            notes: ready.map(function (it) { return validNumber(it).value + '.pdf'; }).slice(0, 10).join(', ')
                        })
                    }).catch(function () {});
                }
            } catch (e) {}
        } catch (err) {
            notice('Gagal membuat ZIP: ' + err.message, 'error');
        } finally {
            updateSummary();
        }
    }

    // Event
    function findItem(el) {
        var row = el.closest('.ri-row');
        if (!row) return null;
        var id = parseInt(row.getAttribute('data-id'), 10);
        return state.items.find(function (it) { return it.id === id; }) || null;
    }

    function bindEvents() {
        var drop = $('riDrop');
        var input = $('riFileInput');

        drop.addEventListener('click', function () { input.click(); });
        input.addEventListener('change', function () { addFiles(input.files); input.value = ''; });
        ['dragenter', 'dragover'].forEach(function (ev) {
            drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('drag'); });
        });
        ['dragleave', 'drop'].forEach(function (ev) {
            drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('drag'); });
        });
        drop.addEventListener('drop', function (e) { addFiles(e.dataTransfer.files); });

        $('riStartBtn').addEventListener('click', startScan);
        $('riStopBtn').addEventListener('click', function () { state.cancel = true; notice('Menghentikan setelah file berjalan selesai…', 'info'); });
        $('riZipBtn').addEventListener('click', downloadZip);
        function releaseItem(it) {
            if (!it) return;
            it.blob = null;
            it.file = null;
            it.preview = '';
            it.result = null;
        }

        $('riClearBtn').addEventListener('click', function () {
            if (state.running) return;
            state.items.forEach(releaseItem);
            state.items = [];
            input.value = '';
            updateProgress(0, 0);
            renderAll();
        });

        document.querySelectorAll('.ri-tab').forEach(function (tab) {
            tab.addEventListener('click', function () {
                state.filter = tab.getAttribute('data-filter');
                document.querySelectorAll('.ri-tab').forEach(function (t) { t.classList.toggle('active', t === tab); });
                state.items.forEach(renderRow);
            });
        });

        var list = $('riList');
        list.addEventListener('click', function (e) {
            var btn = e.target.closest('[data-act]');
            if (!btn) return;
            var item = findItem(btn);
            if (!item) return;
            var act = btn.getAttribute('data-act');

            if (act === 'remove') {
                releaseItem(item);
                state.items = state.items.filter(function (it) { return it !== item; });
                markDuplicates();
                renderAll();
            } else if (act === 'download') {
                downloadOne(item);
            } else if (act === 'confirm') {
                if (validNumber(item).ok) { item.confirmed = true; markDuplicates(); updateSummary(); }
            } else if (act === 'cand') {
                item.input = btn.getAttribute('data-val');
                item.confirmed = false;
                renderRow(item);
            } else if (act === 'retry') {
                item.status = 'queued';
                item.error = '';
                renderRow(item);
                updateToolbar();
                startScan();
            }
        });

        list.addEventListener('input', function (e) {
            if (!e.target.classList.contains('ri-input')) return;
            var item = findItem(e.target);
            if (!item) return;
            item.input = e.target.value.replace(/[^\d]/g, '');
            if (e.target.value !== item.input) e.target.value = item.input;
            item.confirmed = item.status === 'yakin' ? validNumber(item).ok : false;
            markDuplicates();
            updateSummary();
        });

        list.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' && e.target.classList.contains('ri-input')) {
                var item = findItem(e.target);
                if (item && item.status === 'cek' && validNumber(item).ok) {
                    item.confirmed = true;
                    markDuplicates();
                    updateSummary();
                }
            }
        });
    }

    window.initRenameInvoicePage = function (opts) {
        var drop = $('riDrop');
        if (!drop || drop.getAttribute('data-bound') === '1') return;
        drop.setAttribute('data-bound', '1');
        state.mode = (opts && opts.mode) || 'invoice';
        state.items = [];
        state.filter = 'all';
        state.running = false;
        state.cancel = false;
        if (!Rules) { notice('Modul aturan tidak termuat. Muat ulang halaman.', 'error'); return; }
        state.items = [];
        state.filter = 'all';
        bindEvents();
        renderAll();
    };
})();
