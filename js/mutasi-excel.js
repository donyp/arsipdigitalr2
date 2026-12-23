(function () {
    let selectedBank = 'auto';
    let parsedState = null;

    function esc(v) {
        return String(v ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function fmtNum(n) {
        const num = Number(n);
        if (!Number.isFinite(num)) return String(n ?? '');
        return num.toLocaleString('id-ID');
    }

    function renderTable() {
        const thead = document.getElementById('mxTableHead');
        const tbody = document.getElementById('mxTableBody');
        if (!thead || !tbody || !parsedState) return;

        const cols = parsedState.columns || [];
        const rows = parsedState.rows || [];
        const q = (document.getElementById('mxSearchInput')?.value || '').trim().toLowerCase();

        thead.innerHTML = `<tr>${cols.map((c) => {
            const isNumCol = /DEBIT|DEBET|KREDIT|CREDIT|SALDO|BALANCE|MUTASI/i.test(c);
            return `<th class="${isNumCol ? 'mx-num' : ''}">${esc(c)}</th>`;
        }).join('')}</tr>`;

        const filtered = rows.filter((row) => {
            if (!q) return true;
            return row.some((cell) => String(cell ?? '').toLowerCase().includes(q));
        });

        if (filtered.length === 0) {
            tbody.innerHTML = `<tr><td colspan="${Math.max(1, cols.length)}" style="text-align:center;padding:28px;color:#94a3b8;">Tidak ada data yang sesuai filter.</td></tr>`;
            return;
        }

        tbody.innerHTML = filtered.map((row) => `
            <tr>
                ${cols.map((c, idx) => {
                    const val = row[idx];
                    const isNum = typeof val === 'number';
                    return `<td class="${isNum ? 'mx-num' : ''}">${isNum ? fmtNum(val) : esc(val ?? '')}</td>`;
                }).join('')}
            </tr>
        `).join('');
    }

    function renderResult(data) {
        parsedState = data;
        const meta = data.metadata || {};
        const rows = data.rows || [];

        document.getElementById('mxResultSection').style.display = 'block';
        document.getElementById('mxDownloadBtn').style.display = 'inline-flex';
        document.getElementById('mxResetBtn').style.display = 'inline-flex';

        document.getElementById('mxStatBank').textContent = `${String(data.bank || meta.bank || '-').toUpperCase()} · ${meta.accountNumber || '-'}`;
        document.getElementById('mxStatCount').textContent = String(rows.length);
        document.getElementById('mxMetaLine').textContent = `Pemilik: ${meta.accountName || '-'} · Periode: ${meta.period || '-'}`;

        renderTable();
    }

    async function handleFileUpload(file) {
        if (!file) return;
        const token = localStorage.getItem('jwt_token');
        if (!token) {
            window.location.href = '/login';
            return;
        }

        const dropTitle = document.getElementById('mxDropTitle');
        const origTitle = dropTitle ? dropTitle.textContent : '';
        if (dropTitle) dropTitle.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Memproses ${esc(file.name)}...`;

        try {
            const fd = new FormData();
            fd.append('file', file);
            fd.append('bank', selectedBank);

            const res = await fetch('/api/mutasi/parse', {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}` },
                body: fd
            });
            const data = await res.json();
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Gagal memproses mutasi rekening');
            }

            renderResult(data);
            if (dropTitle) dropTitle.textContent = `File aktif: ${file.name}`;

            if ((data.rows || []).length === 0 && typeof Swal !== 'undefined') {
                Swal.fire({
                    icon: 'warning',
                    title: 'Transaksi tidak terdeteksi',
                    text: 'Pastikan file PDF berupa e-Statement asli (bukan hasil scan gambar) atau coba pilih bank secara manual.'
                });
            }
        } catch (err) {
            if (dropTitle) dropTitle.textContent = origTitle;
            if (typeof Swal !== 'undefined') {
                Swal.fire({ icon: 'error', title: 'Gagal Memproses', text: err.message });
            }
        }
    }

    async function downloadExcel() {
        if (!parsedState || !(parsedState.rows || []).length) return;
        const token = localStorage.getItem('jwt_token');
        if (!token) return;

        const btn = document.getElementById('mxDownloadBtn');
        const orig = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Membuat Excel...';

        try {
            const res = await fetch('/api/mutasi/export-excel', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({
                    bank: parsedState.bank,
                    columns: parsedState.columns,
                    rows: parsedState.rows
                })
            });
            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                throw new Error(err.error || 'Gagal membuat Excel');
            }
            const blob = await res.blob();
            const safeBank = String(parsedState.bank || 'MUTASI').toUpperCase();
            const filename = `Mutasi_${safeBank}_${new Date().toISOString().slice(0, 10)}.xlsx`;
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1500);
        } catch (err) {
            if (typeof Swal !== 'undefined') {
                Swal.fire({ icon: 'error', title: 'Gagal Export', text: err.message });
            }
        } finally {
            btn.disabled = false;
            btn.innerHTML = orig;
        }
    }

    window.initMutasiExcelPage = function () {
        const pills = document.querySelectorAll('#mxBankPills .mx-bank-pill');
        pills.forEach((pill) => {
            pill.addEventListener('click', () => {
                pills.forEach((p) => p.classList.remove('active'));
                pill.classList.add('active');
                selectedBank = pill.getAttribute('data-bank') || 'auto';
            });
        });

        const drop = document.getElementById('mxDropzone');
        const input = document.getElementById('mxFileInput');
        if (drop && input && !drop.dataset.bound) {
            drop.dataset.bound = '1';
            drop.addEventListener('click', () => input.click());
            input.addEventListener('change', () => {
                if (input.files && input.files[0]) handleFileUpload(input.files[0]);
                input.value = '';
            });
            ['dragenter', 'dragover'].forEach((ev) => {
                drop.addEventListener(ev, (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
                    drop.classList.add('drag');
                });
            });
            drop.addEventListener('dragleave', (e) => {
                e.preventDefault();
                e.stopPropagation();
                drop.classList.remove('drag');
            });
            drop.addEventListener('drop', (e) => {
                e.preventDefault();
                e.stopPropagation();
                drop.classList.remove('drag');
                let file = e.dataTransfer?.files?.[0] || null;
                if (!file && e.dataTransfer?.items?.length) {
                    for (const item of e.dataTransfer.items) {
                        if (item.kind === 'file') {
                            file = item.getAsFile();
                            if (file) break;
                        }
                    }
                }
                if (file) handleFileUpload(file);
            });
        }

        if (!window.__mxDocDragBound) {
            window.__mxDocDragBound = true;
            document.addEventListener('dragover', (e) => {
                if (document.getElementById('mxDropzone')) e.preventDefault();
            });
            document.addEventListener('drop', (e) => {
                const dz = document.getElementById('mxDropzone');
                if (!dz) return;
                e.preventDefault();
                if (e.target !== dz && !dz.contains(e.target)) return;
            });
        }

        document.getElementById('mxSearchInput')?.addEventListener('input', renderTable);
        document.getElementById('mxDownloadBtn')?.addEventListener('click', downloadExcel);
        document.getElementById('mxResetBtn')?.addEventListener('click', () => {
            parsedState = null;
            document.getElementById('mxResultSection').style.display = 'none';
            document.getElementById('mxDownloadBtn').style.display = 'none';
            document.getElementById('mxResetBtn').style.display = 'none';
            document.getElementById('mxDropTitle').textContent = 'Pilih atau tarik file mutasi rekening ke sini';
        });
    };
})();
