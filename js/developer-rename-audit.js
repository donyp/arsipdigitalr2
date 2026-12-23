(function () {
    let activeTab = 'detail';
    let currentPage = 1;
    let totalPages = 1;
    let cachedLogs = [];
    let cachedUserStats = [];

    function esc(v) {
        return String(v ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatWib(iso) {
        if (!iso) return '-';
        let s = String(iso).trim();
        if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(s)) {
            s = s.replace(' ', 'T') + 'Z';
        }
        const d = new Date(s);
        if (Number.isNaN(d.getTime())) return String(iso);
        return d.toLocaleString('id-ID', {
            timeZone: 'Asia/Jakarta',
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        }) + ' WIB';
    }

    function formatSize(bytes) {
        const b = Number(bytes) || 0;
        if (b <= 0) return '-';
        if (b < 1024) return `${b} B`;
        if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
        return `${(b / (1024 * 1024)).toFixed(2)} MB`;
    }

    function toolBadge(tool) {
        if (tool === 'rename_faktur') return '<span class="dra-badge dra-badge-faktur"><i class="fas fa-file-invoice"></i> Rename Faktur</span>';
        if (tool === 'rename_hijau') return '<span class="dra-badge dra-badge-hijau"><i class="fas fa-check-double"></i> Rename Hijau</span>';
        return '<span class="dra-badge dra-badge-invoice"><i class="fas fa-file-alt"></i> Rename Invoice</span>';
    }

    function actionLabel(action) {
        const map = {
            scan_rename: 'Scan & Rename',
            download_single: 'Download PDF',
            download_zip: 'Download ZIP',
            rename_failed: 'Gagal Rename'
        };
        return map[action] || action || '-';
    }

    function statusBadge(status) {
        if (status === 'failed') return '<span class="dra-badge dra-badge-failed">Gagal</span>';
        if (status === 'manual') return '<span class="dra-badge dra-badge-manual">Cek Manual</span>';
        return '<span class="dra-badge dra-badge-success">Berhasil</span>';
    }

    function buildQueryParams() {
        const params = new URLSearchParams();
        params.set('page', String(currentPage));
        params.set('limit', '50');
        const search = document.getElementById('draSearchInput')?.value?.trim() || '';
        const tool = document.getElementById('draToolFilter')?.value || '';
        const status = document.getElementById('draStatusFilter')?.value || '';
        const action = document.getElementById('draActionFilter')?.value || '';
        const user = document.getElementById('draUserFilter')?.value || '';
        const dateVal = document.getElementById('draDateFilter')?.value || '';
        if (search) params.set('search', search);
        if (tool) params.set('tool', tool);
        if (status) params.set('status', status);
        if (action) params.set('action', action);
        if (user) params.set('user', user);
        if (dateVal) {
            params.set('startDate', dateVal);
            params.set('endDate', dateVal);
        }
        return params;
    }

    function populateUserFilter(userStats) {
        const sel = document.getElementById('draUserFilter');
        if (!sel) return;
        const currentVal = sel.value;
        const options = ['<option value="">Semua User</option>'];
        (userStats || []).forEach((u) => {
            const val = u.user_id || u.user_username || '';
            if (!val) return;
            options.push(`<option value="${esc(val)}">${esc(u.user_name)} (@${esc(u.user_username)}) · ${u.total}</option>`);
        });
        sel.innerHTML = options.join('');
        if (currentVal) sel.value = currentVal;
    }

    function renderSummary(summary) {
        const s = summary || {};
        const byTool = s.byTool || {};
        const setTxt = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.textContent = String(val ?? 0);
        };
        setTxt('statTotal', s.totalEvents || 0);
        setTxt('statFaktur', byTool.rename_faktur || 0);
        setTxt('statInvoice', byTool.rename_invoice || 0);
        setTxt('statHijau', byTool.rename_hijau || 0);
        setTxt('statUsers', s.uniqueUsers || 0);
        setTxt('statIssues', (s.totalFailed || 0) + (s.totalManual || 0));
    }

    function renderDetailTable(logs, pagination) {
        const tbody = document.getElementById('draTableBody');
        const pageInfo = document.getElementById('draPageInfo');
        const prevBtn = document.getElementById('draPrevPageBtn');
        const nextBtn = document.getElementById('draNextPageBtn');
        const badge = document.getElementById('draTabDetailCount');

        if (badge) badge.textContent = String(pagination?.total ?? logs.length);

        if (!logs || logs.length === 0) {
            tbody.innerHTML = '<tr><td colspan="9" class="dra-empty">Belum ada data penggunaan rename yang sesuai filter.</td></tr>';
        } else {
            tbody.innerHTML = logs.map((r, idx) => {
                const fileMeta = [
                    r.file_size_bytes ? formatSize(r.file_size_bytes) : '',
                    r.page_count ? `${r.page_count} hal` : '',
                    r.file_count > 1 ? `${r.file_count} file` : '',
                    r.duration_ms ? `${r.duration_ms} ms` : ''
                ].filter(Boolean).join(' · ') || '-';

                return `
                    <tr>
                        <td class="dra-mono" style="white-space:nowrap;">${esc(formatWib(r.created_at))}</td>
                        <td>
                            <div class="dra-user-cell">
                                <span class="dra-user-name">${esc(r.user_name)}</span>
                                <span class="dra-user-meta">
                                    <span>@${esc(r.user_username)}</span>
                                    <span class="dra-badge dra-badge-role">${esc(r.user_role)}</span>
                                    ${r.zona_id ? `<span>Zona ${esc(r.zona_id)}</span>` : ''}
                                </span>
                            </div>
                        </td>
                        <td>${toolBadge(r.tool)}</td>
                        <td>
                            <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-start;">
                                <span style="font-size:12px;font-weight:600;">${esc(actionLabel(r.action_type))}</span>
                                ${statusBadge(r.status)}
                            </div>
                        </td>
                        <td>
                            <div class="dra-file-flow" title="${esc(r.old_filename)} -> ${esc(r.new_filename)}">
                                <span class="dra-file-old">${esc(r.old_filename || '-')}</span>
                                <span class="dra-file-new"><i class="fas fa-arrow-right" style="font-size:10px;opacity:0.65;margin-right:4px;"></i>${esc(r.new_filename || '-')}</span>
                            </div>
                        </td>
                        <td class="dra-mono">${esc(r.detected_number || '-')}</td>
                        <td style="font-size:12px;white-space:nowrap;">${esc(fileMeta)}</td>
                        <td class="dra-mono">${esc(r.ip_address || '-')}</td>
                        <td>
                            <div style="display:flex;gap:6px;">
                                <button type="button" class="dra-mini-btn dra-detail-btn" data-idx="${idx}" title="Lihat Detail">
                                    <i class="fas fa-eye"></i>
                                </button>
                                <button type="button" class="dra-mini-btn dra-mini-btn-del dra-del-btn" data-id="${esc(r.id)}" title="Hapus Log">
                                    <i class="fas fa-trash"></i>
                                </button>
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');
        }

        totalPages = Math.max(1, pagination?.totalPages || 1);
        const totalItems = pagination?.total ?? logs.length;
        if (pageInfo) {
            pageInfo.textContent = `Halaman ${currentPage} dari ${totalPages} (${totalItems} total aktivitas)`;
        }
        if (prevBtn) prevBtn.disabled = currentPage <= 1;
        if (nextBtn) nextBtn.disabled = currentPage >= totalPages;

        tbody.querySelectorAll('.dra-detail-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const item = cachedLogs[Number(btn.getAttribute('data-idx'))];
                if (item) openDetailModal(item);
            });
        });

        tbody.querySelectorAll('.dra-del-btn').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const id = btn.getAttribute('data-id');
                if (!id) return;
                const token = localStorage.getItem('jwt_token');
                await fetch(`/api/developer/rename-audit/${encodeURIComponent(id)}`, {
                    method: 'DELETE',
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                loadRenameAudit();
            });
        });
    }

    function renderUsersTable(userStats) {
        const tbody = document.getElementById('draUsersTableBody');
        const badge = document.getElementById('draTabUsersCount');
        if (badge) badge.textContent = String((userStats || []).length);

        if (!userStats || userStats.length === 0) {
            tbody.innerHTML = '<tr><td colspan="11" class="dra-empty">Belum ada data penggunaan per user.</td></tr>';
            return;
        }

        tbody.innerHTML = userStats.map((u) => `
            <tr>
                <td>
                    <div class="dra-user-cell">
                        <span class="dra-user-name">${esc(u.user_name)}</span>
                        <span class="dra-user-meta">@${esc(u.user_username)}</span>
                    </div>
                </td>
                <td>
                    <span class="dra-badge dra-badge-role">${esc(u.user_role)}</span>
                    ${u.zona_id ? `<span style="font-size:12px;margin-left:6px;">Zona ${esc(u.zona_id)}</span>` : ''}
                </td>
                <td><strong>${u.total}</strong></td>
                <td>${u.rename_faktur}</td>
                <td>${u.rename_invoice}</td>
                <td>${u.rename_hijau}</td>
                <td style="color:#34d399;font-weight:700;">${u.success}</td>
                <td style="color:#60a5fa;font-weight:700;">${u.downloads}</td>
                <td style="color:#fbbf24;font-weight:700;">${u.failed + u.manual}</td>
                <td class="dra-mono" style="white-space:nowrap;">${esc(formatWib(u.last_used_at))}</td>
                <td>
                    <button type="button" class="dra-mini-btn dra-filter-user-btn" data-user="${esc(u.user_id || u.user_username)}">
                        Lihat Log
                    </button>
                </td>
            </tr>
        `).join('');

        tbody.querySelectorAll('.dra-filter-user-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const uVal = btn.getAttribute('data-user') || '';
                const sel = document.getElementById('draUserFilter');
                if (sel) sel.value = uVal;
                currentPage = 1;
                switchTab('detail');
                loadRenameAudit();
            });
        });
    }

    function openDetailModal(r) {
        if (typeof Swal === 'undefined') return;
        const rows = [
            ['Waktu (WIB)', formatWib(r.created_at)],
            ['User', `${r.user_name} (@${r.user_username})`],
            ['Role / Zona', `${r.user_role}${r.zona_id ? ' · Zona ' + r.zona_id : ''}`],
            ['Fitur', r.tool],
            ['Aksi', actionLabel(r.action_type)],
            ['Status', r.status],
            ['File Asli', r.old_filename || '-'],
            ['File Baru', r.new_filename || '-'],
            ['No. Faktur / Invoice', r.detected_number || '-'],
            ['Nama Toko', r.nama_toko || '-'],
            ['Harga / PPN', r.harga ? `${r.harga} (PPN: ${r.ppn || '-'})` : '-'],
            ['Ukuran / Halaman', `${formatSize(r.file_size_bytes)} · ${r.page_count || 0} hal · ${r.file_count || 1} file`],
            ['Durasi Proses', r.duration_ms ? `${r.duration_ms} ms` : '-'],
            ['IP Address', r.ip_address || '-'],
            ['User-Agent', r.user_agent || '-'],
            ['Catatan / Error', r.error_reason || r.notes || '-']
        ];

        const html = `
            <div style="text-align:left;max-height:62vh;overflow-y:auto;font-size:12.5px;line-height:1.55;">
                ${rows.map(([k, v]) => `
                    <div style="display:grid;grid-template-columns:135px 1fr;gap:8px;padding:6px 0;border-bottom:1px solid rgba(148,163,184,0.14);">
                        <strong style="color:#94a3b8;">${esc(k)}</strong>
                        <span style="word-break:break-word;">${esc(v)}</span>
                    </div>
                `).join('')}
            </div>
        `;

        Swal.fire({
            title: 'Detail Aktivitas Rename',
            html,
            width: 620,
            confirmButtonText: 'Tutup',
            background: '#131826',
            color: '#f8fafc'
        });
    }

    function switchTab(tab) {
        activeTab = tab;
        document.getElementById('draTabDetail')?.classList.toggle('active', tab === 'detail');
        document.getElementById('draTabUsers')?.classList.toggle('active', tab === 'users');
        const detailSec = document.getElementById('draDetailSection');
        const usersSec = document.getElementById('draUsersSection');
        if (detailSec) detailSec.style.display = tab === 'detail' ? '' : 'none';
        if (usersSec) usersSec.style.display = tab === 'users' ? '' : 'none';
    }

    async function loadRenameAudit() {
        const token = localStorage.getItem('jwt_token');
        if (!token) return;
        try {
            const params = buildQueryParams();
            const res = await fetch(`/api/developer/rename-audit?${params.toString()}`, {
                cache: 'no-store',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Gagal memuat audit rename');

            cachedLogs = data.logs || [];
            cachedUserStats = data.userStats || [];
            renderSummary(data.summary);
            populateUserFilter(cachedUserStats);
            renderDetailTable(cachedLogs, data.pagination);
            renderUsersTable(cachedUserStats);
        } catch (err) {
            const tbody = document.getElementById('draTableBody');
            if (tbody) {
                tbody.innerHTML = `<tr><td colspan="9" class="dra-empty" style="color:#f87171;">${esc(err.message)}</td></tr>`;
            }
        }
    }

    function getCurrentUserRole() {
        try {
            if (window.currentUser && window.currentUser.role) {
                return String(window.currentUser.role).trim().toLowerCase();
            }
            const raw = localStorage.getItem('user') || localStorage.getItem('user_info');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.role) return String(parsed.role).trim().toLowerCase();
            }
        } catch (_) {}
        return '';
    }

    window.initDeveloperRenameAuditPage = function () {
        const role = getCurrentUserRole();
        if (role !== 'developer' && role !== 'moderator') {
            window.location.replace('/dashboard');
            return;
        }

        document.getElementById('draTabDetail')?.addEventListener('click', () => switchTab('detail'));
        document.getElementById('draTabUsers')?.addEventListener('click', () => switchTab('users'));
        document.getElementById('draRefreshBtn')?.addEventListener('click', loadRenameAudit);

        let searchTimer = null;
        document.getElementById('draSearchInput')?.addEventListener('input', () => {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => { currentPage = 1; loadRenameAudit(); }, 260);
        });

        ['draToolFilter', 'draStatusFilter', 'draActionFilter', 'draUserFilter', 'draDateFilter'].forEach((id) => {
            document.getElementById(id)?.addEventListener('change', () => {
                currentPage = 1;
                loadRenameAudit();
            });
        });

        document.getElementById('draResetFilterBtn')?.addEventListener('click', () => {
            ['draSearchInput', 'draToolFilter', 'draStatusFilter', 'draActionFilter', 'draUserFilter', 'draDateFilter'].forEach((id) => {
                const el = document.getElementById(id);
                if (el) el.value = '';
            });
            currentPage = 1;
            loadRenameAudit();
        });

        document.getElementById('draPrevPageBtn')?.addEventListener('click', () => {
            if (currentPage > 1) { currentPage--; loadRenameAudit(); }
        });
        document.getElementById('draNextPageBtn')?.addEventListener('click', () => {
            if (currentPage < totalPages) { currentPage++; loadRenameAudit(); }
        });

        document.getElementById('draExportBtn')?.addEventListener('click', async () => {
            const token = localStorage.getItem('jwt_token');
            if (!token) return;
            const params = buildQueryParams();
            const res = await fetch(`/api/developer/rename-audit/export/csv?${params.toString()}`, {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (!res.ok) return;
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `audit-rename-${new Date().toISOString().slice(0, 10)}.csv`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1500);
        });

        document.getElementById('draClearAllBtn')?.addEventListener('click', async () => {
            if (typeof Swal !== 'undefined') {
                const ok = await Swal.fire({
                    icon: 'warning',
                    title: 'Bersihkan semua log rename?',
                    text: 'Seluruh riwayat audit penggunaan rename akan dihapus permanen.',
                    showCancelButton: true,
                    confirmButtonText: 'Ya, Hapus Semua',
                    cancelButtonText: 'Batal',
                    confirmButtonColor: '#ef4444'
                });
                if (!ok.isConfirmed) return;
            }
            const token = localStorage.getItem('jwt_token');
            await fetch('/api/developer/rename-audit', {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            currentPage = 1;
            loadRenameAudit();
        });

        loadRenameAudit();
    };
})();
