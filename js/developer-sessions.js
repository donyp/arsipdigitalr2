(function () {
    'use strict';

    let allSessions = [];
    let activeTab = 'active'; // 'active' | 'history'
    let autoRefreshTimer = null;

    function getAuthToken() {
        return localStorage.getItem('jwt_token') || localStorage.getItem('token') || '';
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

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function parseUtcDate(isoStr) {
        if (!isoStr) return null;
        let s = String(isoStr).trim();
        if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(s)) {
            s = s.replace(' ', 'T') + 'Z';
        }
        const d = new Date(s);
        return Number.isNaN(d.getTime()) ? null : d;
    }

    function formatWib(isoStr) {
        const d = parseUtcDate(isoStr);
        if (!d) return '-';
        try {
            return d.toLocaleString('id-ID', {
                timeZone: 'Asia/Jakarta',
                day: '2-digit',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
            }) + ' WIB';
        } catch (_) {
            return String(isoStr);
        }
    }

    function formatRelative(isoStr) {
        const d = parseUtcDate(isoStr);
        if (!d) return '';
        const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
        if (diffSec < 60) return 'Baru saja';
        const mins = Math.floor(diffSec / 60);
        if (mins < 60) return `${mins} menit lalu`;
        const hrs = Math.floor(mins / 60);
        if (hrs < 24) return `${hrs} jam lalu`;
        return `${Math.floor(hrs / 24)} hari lalu`;
    }

    function getDeviceIcon(deviceType) {
        const t = String(deviceType || '').toLowerCase();
        if (t === 'mobile') return 'fa-mobile-alt';
        if (t === 'tablet') return 'fa-tablet-alt';
        return 'fa-desktop';
    }

    function formatRoleLabel(role) {
        return String(role || 'user').replace(/_/g, ' ').toUpperCase();
    }

    function renderRoleOptions(roles) {
        const select = document.getElementById('dsRoleFilter');
        if (!select) return;
        const current = select.value || 'all';
        select.innerHTML = '<option value="all">Semua Role</option>' +
            (roles || []).map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(formatRoleLabel(r))}</option>`).join('');
        if (Array.from(select.options).some((o) => o.value === current)) {
            select.value = current;
        }
    }

    function updateStats(summary) {
        const s = summary || {};
        const setEl = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.textContent = val;
        };
        setEl('dsStatActive', String(s.total_active || 0));
        setEl('dsStatUsers', String(s.unique_users || 0));
        setEl('dsStatDevices', `${s.desktop_count || 0} / ${s.mobile_count || 0}`);
        setEl('dsStatTabletSub', `Tablet: ${s.tablet_count || 0}`);
        setEl('dsStatNewDev', String(s.new_device_24h || 0));
        setEl('dsTabActiveCount', String(s.total_active || 0));
        setEl('dsTabHistoryCount', String(s.total_history || 0));
    }

    function renderTable() {
        const tbody = document.getElementById('dsTableBody');
        if (!tbody) return;

        const q = (document.getElementById('dsSearchInput')?.value || '').trim().toLowerCase();
        const roleFilter = document.getElementById('dsRoleFilter')?.value || 'all';
        const deviceFilter = document.getElementById('dsDeviceFilter')?.value || 'all';

        const currentTab = document.querySelector('.ds-tab-btn.active')?.getAttribute('data-tab') || activeTab || 'active';
        const filtered = allSessions.filter((s) => {
            if (currentTab === 'active' && !s.is_online) return false;
            if (currentTab === 'history' && s.is_online) return false;
            if (roleFilter !== 'all' && s.user_role !== roleFilter) return false;
            if (deviceFilter !== 'all' && s.device_type !== deviceFilter) return false;
            if (q) {
                const hay = `${s.user_name} ${s.username} ${s.user_email} ${s.user_role} ${s.ip_address} ${s.browser} ${s.os}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });

        if (filtered.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="7" class="ds-empty">
                        <i class="fas fa-inbox" style="font-size:22px;margin-bottom:8px;opacity:0.6;"></i>
                        <div>Tidak ada sesi yang sesuai dengan filter.</div>
                    </td>
                </tr>
            `;
            return;
        }

        tbody.innerHTML = filtered.map((s) => {
            const initial = (s.user_name || s.username || 'U').charAt(0).toUpperCase();
            return `
                <tr>
                    <td>
                        <div class="ds-user-cell">
                            <div class="ds-avatar">${escapeHtml(initial)}</div>
                            <div>
                                <div style="font-weight:700;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                    <span>${escapeHtml(s.user_name)}</span>
                                    ${s.is_current ? '<span class="ds-badge ds-badge-self">Sesi Anda</span>' : ''}
                                </div>
                                <div style="font-size:12px;color:#94a3b8;margin-top:2px;">
                                    @${escapeHtml(s.username)} · ${escapeHtml(s.user_email)}
                                </div>
                                <div style="margin-top:4px;">
                                    <span class="ds-badge ds-badge-role">${escapeHtml(formatRoleLabel(s.user_role))}</span>
                                </div>
                            </div>
                        </div>
                    </td>
                    <td>
                        <div style="display:flex;align-items:center;gap:9px;">
                            <i class="fas ${getDeviceIcon(s.device_type)}" style="font-size:16px;color:#818cf8;width:20px;text-align:center;"></i>
                            <div>
                                <div style="font-weight:600;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                                    <span>${escapeHtml(s.browser)} · ${escapeHtml(s.os)}</span>
                                    ${s.is_new_device ? '<span class="ds-badge ds-badge-new"><i class="fas fa-bolt"></i> Perangkat Baru</span>' : ''}
                                </div>
                                <div style="font-size:11.5px;color:#94a3b8;">${escapeHtml(s.device_type)}</div>
                            </div>
                        </div>
                    </td>
                    <td class="ds-mono">${escapeHtml(s.ip_address)}</td>
                    <td>
                        <div>${escapeHtml(formatWib(s.created_at))}</div>
                    </td>
                    <td>
                        <div>${escapeHtml(formatWib(s.last_activity))}</div>
                        <div style="font-size:11.5px;color:#94a3b8;">${escapeHtml(formatRelative(s.last_activity))}</div>
                    </td>
                    <td>
                        ${s.is_online
                            ? '<span class="ds-badge ds-badge-active"><i class="fas fa-circle" style="font-size:7px;"></i> Aktif</span>'
                            : (!s.is_valid
                                ? '<span class="ds-badge ds-badge-revoked"><i class="fas fa-sign-out-alt"></i> Logout</span>'
                                : '<span class="ds-badge ds-badge-revoked"><i class="fas fa-ban"></i> Nonaktif</span>')}
                    </td>
                    <td>
                        <div class="ds-actions-cell">
                            ${!s.is_current ? (s.is_online ? `
                                <button type="button" class="ds-mini-btn ds-revoke-one" data-sid="${escapeHtml(s.session_id)}" data-name="${escapeHtml(s.user_name)}" data-mode="revoke">
                                    Putus Sesi
                                </button>
                                <button type="button" class="ds-mini-btn ds-mini-btn-warn ds-revoke-user" data-uid="${escapeHtml(s.user_id)}" data-name="${escapeHtml(s.user_name)}" data-mode="revoke" title="Putus semua perangkat milik user ini">
                                    Putus User
                                </button>
                            ` : `
                                <button type="button" class="ds-mini-btn ds-revoke-one" data-sid="${escapeHtml(s.session_id)}" data-name="${escapeHtml(s.user_name)}" data-mode="delete" title="Hapus catatan sesi ini">
                                    Hapus Sesi
                                </button>
                                <button type="button" class="ds-mini-btn ds-mini-btn-warn ds-revoke-user" data-uid="${escapeHtml(s.user_id)}" data-name="${escapeHtml(s.user_name)}" data-mode="delete" title="Hapus semua riwayat sesi milik user ini">
                                    Hapus User
                                </button>
                            `) : '<span style="font-size:11.5px;color:#64748b;">-</span>'}
                        </div>
                    </td>
                </tr>
            `;
        }).join('');

        tbody.querySelectorAll('.ds-revoke-one').forEach((btn) => {
            btn.addEventListener('click', () => handleRevokeOne(btn.dataset.sid, btn.dataset.name, btn.dataset.mode));
        });
        tbody.querySelectorAll('.ds-revoke-user').forEach((btn) => {
            btn.addEventListener('click', () => handleRevokeUser(btn.dataset.uid, btn.dataset.name, btn.dataset.mode));
        });
    }

    async function fetchSessions(silent = false) {
        const refreshBtn = document.getElementById('dsRefreshBtn');
        if (refreshBtn && !silent) refreshBtn.disabled = true;

        try {
            const res = await fetch('/api/developer/sessions?status=all', {
                headers: { 'Authorization': `Bearer ${getAuthToken()}` },
                cache: 'no-store'
            });
            const data = await res.json();
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Gagal memuat sesi global');
            }
            allSessions = data.sessions || [];
            updateStats(data.summary);
            renderRoleOptions(data.available_roles || []);
            renderTable();
        } catch (err) {
            const tbody = document.getElementById('dsTableBody');
            if (tbody && !silent) {
                tbody.innerHTML = `<tr><td colspan="7" class="ds-empty" style="color:#f87171;">${escapeHtml(err.message)}</td></tr>`;
            }
        } finally {
            if (refreshBtn) refreshBtn.disabled = false;
        }
    }

    async function confirmAction(title, text, confirmText) {
        if (typeof Swal === 'undefined') return window.confirm(`${title}\n${text}`);
        const res = await Swal.fire({
            icon: 'warning',
            title,
            text,
            background: '#111827',
            color: '#f8fafc',
            showCancelButton: true,
            confirmButtonText: confirmText,
            cancelButtonText: 'Batal',
            confirmButtonColor: '#ef4444'
        });
        return res.isConfirmed;
    }

    function showToast(icon, title) {
        if (typeof Swal === 'undefined') return;
        Swal.fire({
            toast: true,
            position: 'top-end',
            icon,
            title,
            showConfirmButton: false,
            timer: 2300,
            background: '#111827',
            color: '#f8fafc'
        });
    }

    async function handleRevokeOne(sessionId, userName, mode = 'revoke') {
        if (!sessionId) return;
        const isDel = mode === 'delete';
        const ok = await confirmAction(
            isDel ? 'Hapus riwayat sesi ini?' : 'Putus sesi perangkat ini?',
            isDel ? `Catatan sesi milik ${userName} akan dihapus permanen.` : `Perangkat milik ${userName} akan langsung logout.`,
            isDel ? 'Ya, Hapus Sesi' : 'Ya, Putus Sesi'
        );
        if (!ok) return;

        try {
            const res = await fetch('/api/developer/sessions/revoke', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${getAuthToken()}`
                },
                body: JSON.stringify({ session_id: sessionId })
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.error || 'Gagal memproses sesi');
            showToast('success', isDel ? 'Riwayat sesi berhasil dihapus' : 'Sesi perangkat berhasil diputus');
            fetchSessions(true);
        } catch (err) {
            showToast('error', err.message);
        }
    }

    async function handleRevokeUser(userId, userName, mode = 'revoke') {
        if (!userId) return;
        const isDel = mode === 'delete';
        const ok = await confirmAction(
            isDel ? `Hapus semua sesi ${userName}?` : `Putus semua sesi ${userName}?`,
            isDel ? 'Seluruh riwayat & sesi milik akun ini akan dihapus permanen.' : 'Semua perangkat yang sedang login pada akun ini akan otomatis keluar.',
            isDel ? 'Ya, Hapus Semua' : 'Ya, Putus Semua'
        );
        if (!ok) return;

        try {
            const res = await fetch('/api/developer/sessions/revoke-user', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${getAuthToken()}`
                },
                body: JSON.stringify({ user_id: userId })
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.error || 'Gagal memproses sesi user');
            showToast('success', isDel ? `Semua sesi ${userName} dihapus` : `Semua sesi ${userName} diputus`);
            fetchSessions(true);
        } catch (err) {
            showToast('error', err.message);
        }
    }

    async function handleRevokeAll() {
        const roleFilter = document.getElementById('dsRoleFilter')?.value || 'all';
        const targetLabel = roleFilter === 'all' ? 'SEMUA role & user' : `role ${formatRoleLabel(roleFilter)}`;
        const ok = await confirmAction(
            `Putus semua sesi aktif (${targetLabel})?`,
            'Seluruh perangkat target akan dipaksa logout (sesi Anda saat ini tetap aman).',
            'Ya, Putus Semua'
        );
        if (!ok) return;

        try {
            const res = await fetch('/api/developer/sessions/revoke-all', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${getAuthToken()}`
                },
                body: JSON.stringify({ role: roleFilter })
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.error || 'Gagal memutus semua sesi');
            showToast('success', data.message || 'Semua sesi target berhasil diputus');
            fetchSessions(true);
        } catch (err) {
            showToast('error', err.message);
        }
    }

    function setupAutoRefresh() {
        if (autoRefreshTimer) {
            clearInterval(autoRefreshTimer);
            autoRefreshTimer = null;
        }
        const cb = document.getElementById('dsAutoRefresh');
        if (cb && cb.checked) {
            autoRefreshTimer = setInterval(() => {
                if (!document.getElementById('dsTableBody')) {
                    clearInterval(autoRefreshTimer);
                    autoRefreshTimer = null;
                    return;
                }
                fetchSessions(true);
            }, 30000);
        }
    }

    window.initDeveloperSessionsPage = function () {
        activeTab = 'active';
        const role = getCurrentUserRole();
        if (role !== 'developer' && role !== 'moderator') {
            if (typeof Swal !== 'undefined') {
                Swal.fire({
                    icon: 'error',
                    title: 'Akses Ditolak',
                    text: 'Halaman ini hanya dapat diakses oleh Developer.',
                    background: '#111827',
                    color: '#f8fafc'
                }).then(() => {
                    window.location.href = '/dashboard';
                });
            } else {
                window.location.href = '/dashboard';
            }
            return;
        }

        document.getElementById('dsRefreshBtn')?.addEventListener('click', () => fetchSessions(false));
        document.getElementById('dsRevokeAllBtn')?.addEventListener('click', handleRevokeAll);
        document.getElementById('dsClearHistoryBtn')?.addEventListener('click', async () => {
            const ok = await confirmAction(
                'Bersihkan seluruh riwayat sesi nonaktif?',
                'Semua catatan sesi yang sudah logout / tutup tab akan dihapus dari database.',
                'Ya, Bersihkan'
            );
            if (!ok) return;
            try {
                const res = await fetch('/api/developer/sessions/clear-history', {
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${getAuthToken()}` }
                });
                const data = await res.json();
                if (!res.ok || !data.success) throw new Error(data.error || 'Gagal membersihkan riwayat');
                showToast('success', data.message || 'Riwayat sesi dibersihkan');
                fetchSessions(false);
            } catch (err) {
                showToast('error', err.message);
            }
        });

        document.querySelectorAll('.ds-tab-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const nextTab = btn.getAttribute('data-tab') === 'history' ? 'history' : 'active';
                if (nextTab === activeTab) return;
                activeTab = nextTab;
                document.querySelectorAll('.ds-tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
                const revokeAllBtn = document.getElementById('dsRevokeAllBtn');
                const clearHistBtn = document.getElementById('dsClearHistoryBtn');
                if (revokeAllBtn) revokeAllBtn.style.display = activeTab === 'active' ? 'inline-flex' : 'none';
                if (clearHistBtn) clearHistBtn.style.display = activeTab === 'history' ? 'inline-flex' : 'none';
                renderTable();
                fetchSessions(true);
            });
        });

        document.getElementById('dsSearchInput')?.addEventListener('input', renderTable);
        document.getElementById('dsRoleFilter')?.addEventListener('change', renderTable);
        document.getElementById('dsDeviceFilter')?.addEventListener('change', renderTable);
        document.getElementById('dsAutoRefresh')?.addEventListener('change', setupAutoRefresh);

        fetchSessions(false);
        setupAutoRefresh();
    };
})();
