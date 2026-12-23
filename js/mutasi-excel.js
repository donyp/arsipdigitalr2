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

    function fmtRp(n) {
        if (n === null || n === undefined || n === '') return '-';
        const num = Number(n);
        if (!Number.isFinite(num)) return '-';
        return 'Rp ' + num.toLocaleString('id-ID');
    }

    function fmtNum(n) {
        if (n === null || n === undefined || n === '') return '-';
        const num = Number(n);
        if (!Number.isFinite(num)) return '-';
        return num.toLocaleString('id-ID');
    }

    function renderTable() {
        const tbody = document.getElementById('mxTableBody');
        if (!tbody || !parsedState) return;

        const q = (document.getElementById('mxSearchInput')?.value || '').trim().toLowerCase();
        const typeFilter = document.getElementById('mxTypeFilter')?.value || 'all';

        const filtered = (parsedState.transactions || []).filter((tx) => {
            if (typeFilter === 'kredit' && !(tx.kredit > 0)) return false;
            if (typeFilter === 'debit' && !(tx.debit > 0)) return false;
            if (typeFilter === 'mismatch' && tx.status_cek === 'OK') return false;
            if (q) {
                const hay = `${tx.tanggal} ${tx.keterangan} ${tx.ref}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });

        if (filtered.length === 0) {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:28px;color:#94a3b8;">Tidak ada transaksi yang sesuai filter.</td></tr>';
            return;
        }

        tbody.innerHTML = filtered.map((tx) => `
            <tr>
                <td>${tx.no}</td>
                <td style="font-family:'JetBrains Mono',monospace;white-space:nowrap;">${esc(tx.tanggal)}</td>
                <td>${esc(tx.keterangan)}</td>
                <td style="font-family:'JetBrains Mono',monospace;">${esc(tx.ref || '-')}</td>
                <td class="mx-num" style="color:${tx.debit > 0 ? '#f87171' : 'inherit'};">${tx.debit > 0 ? fmtNum(tx.debit) : '-'}</td>
                <td class="mx-num" style="color:${tx.kredit > 0 ? '#34d399' : 'inherit'};">${tx.kredit > 0 ? fmtNum(tx.kredit) : '-'}</td>
                <td class="mx-num">${tx.saldo !== null && tx.saldo !== undefined ? fmtNum(tx.saldo) : '-'}</td>
                <td>
                    ${tx.status_cek === 'OK'
                        ? '<span class="mx-badge-ok">OK</span>'
                        : '<span class="mx-badge-warn">Cek Selisih</span>'}
                </td>
            </tr>
        `).join('');
    }

    function renderResult(data) {
        parsedState = data;
        const meta = data.metadata || {};
        const sum = data.summary || {};

        document.getElementById('mxResultSection').style.display = 'block';
        document.getElementById('mxDownloadBtn').style.display = 'inline-flex';
        document.getElementById('mxResetBtn').style.display = 'inline-flex';

        document.getElementById('mxStatBank').textContent = `${String(data.bank || meta.bank || '-').toUpperCase()} · ${meta.accountNumber || '-'}`;
        document.getElementById('mxStatCount').textContent = String(sum.totalTransactions || 0);
        document.getElementById('mxStatKredit').textContent = fmtRp(sum.totalKredit || 0);
        document.getElementById('mxStatDebit').textContent = fmtRp(sum.totalDebit || 0);

        const cekLabel = sum.mismatchCount === 0 ? 'Balance OK' : `${sum.mismatchCount} selisih`;
        document.getElementById('mxStatSaldo').innerHTML = `${fmtRp(sum.closingBalance)} <span style="font-size:11.5px;font-weight:600;color:${sum.mismatchCount === 0 ? '#34d399' : '#fbbf24'};">(${cekLabel})</span>`;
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

            if ((data.transactions || []).length === 0 && typeof Swal !== 'undefined') {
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
        if (!parsedState || !(parsedState.transactions || []).length) return;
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
                    metadata: parsedState.metadata,
                    transactions: parsedState.transactions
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
        if (drop && input) {
            drop.addEventListener('click', () => input.click());
            input.addEventListener('change', () => {
                if (input.files && input.files[0]) handleFileUpload(input.files[0]);
                input.value = '';
            });
            ['dragenter', 'dragover'].forEach((ev) => {
                drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('drag'); });
            });
            ['dragleave', 'drop'].forEach((ev) => {
                drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('drag'); });
            });
            drop.addEventListener('drop', (e) => {
                const file = e.dataTransfer?.files?.[0];
                if (file) handleFileUpload(file);
            });
        }

        document.getElementById('mxSearchInput')?.addEventListener('input', renderTable);
        document.getElementById('mxTypeFilter')?.addEventListener('change', renderTable);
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
