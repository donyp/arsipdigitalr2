// ============================================================
// Dashboard Logic — v2.0 (JWT + Backend API)
// Replaces direct Supabase/Drive calls
// ============================================================

// Global HTML escape helper (XSS mitigation) - idempotent
window.escapeHtml = window.escapeHtml || function (str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
};

let archives = [];
let filteredArchives = []; // Kept for legacy compatibility
let selectedIds = [];
let currentPage = 1;
let totalPages = 1;
let viewMode = 'active'; // 'active' or 'deleted'
let isAnomalyFilterActive = false;
let hasMoreData = true;
let isFetching = false;
let syncStatuses = {};

// Zona cache for labels
window._zonaCache = [];
window._notifDetailsMap = {}; // Global map for notification details

function normalizeNoticeDetails(details) {
    const entries = Array.isArray(details) ? details : String(details || '').split('\n');
    const items = [];
    let current = null;

    entries.forEach(entry => {
        if (entry && typeof entry === 'object') {
            const summary = String(entry.summary || entry.title || entry.label || '').trim();
            const description = String(entry.description || entry.detail || '').trim();
            if (summary || description) {
                items.push({ summary: summary || description, description: summary ? description : '' });
            }
            current = null;
            return;
        }

        const line = String(entry || '').trim();
        if (!line) return;
        const numbered = line.match(/^\s*\d+\.\s*(.*)$/);
        if (numbered) {
            current = { summary: numbered[1].trim(), description: '' };
            items.push(current);
        } else if (current) {
            current.description = current.description ? `${current.description} ${line}` : line;
        } else {
            items.push({ summary: line, description: '' });
        }
    });

    return items;
}

// ---- Show Notification Detail Modal ----
function showNotifDetail(event, header, details, id = null) {
    if (event) event.stopPropagation(); // Prevent marking notification as read

    // Use map lookup if id is provided (prevents escaping issues)
    if (id && window._notifDetailsMap[id]) {
        header = window._notifDetailsMap[id].header;
        details = window._notifDetailsMap[id].details;
    }

    if (!header) return; // Guard

    const detailItems = normalizeNoticeDetails(details);
    Swal.fire({
        title: '<div class="flex items-center gap-2 px-1"><span class="text-xs font-black text-gray-900 uppercase">Detail Perbaikan</span></div>',
        html: `
            <div class="text-left py-2">
                <div class="flex items-center gap-3 mb-4 p-4 bg-emerald-50 rounded-2xl border border-emerald-100">
                    <div class="w-10 h-10 rounded-xl bg-white flex items-center justify-center shadow-sm">
                        <svg class="w-6 h-6 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                    </div>
                    <div>
                        <p class="text-[10px] font-black text-emerald-800 uppercase tracking-widest leading-none">Status</p>
                        <p class="text-xs font-bold text-emerald-700 mt-1">Sistem Kembali Online</p>
                    </div>
                </div>
                
                <div class="space-y-4">
                    <div>
                        <label class="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-1 ml-1">Update Utama</label>
                        <div class="bg-gray-50 border border-gray-100 rounded-xl px-4 py-3 text-xs font-bold text-gray-800">
                            ${escapeNoticeHtml(header)}
                        </div>
                    </div>
                    
                    ${details ? `
                    <div>
                        <label class="text-[10px] font-black text-gray-400 uppercase tracking-widest block mb-1 ml-1">Rincian Perbaikan</label>
                        <div class="bg-gray-50 border border-gray-100 rounded-xl px-4 py-3 text-xs text-gray-600 leading-relaxed max-h-48 overflow-y-auto font-medium">
                            <ol class="space-y-2">${detailItems.map((item, index) => `
                                <li class="flex items-start gap-2">
                                    <span class="font-black text-emerald-600">${index + 1}.</span>
                                    <span><strong>${escapeNoticeHtml(item.summary)}</strong>${item.description ? `<br><span class="text-gray-500">${escapeNoticeHtml(item.description)}</span>` : ''}</span>
                                </li>`).join('')}</ol>
                        </div>
                    </div>
                    ` : ''}
                </div>
            </div>
        `,
        confirmButtonText: 'Tutup',
        confirmButtonColor: '#10b981',
        customClass: {
            container: 'z-[9999]',
            popup: 'rounded-[1.5rem] border-0 shadow-2xl',
            confirmButton: 'rounded-xl text-[10px] font-black uppercase px-8 py-3'
        }
    });
}

// ---- Toggle Inline Notification Detail Box ----
function toggleInlineDetail(event, id) {
    if (event) event.stopPropagation();
    const box = document.getElementById(`detail-box-${id}`);
    if (box) {
        box.classList.toggle('hidden');
    }
}

// ---- Initial Dashboard Loading State ----
// Keep one loader over the dashboard while the archive list, cards, and chart
// are all being prepared. The archive list has its own loader for refreshes,
// so this one uses a separate ID and is only removed after initial rendering.
// ---- Initialize Dashboard ----
document.addEventListener('DOMContentLoaded', async () => {
    
    const user = await initAuth();
    if (!user) {
        // Auth failed — page already unclocked by initAuth()
        return;
    }

    // Initialize session keep-alive
    if (typeof initializeSessionKeepalive === 'function') {
        // Check if token is available in localStorage
        const token = localStorage.getItem('jwt_token') || localStorage.getItem('token');
        if (token) {
            initializeSessionKeepalive();
            console.log('[Dashboard] Session keep-alive initialized');
        } else {
            console.warn('[Dashboard] Token not yet available, will retry session keep-alive in 500ms');
            setTimeout(() => {
                const retryToken = localStorage.getItem('jwt_token') || localStorage.getItem('token');
                if (retryToken && typeof initializeSessionKeepalive === 'function') {
                    initializeSessionKeepalive();
                    console.log('[Dashboard] Session keep-alive initialized (retry)');
                }
            }, 500);
        }
    }



    // Endpoint tidak ada di backend - disabled
    /*
    fetch(`${CONFIG.API_URL}/api/invoice/sync-all-file-counts`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${API.getToken()}` }
    }).then(r => r.json())
      .catch(e => {});
    */

    try {
    
    // ===== PERFORMANCE TIMING FOR DASHBOARD INIT =====
    const initStart = performance.now();
    const timers = {};
    
    function logTiming(name, startTime) {
        const duration = performance.now() - startTime;
        timers[name] = duration;
        console.log(`[PERF] ${name}: ${duration.toFixed(2)}ms`);
    }
    
    setCurrentDate();
    
    let t1 = performance.now();
    await loadZonas();
    logTiming('loadZonas', t1);
    
    // NEW DASHBOARD: Skip populateFilters and loadArchives - only load stats
    
    // populateFilters(); // DISABLED
    // await loadArchives(); // DISABLED
    
    let t2 = performance.now();
    await loadNotifications();
    logTiming('loadNotifications', t2);
    // await loadBroadcast(); // Removed: now handled globally by sidebar.js

    let t3 = performance.now();
    await loadStorageStats();
    logTiming('loadStorageStats', t3);

    // Admin controls only for super admin
    if (hasPermission('view_dashboard_stats')) {
        document.getElementById('admin-controls')?.classList.remove('hidden');
    }
    // Admin controls: Show stats grid for all users
    if (user.role) {
        document.getElementById('stats-grid')?.classList.remove('hidden');
    }
    
    // Maintenance/Broadcast buttons only for admins
    if (hasPermission('manage_system') || user.role === 'moderator' || user.role === 'super_admin') {
        document.getElementById('maintenance-btn')?.classList.replace('hidden', 'md:flex');
        document.getElementById('btn-manage-broadcast')?.classList.remove('hidden');
        // REMOVED: await loadMaintenanceStatus();
        // Load maintenance status only when user clicks the button (lazy-loading)
    } else {
        // Explicitly remove restricted elements for other roles
        document.getElementById('maintenance-btn')?.remove();
        document.getElementById('btn-manage-broadcast')?.remove();
    }

    // Check for Post-Maintenance Update Notice (Run for ALL users)
    // DISABLED: Update system announcement popup
    // await initUpdateHistoryNotification();

    // NEW DASHBOARD: Hide search since we removed archive list
    document.getElementById('header-search-container')?.classList.add('hidden');
    document.getElementById('dashboard-search-container')?.classList.add('hidden');

    // NEW DASHBOARD: Skip old event listeners and intersection observer for archive list
    // setupEventListeners();
    // setupIntersectionObserver();

    // NEW DASHBOARD: Skip auto-reload on window focus (no archive list to reload)
    // Reload archives when window regains focus (e.g., coming back from file detail page)
    // let lastFocusTime = Date.now();
    // window.addEventListener('focus', () => {
    //     const now = Date.now();
    //     if (now - lastFocusTime > 2000) {
    //         
    //         loadArchives();
    //     }
    //     lastFocusTime = now;
    // });

    // Global close for dropdowns
    document.addEventListener('click', (e) => {
        const notifDropdown = document.getElementById('notif-dropdown-parent');
        const notifMenu = document.getElementById('notif-menu');
        if (notifDropdown && !notifDropdown.contains(e.target)) {
            notifMenu?.classList.add('invisible', 'opacity-0', 'translate-y-2');
        }
    });

    const totalTime = performance.now() - initStart;
    console.log(`[PERF] ===== DASHBOARD INIT COMPLETE =====`);
    console.log(`[PERF] Total initialization time: ${totalTime.toFixed(2)}ms`);
    console.log(`[PERF] Timing breakdown:`, timers);

    } catch (err) {
        if (window.Toast) {
            Toast.error('Error loading dashboard. Please refresh.');
        }
    }
});



function escapeNoticeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    }[char]));
}

async function checkUpdateNotice() {
    try {
        
        const status = await API.get('/api/system/maintenance');

        if (!status || !status.lastResult) {
            
            return;
        }

        const lastReadId = localStorage.getItem('last_read_update_id');
                if (lastReadId === status.lastResult.id) {
            
            return;
        }

        // Show Modal
        
        showUpdateModal(status.lastResult);
    } catch (err) {
    }
}

function showUpdateModal(data) {
    const modalId = 'update-notice-modal';
    if (document.getElementById(modalId)) return;

    const modal = document.createElement('div');
    modal.id = modalId;
    modal.className = 'fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-5 bg-gray-900/40 backdrop-blur-sm animate-fade-in overflow-y-auto';

    // Convert details list to HTML (details may be a string or an array)
    const detailItems = normalizeNoticeDetails(data.details);
    const detailsHtml = detailItems.map((item, index) =>
        `<div class="flex items-start gap-3 p-3 bg-gray-50 rounded-2xl border border-gray-100/50">
            <span class="w-6 h-6 shrink-0 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center text-[10px] font-black">${index + 1}</span>
            <p class="text-sm font-medium text-gray-700 leading-relaxed">
                <strong>${escapeNoticeHtml(item.summary)}</strong>
                ${item.description ? `<br><span class="text-xs text-gray-400">${escapeNoticeHtml(item.description)}</span>` : ''}
            </p>
        </div>`
    ).join('');

    modal.innerHTML = `
        <div class="bg-white w-full max-w-md max-h-[calc(100vh-2rem)] rounded-[2rem] shadow-2xl p-5 sm:p-7 animate-scale-up border border-white/20 flex flex-col">
            <div class="text-center mb-5 shrink-0">
                <div class="w-14 h-14 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center mx-auto mb-3 shadow-inner ring-4 ring-blue-50/50">
                    <svg class="w-7 h-7" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M13 10V3L4 14h7v7l9-11h-7z" />
                    </svg>
                </div>
                <h2 class="text-xl font-black text-gray-900 leading-tight mb-1 uppercase tracking-tight">Pembaruan Selesai!</h2>
                <p class="text-[11px] font-bold text-blue-500/80 uppercase tracking-widest">${escapeNoticeHtml(data.title || 'Sistem Kembali Normal')}</p>
            </div>

            <div class="space-y-2 max-h-[min(42vh,320px)] overflow-y-auto px-1 custom-scrollbar mb-5">
                ${detailsHtml}
            </div>

            <div class="pt-1 shrink-0">
                <button onclick="readUpdateNotice('${data.id}')" class="w-full py-3 bg-gray-900 text-white font-black rounded-xl hover:bg-gray-800 transition-all shadow-lg shadow-gray-200 active:scale-95 uppercase tracking-[0.16em] text-[10px]">
                    Selesai & Lanjutkan
                </button>
            </div>
        </div>
    `;

    document.body.appendChild(modal);
}

window.readUpdateNotice = function (id) {
    localStorage.setItem('last_read_update_id', id);
    const modal = document.getElementById('update-notice-modal');
    if (modal) {
        modal.classList.add('opacity-0', 'scale-95');
        setTimeout(() => modal.remove(), 300);
    }
};


// ---- Set Current Date & Time-based Greeting ----
function setCurrentDate() {
    const now = new Date();

    // 1. Current Page Header Date (if still exists)
    const el = document.getElementById('current-date');
    if (el) {
        el.textContent = now.toLocaleDateString('id-ID', {
            weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
        });
    }

    // 2. Banner Dynamic Greeting
    const greetingEl = document.getElementById('time-greeting');
    if (greetingEl) {
        const hour = now.getHours();
        let greeting = 'Selamat Datang';
        // Pagi: 03:00-10:59, Siang: 11:00-14:59, Sore: 15:00-17:59, Malam: 18:00-02:59
        if (hour >= 3 && hour < 11) greeting = 'Pagi';
        else if (hour >= 11 && hour < 15) greeting = 'Siang';
        else if (hour >= 15 && hour < 18) greeting = 'Sore';
        else greeting = 'Malam';
        greetingEl.textContent = greeting;
    }

    // 3. Banner Date (Indonesian Format)
    const bannerDateEl = document.getElementById('banner-date');
    if (bannerDateEl) {
        bannerDateEl.textContent = now.toLocaleDateString('id-ID', {
            weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
        });
    }

    // 4. Current Time Display (for new greeting card) - Auto-refresh every second
    const currentTimeEl = document.getElementById('current-time');
    if (currentTimeEl) {
        const hours = String(now.getHours()).padStart(2, '0');
        const minutes = String(now.getMinutes()).padStart(2, '0');
        const seconds = String(now.getSeconds()).padStart(2, '0');
        currentTimeEl.textContent = `${hours}:${minutes}:${seconds}`;
        
        // Update every second for real-time clock
        if (!window.timeUpdateInterval) {
            window.timeUpdateInterval = setInterval(() => {
                const now = new Date();
                const hours = String(now.getHours()).padStart(2, '0');
                const minutes = String(now.getMinutes()).padStart(2, '0');
                const seconds = String(now.getSeconds()).padStart(2, '0');
                const currentTimeEl = document.getElementById('current-time');
                if (currentTimeEl) {
                    currentTimeEl.textContent = `${hours}:${minutes}:${seconds}`;
                }
                
                // Update greeting when hour changes
                const greetingEl = document.getElementById('time-greeting');
                if (greetingEl) {
                    const hour = now.getHours();
                    let greeting = 'Selamat Datang';
                    if (hour >= 3 && hour < 11) greeting = 'Pagi';
                    else if (hour >= 11 && hour < 15) greeting = 'Siang';
                    else if (hour >= 15 && hour < 18) greeting = 'Sore';
                    else greeting = 'Malam';
                    greetingEl.textContent = greeting;
                }
            }, 1000);
        }
    }

    // 5. Auto-fill filter-date-end to today
    const endDate = document.getElementById('filter-date-end');
    if (endDate) {
        endDate.value = now.toISOString().split('T')[0];
    }
}

// ---- Load Zonas from API ----
async function loadZonas() {
    try {
        const { zonas } = await API.get('/api/zonas');
        window._zonaCache = zonas || [];
        if (typeof currentUser !== 'undefined' && currentUser.role === 'admin_zona') {
            await populateTokoFilter();
        }
    } catch (err) {
    }
}

// ---- Populate Filter Dropdowns ----
function populateFilters() {
    // Zona dropdown (only for super admin)
    const zonaSelect = document.getElementById('filter-zona');
    const broadcastZona = document.getElementById('broadcast-zona'); // New
    if (zonaSelect || broadcastZona) {
        window._zonaCache.forEach(z => {
            const opt = document.createElement('option');
            opt.value = z.id;
            opt.textContent = z.nama;

            if (zonaSelect) zonaSelect.appendChild(opt.cloneNode(true));
            if (broadcastZona) broadcastZona.appendChild(opt.cloneNode(true));
        });
    }

    // FIX 1: Lock zona filter for admin_zona — only show their own zona
    if (zonaSelect && currentUser && currentUser.role === 'admin_zona' && currentUser.zona_id) {
        zonaSelect.value = currentUser.zona_id;
        zonaSelect.disabled = true;
        zonaSelect.classList.add('opacity-50', 'cursor-not-allowed');
    }

    // Inverted Permit: Inject restricted options ONLY for Super Admins
    const catSelect = document.getElementById('filter-category');
    const catReadonly = document.getElementById('filter-category-readonly');

    if (catSelect) {
        if (isSuperAdmin()) {
            // Unlock and Inject
            catSelect.disabled = false;
            catSelect.classList.remove('opacity-50', 'cursor-not-allowed');
            catSelect.classList.add('block');
            catReadonly?.classList.add('hidden');

            // Avoid duplicates
            if (!catSelect.querySelector('option[value=""]')) {
                const allOpt = document.createElement('option');
                allOpt.value = '';
                allOpt.textContent = 'Semua Kategori';
                catSelect.prepend(allOpt);
            }
            if (!catSelect.querySelector('option[value="PIUTANG"]')) {
                const piutangOpt = document.createElement('option');
                piutangOpt.value = 'PIUTANG';
                piutangOpt.textContent = 'Bukti Pembayaran Piutang';
                catSelect.appendChild(piutangOpt);
            }
        } else if (currentUser && currentUser.role === 'admin_zona') {
            // Admin Zona: Hide dropdown, show read-only label
            catSelect.classList.add('hidden');
            catReadonly?.classList.remove('hidden');
            catSelect.value = 'INVOICE'; // Set to INVOICE internally
        } else {
            // Other roles: keep dropdown visible
            catSelect.disabled = false;
            catSelect.classList.remove('opacity-50', 'cursor-not-allowed');
            catSelect.classList.add('block');
            catReadonly?.classList.add('hidden');
        }
    }

    populateTokoFilter();
    
    // Show scan missing files button for admin only
    const scanBtn = document.getElementById('scan-missing-btn');
    if (scanBtn) {
        if (isSuperAdmin() || currentUser?.role === 'moderator') {
            scanBtn.classList.remove('hidden');
        } else {
            scanBtn.classList.add('hidden');
        }
    }
}

// ---- Load Archives from Backend API ----
async function loadArchives(append = false) {
    if (isFetching || (append && !hasMoreData)) return;

    isFetching = true;
    if (!append) {
        currentPage = 1;
        archives = [];
        hasMoreData = true;
        showLoading('main-content');
    } else {
        document.getElementById('scroll-loader')?.classList.remove('hidden');
    }

    try {
        
        
        
        let endpoint = viewMode === 'deleted' && isSuperAdmin() ? '/api/files/trash' : '/api/files';

        const getVal = (id) => document.getElementById(id)?.value || '';
        
        const params = new URLSearchParams({
            page: currentPage,
            limit: CONFIG.PAGE_SIZE || 20,
            category: getVal('filter-category'),
            zona_id: getVal('filter-zona'),
            toko_id: getVal('filter-toko'),
            tipe_ppn: getVal('filter-tipe'),
            search: (document.getElementById('dashboard-search-input')?.value || '').toLowerCase(),
            // Date bounds
            start_date: getVal('filter-date-start'),
            end_date: getVal('filter-date-end')
        });

        if (isAnomalyFilterActive) {
            params.append('is_anomaly', 'true');
        }

        for (const [key, value] of Array.from(params.entries())) {
            if (!value) params.delete(key);
        }

        const fullUrl = `${endpoint}?${params.toString()}`;
        
        
        
        const res = await API.get(fullUrl);
        
        

        if (res.files && res.files.length > 0) {
            archives = append ? [...archives, ...res.files] : res.files;
            
        } else if (!append) {
            archives = [];
            
        }

        totalPages = res.totalPages || 1;
        hasMoreData = currentPage < totalPages;

        filteredArchives = archives;
        await loadSyncStatuses();
        renderTable();
        await loadUploaderNames();  // Load uploader names for badges
        updateStats(res);
        if (!append) await populateTokoFilter();
    } catch (err) {
        Toast.error('Gagal memuat arsip: ' + err.message);
    } finally {
        isFetching = false;
        hideLoading();
        document.getElementById('scroll-loader')?.classList.add('hidden');
    }
}

// Load uploader names for file list badges
async function loadUploaderNames() {
    // Only for moderator and super_admin
    if (!isSuperAdmin() && currentUser?.role !== 'moderator') {
        return;
    }

    // Collect unique uploaded_by ids from current archives
    const uploaderIds = [...new Set(archives
        .filter(f => f.uploaded_by)
        .map(f => f.uploaded_by))];
    
    if (!uploaderIds.length) return;

    try {
        const response = await API.get(`/api/users/names?ids=${uploaderIds.join(',')}`);
        // response is { userId: userName, ... }
        
        // Update each badge with actual username
        uploaderIds.forEach(userId => {
            const badges = document.querySelectorAll(`[data-uploader-id="${userId}"]`);
            const userName = response[userId] || 'Unknown User';
            badges.forEach(badge => {
                badge.textContent = userName;
            });
        });
    } catch (err) {
        // Fallback: show userId if fetch fails
        archives.filter(f => f.uploaded_by).forEach(file => {
            const badge = document.getElementById(`uploader-${file.id}`);
            if (badge && badge.textContent === 'Memuat...') {
                badge.textContent = `User #${file.uploaded_by}`;
            }
        });
    }
}

async function loadSyncStatuses() {
    const paths = archives.map(file => file.storage_path).filter(Boolean);
    if (!paths.length) return;
    try {
        const query = paths.map(path => encodeURIComponent(path)).join(',');
        const response = await API.get(`/api/sync/statuses?paths=${query}`);
        syncStatuses = { ...syncStatuses, ...(response.statuses || {}) };
        const summary = document.getElementById('sync-status-summary');
        // Only show sync summary for super_admin and moderator (hide for admin_zona)
        if (summary && typeof currentUser !== 'undefined' && currentUser && (isSuperAdmin() || currentUser.role === 'moderator')) {
            summary.classList.remove('hidden');
        }
        const visible = paths.map(path => syncStatuses[path]).filter(Boolean);
        const primary = visible.filter(status => status.primaryStatus === 'verified').length;
        const backup = visible.filter(status => status.backupStatus === 'verified').length;
        document.getElementById('sync-primary-summary')?.replaceChildren(document.createTextNode(`Primary: ${primary}/${paths.length} terverifikasi`));
        document.getElementById('sync-backup-summary')?.replaceChildren(document.createTextNode(`Cadangan: ${backup}/${paths.length} terverifikasi`));
    } catch (err) {
    }
}

// ---- Populate Toko Filter based on selected Zona ----
async function populateTokoFilter() {
    const tokoSelect = document.getElementById('filter-toko');
    const zonaSelect = document.getElementById('filter-zona');
    if (!tokoSelect) return;

    let zonaId = zonaSelect?.value;

    if (!zonaId && typeof currentUser !== 'undefined' && currentUser.role === 'admin_zona') {
        zonaId = currentUser.zona_id;
    }

    tokoSelect.disabled = !zonaId;

    const currentValue = tokoSelect.value;
    while (tokoSelect.options.length > 1) tokoSelect.remove(1);

    if (!zonaId) {
        tokoSelect.value = '';
        return;
    }

    try {
        const { tokos } = await API.get(`/api/toko?zona_id=${zonaId}`);
        const seenNames = new Set();
        (tokos || []).forEach(t => {
            if (seenNames.has(t.nama)) return;
            seenNames.add(t.nama);

            const opt = document.createElement('option');
            opt.value = t.id;
            opt.textContent = t.nama;
            tokoSelect.appendChild(opt);
        });

        // Try to re-select
        const opts = Array.from(tokoSelect.options).map(o => o.value);
        if (opts.includes(currentValue)) {
            tokoSelect.value = currentValue;
        } else {
            tokoSelect.value = '';
        }
    } catch (err) {
    }
}

// ---- Update Stats ----
// Flag: apakah stat-invoice sudah diset dari Alist (sumber otoritatif)
let _alistInvoiceLoaded = false;

async function updateStats(res = {}) {
    const el = (id) => document.getElementById(id);

    try {
        // stat-invoice: jika sudah diisi dari Alist (loadStorageStats), jangan timpa
        // Hanya update jika Alist belum berhasil load
        if (!_alistInvoiceLoaded) {
            const invoiceCount = res.totalInvoice ?? res.total ?? filteredArchives.filter(a => a.category === 'INVOICE').length;
            if (el('stat-invoice')) el('stat-invoice').textContent = invoiceCount;
        }

        // stat-piutang selalu dari data arsip yang terfilter
        const piutangCount = res.totalPiutang ?? filteredArchives.filter(a => a.category === 'PIUTANG').length;
        if (el('stat-piutang')) el('stat-piutang').textContent = piutangCount;
    } catch (err) {
    }
}

// ---- Apply Filters ----
function applyFilters() {
    loadArchives(false);
}

// ---- Scan Missing Files (Admin Only) ----
async function scanMissingFiles() {
    if (!isSuperAdmin() && !(currentUser?.role === 'moderator')) {
        Toast.error('Akses ditolak');
        return;
    }
    
    const btn = document.getElementById('scan-missing-btn');
    const originalText = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span class="inline-block animate-spin">⏳</span> Scanning...';
    
    try {
        
        const res = await API.post('/api/admin/scan-missing-files');
        
        if (res.status === 'success') {
            Toast.success(`✓ Scan selesai: ${res.missing} file hilang ditemukan`);
            
            
            // Reload archives to show updated missing status
            await loadArchives();
        } else {
            Toast.error('Scan gagal: ' + (res.error || 'Unknown error'));
        }
    } catch (err) {
        Toast.error('Gagal melakukan scan: ' + err.message);
    } finally {
        btn.disabled = false;
        btn.innerHTML = originalText;
    }
}

// ---- Export CSV ----
function exportCSV() {
    if (filteredArchives.length === 0) {
        Toast.warning('Tidak ada data untuk diexport.');
        return;
    }

    const headers = ['Nama File', 'Kategori', 'Zona', 'Toko', 'Tanggal Upload', 'Status'];
    const rows = filteredArchives.map(a => [
        `"${a.nama_file}"`,
        `"${a.category}"`,
        `"${a.zonas?.nama || ''}"`,
        `"${a.toko?.nama || ''}"`,
        `"${new Date(a.created_at).toLocaleString('id-ID')}"`,
        `"${a.status}"`
    ]);

    const csvContent = "data:text/csv;charset=utf-8,"
        + headers.join(',') + "\n"
        + rows.map(e => e.join(',')).join("\n");

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `Rekap_Arsip_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

// ---- Toggle Recycle Bin ----
function toggleRecycleBin() {
    const btn = document.getElementById('btn-recycle-bin');
    if (viewMode === 'active') {
        viewMode = 'deleted';
        btn.classList.remove('text-red-400');
        btn.classList.add('text-indigo-400', 'bg-indigo-500/10');
        Toast.info('Menampilkan Recycle Bin');
    } else {
        viewMode = 'active';
        btn.classList.add('text-red-400');
        btn.classList.remove('text-indigo-400', 'bg-indigo-500/10');
        Toast.info('Menampilkan Dokumen Aktif');
    }
    loadArchives();
}

// ---- Setup Infinite Scroll ----
function setupIntersectionObserver() {
    const observer = new IntersectionObserver((entries) => {
        if (entries[0].isIntersecting && hasMoreData && !isFetching) {
            currentPage++;
            loadArchives(true);
        }
    }, {
        rootMargin: '200px', // Trigger earlier for smoother experience
        threshold: 0.1
    });

    const sentinel = document.getElementById('infinite-scroll-trigger');
    if (sentinel) observer.observe(sentinel);
}

// ---- Notification System ----
let notifData = [];

window.toggleNotifMenu = function () {
    const menu = document.getElementById('notif-menu');
    if (!menu) return;

    if (menu.classList.contains('invisible')) {
        menu.classList.remove('invisible', 'opacity-0', 'translate-y-2');
        menu.classList.add('opacity-100', 'translate-y-0');
        loadNotifications(); // Refresh on open
    } else {
        menu.classList.add('invisible', 'opacity-0', 'translate-y-2');
        menu.classList.remove('opacity-100', 'translate-y-0');
    }
};

async function loadNotifications() {
    const list = document.getElementById('notif-list');
    if (!list) return;

    try {
        const res = await API.get('/api/notifications');
        notifData = res.notifications || [];
        renderNotifications();
        updateNotifBadge();
    } catch (err) {
        list.innerHTML = `<p class="text-center py-8 text-[10px] font-bold text-red-400 uppercase">Gagal memuat</p>`;
    }
}

function renderNotifications() {
    const list = document.getElementById('notif-list');
    const btnRead = document.getElementById('btn-mark-read');
    if (!list) return;

    const unreadCount = notifData.filter(n => !n.is_read).length;
    if (btnRead) btnRead.classList.toggle('hidden', unreadCount === 0);

    if (notifData.length === 0) {
        list.innerHTML = `<p class="text-center py-8 text-[10px] font-bold text-gray-400 uppercase tracking-widest">Belum ada notifikasi</p>`;
        return;
    }

    list.innerHTML = notifData.map(n => {
        const time = new Date(n.created_at).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
        const unreadClass = n.is_read ? 'bg-white' : 'bg-blue-50/60';
        const dotClass = n.is_read ? 'hidden' : '';
        let iconColor = 'text-blue-500';
        if (n.type === 'success') iconColor = 'text-emerald-500';
        if (n.type === 'warning') iconColor = 'text-amber-500';

        // --- SPECIAL UI: Maintenance Completion ---
        if (n.title.includes('Perbaikan Selesai')) {
            const lines = String(n.message || '').split('\n').map(line => line.trim()).filter(Boolean);
            const header = lines.shift() || 'Sistem kembali online';
            const detailItems = normalizeNoticeDetails(lines);
            const details = detailItems.length > 0;
            const mapId = `notif_${n.id}`;
            window._notifDetailsMap[mapId] = { header, details: detailItems };

            return `
                <div class="relative group px-4 py-3 rounded-xl ${unreadClass} hover:bg-gray-100/50 transition-all cursor-default border border-transparent hover:border-emerald-100">
                    <div class="flex items-start gap-3">
                        <div class="mt-1 w-2 h-2 rounded-full bg-emerald-500 shrink-0 ${dotClass}"></div>
                        <div class="flex-1 min-w-0">
                            <div class="flex items-center justify-between gap-1.5">
                                <span class="text-[11px] font-black text-gray-900 leading-none">✅ Perbaikan Selesai</span>
                                ${details ? `
                                    <button onclick="openMaintenanceNotification(event, '${mapId}', '${n.id}')"
                                            class="text-[8px] font-black text-emerald-500 bg-emerald-50 px-1.5 py-0.5 rounded-full hover:bg-emerald-500 hover:text-white transition-all shadow-sm ring-1 ring-emerald-100">
                                        DETAIL
                                    </button>` : ''}
                            </div>
                             <p class="text-[10px] font-bold text-emerald-600 mt-1 line-clamp-1">${escapeNoticeHtml(header)}</p>
                            <p class="text-[9px] text-gray-400 mt-1 font-bold uppercase">${time}</p>
                            
                        </div>
                    </div>
                </div>
            `;
        }

        // --- Standard UI ---
        return `
            <div class="flex items-start gap-3 px-4 py-3 rounded-xl ${unreadClass} hover:bg-gray-50 transition-all group cursor-default">
                <div class="mt-0.5 w-2 h-2 rounded-full ${iconColor} bg-current shrink-0 ${dotClass}"></div>
                <div class="flex-1 min-w-0">
                    <p class="text-[11px] font-black text-gray-900 leading-snug">${escapeNoticeHtml(n.title)}</p>
                    <p class="text-[10px] text-gray-500 mt-0.5 leading-relaxed line-clamp-2">${escapeNoticeHtml(n.message)}</p>
                    <p class="text-[9px] text-gray-400 mt-1 font-bold uppercase">${time}</p>
                </div>
            </div>
        `;
    }).join('');
}

function updateNotifBadge() {
    const badge = document.getElementById('notif-badge');
    if (!badge) return;
    const hasUnread = notifData.some(n => !n.is_read);
    badge.classList.toggle('hidden', !hasUnread);
}

async function markNotificationRead(id) {
    const notification = notifData.find(n => String(n.id) === String(id));
    if (!notification || notification.is_read) return true;

    notification.is_read = true;
    renderNotifications();
    updateNotifBadge();

    try {
        await API.put(`/api/notifications/${encodeURIComponent(id)}/read`);
        return true;
    } catch (err) {
        notification.is_read = false;
        renderNotifications();
        updateNotifBadge();
        Toast.error('Gagal menandai notifikasi.');
        return false;
    }
}

window.openMaintenanceNotification = async function (event, mapId, notificationId) {
    if (event) event.stopPropagation();
    const markedRead = await markNotificationRead(notificationId);
    if (markedRead) {
        showNotifDetail(null, null, null, mapId);
    }
};

window.markAllNotifRead = async function () {
    try {
        await API.put('/api/notifications/read-all');
        notifData.forEach(n => n.is_read = true);
        renderNotifications();
        updateNotifBadge();
    } catch (err) {
        Toast.error('Gagal menandai notifikasi.');
    }
};

// Auto-refresh notifications every 60 seconds
setInterval(() => {
    loadNotifications();
}, 60000);

// ---- Render Table ----
function renderTable() {
    
    
    let tbody = document.getElementById('archive-body');
    
    if (!tbody) {
        const mainContent = document.getElementById('main-content');
        const archiveTable = document.getElementById('archive-table');
        if (archiveTable) {
            tbody = document.createElement('div');
            tbody.id = 'archive-body';
            archiveTable.appendChild(tbody);
        } else {
            return;
        }
    }
    
    const emptyState = document.getElementById('empty-state');
    const pagination = document.getElementById('pagination');

    // In Infinite Scroll mode, we render ALL loaded items
    const pageItems = filteredArchives;

    if (filteredArchives.length === 0) {
        tbody.innerHTML = '';
        emptyState?.classList.remove('hidden');
        pagination?.classList.add('hidden');
        return;
    }

    
    
    // Client-side enrichment: for PIUTANG files with toko_id but no toko object, fetch toko data
    const piutangFilesNeedingToko = pageItems.filter(f => f.category === 'PIUTANG' && f.toko_id && !f.toko);
    if (piutangFilesNeedingToko.length > 0) {
        
        // Try to enrich from API
        API.get('/api/toko').then(response => {
            const allTokos = response.tokos || [];
            const tokoMap = {};
            allTokos.forEach(t => {
                tokoMap[t.id] = t;
            });
            
            pageItems.forEach(f => {
                if (f.category === 'PIUTANG' && f.toko_id && !f.toko && tokoMap[f.toko_id]) {
                    f.toko = tokoMap[f.toko_id];
                    
                }
            });
            
            // Re-render after enrichment
            renderTableHTML(tbody, pageItems);
        }).catch(err => {
            renderTableHTML(tbody, pageItems);
        });
        return; // Don't continue rendering until enrichment completes
    }
    
    renderTableHTML(tbody, pageItems);
    
    emptyState?.classList.add('hidden');
    pagination?.classList.add('hidden'); // We now use infinite scroll instead of frontend pagination
}

// Helper function to render the HTML
function renderTableHTML(tbody, pageItems) {

    tbody.innerHTML = pageItems.map((a, i) => {
        // Get original filename and strip nominal from database level
        let cleanName = a.nama_file.toUpperCase().replace(/^(NON\s+|PPN\s+)/i, '');
        
        // Strip out trailing or embedded dates like " 18 FEB"
        cleanName = cleanName.replace(/\s+\d{1,2}\s+(JAN|FEB|MAR|APR|MEI|MAY|JUN|JUL|AGU|AUG|SEP|OKT|OCT|NOV|DES|DEC)[A-Z]*\b/i, '').trim();
        
        // Remove trailing space and numbers (any combination of digits and dots)
        const beforeClean = cleanName;
        // First remove .PDF or file extension, then remove nominal
        cleanName = cleanName.replace(/\.(PDF|JPG|PNG|JPEG|DOC|DOCX|XLS|XLSX)$/i, '');
        // Remove underscore + timestamp pattern (e.g., _20260705_130234)
        cleanName = cleanName.replace(/_\d{8}_\d{6}$/, '').trim();
        // Remove nominal with dots or commas at end
        cleanName = cleanName.replace(/\s+[\d\.,]+$/, '');
        // Add back .PDF
        cleanName = cleanName + '.PDF';

        const isAnomali = a.status && a.status.includes('Anomali');
        
        // Determine styling
        let borderLeftClass = '';
        let iconBgClass = 'bg-gray-100 text-gray-600';
        let nameColorClass = 'text-gray-900';
        
        if (isAnomali) {
            borderLeftClass = 'border-l-4 border-red-500';
            iconBgClass = 'bg-red-100 text-red-600';
            nameColorClass = 'text-red-900 font-semibold';
        } else if (a.status === 'Unread' && !isSuperAdmin()) {
            borderLeftClass = 'border-l-4 border-blue-500';
            iconBgClass = 'bg-blue-100 text-blue-600';
            nameColorClass = 'text-blue-900 font-semibold';
        } else if (isSuperAdmin() && a.status && a.status.includes('Read')) {
            iconBgClass = 'bg-emerald-100 text-emerald-600';
        }

        const docDate = a.tanggal_dokumen ? new Date(a.tanggal_dokumen).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: '2-digit' }) : (extractDateFromFilename(a.nama_file) || new Date(a.created_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: '2-digit' }));
        const uploadDate = new Date(a.created_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: '2-digit' });

        let statusBadges = '';
        if (isAnomali) {
            statusBadges = '<span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-red-200 text-red-800 uppercase tracking-wide animate-pulse"><span class="w-2 h-2 rounded-full bg-red-600"></span>ANOMALI</span>';
        } else if (a.status === 'Unread' && !isSuperAdmin() && !(currentUser && currentUser.role === 'admin_zona')) {
            statusBadges = '<span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-blue-100 text-blue-700 uppercase tracking-wide"><span class="w-2 h-2 rounded-full bg-blue-600"></span>Belum Dibaca</span>';
        } else if (isSuperAdmin() && a.status && a.status.includes('Read')) {
            statusBadges = '<span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-100 text-emerald-700 uppercase tracking-wide"><span class="w-2 h-2 rounded-full bg-emerald-600"></span>Dibaca</span>';
        }
        
        if (a.status === 'Revision') {
            statusBadges += `<span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-amber-100 text-amber-700 uppercase tracking-wide" title="Alasan: ${a.dispute_reason || '-'}\nCatatan: ${a.dispute_note || '-'}"><span class="w-2 h-2 rounded-full bg-amber-600"></span>Revisi</span>`;
        }

        return `
        <div class="animate-fade-in group/card transition-all duration-300" style="animation-delay: ${i * 25}ms">
            <div class="bg-white border border-gray-150 rounded-lg p-3.5 mb-4 ${borderLeftClass} hover:border-blue-300 hover:shadow-md transition-all duration-200">
                <!-- Top Row: Checkbox + Filename + Status + Actions -->
                <div class="flex items-center justify-between gap-3 mb-3">
                    <!-- Left: Checkbox + Icon + Name -->
                    <div class="flex items-center gap-4 flex-1 min-w-0">
                        <!-- Checkbox -->
                        <input type="checkbox" class="custom-checkbox row-checkbox w-4 h-4 flex-shrink-0 accent-blue-600 cursor-pointer" data-id="${a.id}" 
                            ${selectedIds.includes(a.id) ? 'checked' : ''} 
                            onclick="toggleItemSelection('${a.id}', this)">
                        
                        <!-- File Icon -->
                        <div class="w-8 h-8 rounded-md flex-shrink-0 flex items-center justify-center bg-gradient-to-br ${iconBgClass} border border-gray-200/50">
                            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                ${isSuperAdmin() && a.status && a.status.includes('Read') && !isAnomali ?
                    '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"/>' :
                    (isAnomali ? '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L3.732 16.5c-.77.833.192 2.5 1.732 2.5z"/>' :
                        '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/>')}
                            </svg>
                        </div>

                        <!-- Filename -->
                        <div class="flex-1 min-w-0">
                            <div class="flex items-center gap-2 min-w-0">
                                <p class="font-bold text-sm truncate ${nameColorClass} transition-colors" title="${a.nama_file}">
                                    ${truncate(cleanName, 45)}
                                </p>
                                ${a.is_missing ? `<span class="px-2 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-bold whitespace-nowrap flex-shrink-0" title="File tidak ditemukan di Google Drive">⚠️ Missing</span>` : ''}
                            </div>
                        </div>
                    </div>

                    <!-- Right: Status + Quick Actions -->
                    <div class="flex items-center gap-2 flex-shrink-0">
                        <!-- Status Badges (Compact) -->
                        <div class="flex gap-1">
                            ${statusBadges}
                        </div>

                        <!-- Quick Action Buttons (Compact Icons) -->
                        <div class="flex gap-1.5 pl-2 border-l border-gray-150">
                            ${viewMode === 'active' ? `
                                <button onclick="openFileDetail('${a.id}')" style="padding: ${(currentUser && currentUser.role === 'admin_zona') ? '0.75rem' : '0.375rem'}" class="text-purple-600 hover:bg-purple-50 rounded-md transition-colors" title="Lihat Detail & Komentar">
                                    <svg class="transition-all" style="width: ${(currentUser && currentUser.role === 'admin_zona') ? '1.5rem' : '1rem'}; height: ${(currentUser && currentUser.role === 'admin_zona') ? '1.5rem' : '1rem'}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z"/></svg>
                                </button>
                                <a href="${CONFIG.API_URL}/api/files/${a.id}/download?token=${API.getToken()}" style="padding: ${(currentUser && currentUser.role === 'admin_zona') ? '0.75rem' : '0.375rem'}" class="text-emerald-600 hover:bg-emerald-50 rounded-md transition-colors" title="Download">
                                    <svg class="transition-all" style="width: ${(currentUser && currentUser.role === 'admin_zona') ? '1.5rem' : '1rem'}; height: ${(currentUser && currentUser.role === 'admin_zona') ? '1.5rem' : '1rem'}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
                                </a>

                                ${isSuperAdmin() || currentUser?.role === 'moderator' ? `
                                    <button onclick="deleteArchive('${a.id}', '${a.nama_file}')" class="p-1.5 text-red-600 hover:bg-red-50 rounded-md transition-colors" title="Hapus">
                                        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                                    </button>
                                ` : ''}
                            ` : `
                                ${isSuperAdmin() || currentUser?.role === 'moderator' ? `
                                    <button onclick="restoreArchive('${a.id}', '${a.nama_file}')" class="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-md transition-colors" title="Pulihkan">
                                        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>
                                    </button>
                                    <button onclick="deleteArchive('${a.id}', '${a.nama_file}', true)" class="p-1.5 text-red-600 hover:bg-red-50 rounded-md transition-colors" title="Hapus Permanen">
                                        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                                    </button>
                                ` : ''}
                            `}
                        </div>
                    </div>
                </div>

                <!-- Bottom Row: Metadata (Hidden for PIUTANG) -->
                <div class="mt-2 pt-2 border-t border-gray-150"></div>
                <div class="flex items-center gap-4 text-[12px] font-bold text-gray-700 pl-10 py-2">
                    <!-- Category/Type Badge -->
                    <div class="flex items-center gap-0.5">
                        <span class="text-gray-400 text-lg">📁</span>
                        ${(() => {
                            const badges = getCategoryBadges(a.category, a.tipe_ppn);
                            let display = '';
                            if (badges.typeLabel) {
                                display = `${badges.typeLabel} - ${badges.categoryLabel}`;
                            } else {
                                display = badges.categoryLabel;
                            }
                            return `<span class="font-bold text-gray-800">${display}</span>`;
                        })()}
                    </div>
                    
                    <!-- Nominal Badge (ONLY for INVOICE files, not PIUTANG) -->
                    ${a.category !== 'PIUTANG' && a.total_jual ? `
                    <div class="flex items-center gap-0.5">
                        <span class="text-gray-400">💰</span>
                        <span class="text-xs font-bold text-gray-900">Rp ${new Intl.NumberFormat('id-ID').format(a.total_jual)}</span>
                    </div>
                    ` : ''}
                    
                    <!-- Toko Badge (ONLY for PIUTANG) -->
                    ${a.category === 'PIUTANG' && a.toko?.nama ? `
                    <div class="flex items-center gap-0.5">
                        <span class="text-gray-400">🏪</span>
                        <span class="text-xs font-semibold text-blue-700 bg-blue-100 px-2 py-1 rounded-full">${a.toko.nama}</span>
                    </div>
                    ` : ''}
                    
                    <!-- Tanggal Badge (ONLY for PIUTANG) -->
                    ${a.category === 'PIUTANG' && a.tanggal_dokumen ? `
                    <div class="flex items-center gap-0.5">
                        <span class="text-gray-400">📅</span>
                        <span class="text-xs font-semibold text-amber-700 bg-amber-100 px-2 py-1 rounded-full">${new Date(a.tanggal_dokumen).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: '2-digit' })}</span>
                    </div>
                    ` : ''}
                    
                    <!-- Zona Badge (HIDE for PIUTANG) -->
                    ${a.category !== 'PIUTANG' && a.zonas?.nama ? `
                    <div class="flex items-center gap-0.5">
                        <span class="text-gray-400">📍</span>
                        <span>${a.zonas?.nama || '-'}</span>
                    </div>
                    ` : ''}
                    
                    <!-- Date Badge (HIDE for PIUTANG) -->
                    ${a.category !== 'PIUTANG' ? `
                    <div class="flex items-center gap-0.5">
                        <span class="text-gray-400">📅</span>
                        <span>${docDate}</span>
                    </div>
                    ` : ''}
                    
                    <!-- Uploader Badge (HIDE for PIUTANG) -->
                    ${a.category !== 'PIUTANG' && (isSuperAdmin() || currentUser?.role === 'moderator') && a.uploaded_by ? `
                    <div class="flex items-center gap-0.5">
                        <span class="text-gray-400">👤</span>
                        <span class="px-2 py-0.5 rounded-lg bg-blue-50 text-blue-700 text-[11px] font-bold border border-blue-100" id="uploader-${a.id}" data-uploader-id="${a.uploaded_by}">Memuat...</span>
                    </div>
                    ` : ''}
                    
                    <!-- Sync Status Badge (HIDE for PIUTANG) -->
                    ${a.category !== 'PIUTANG' && syncStatusBadge(a.storage_path) ? `
                        <div class="ml-auto">
                            ${syncStatusBadge(a.storage_path)}
                        </div>
                    ` : ''}
                </div>
            </div>
        </div>`;
    }).join('');

    updateBulkUI();
}

function syncStatusBadge(storagePath) {
    // Only show sync status for super_admin and moderator
    if (!(isSuperAdmin() || currentUser?.role === 'moderator')) {
        return '';
    }
    
    const status = syncStatuses[storagePath];
    if (!status) return '';
    const primaryOk = status.primaryStatus === 'verified';
    const backupOk = status.backupStatus === 'verified';
    const unknown = status.primaryStatus === 'unknown';
    const color = primaryOk && backupOk ? 'text-emerald-600 bg-emerald-50 border-emerald-100' : (status.lastError ? 'text-red-600 bg-red-100/60 border-red-200' : (unknown ? 'text-red-600 bg-red-100/60 border-red-200' : 'text-amber-600 bg-amber-50 border-amber-100'));
    const label = primaryOk && backupOk ? 'SYNC OK' : (status.lastError ? 'SYNC GAGAL' : (unknown ? 'BELUM DIVERIFIKASI' : 'SYNC TERTUNDA'));
    return `<span title="Primary: ${primaryOk ? 'terverifikasi' : 'belum'} | Cadangan: ${backupOk ? 'terverifikasi' : 'belum'}${status.lastError ? ` | ${status.lastError}` : ''}" class="inline-block mt-1 px-1.5 py-0.5 rounded-md border ${color} text-[8px] font-black uppercase tracking-wider">${label}</span>`;
}

// ---- Pagination ----
function nextPage() {
    if (currentPage < totalPages) {
        currentPage++;
        renderTable();
    }
}

function prevPage() {
    if (currentPage > 1) {
        currentPage--;
        renderTable();
    }
}

// ---- Reset Filters ----
function resetFilters() {
    const searchMobile = document.getElementById('search-input-mobile');
    if (searchMobile) searchMobile.value = '';

    // reset anomaly
    isAnomalyFilterActive = false;
    const btnAnomaly = document.getElementById('btn-filter-anomaly');
    if (btnAnomaly) {
        btnAnomaly.classList.add('border-transparent');
        btnAnomaly.classList.remove('border-red-500/50', 'bg-red-500/10');
    }

    ['filter-category', 'filter-tipe', 'filter-zona', 'filter-toko', 'filter-date-start', 'filter-date-end'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            if (id === 'filter-category' && !isSuperAdmin()) {
                // leave it as is
            } else {
                el.value = '';
            }
        }
    });
    
    // Remove active state from quick filter buttons
    document.querySelectorAll('.quick-filter-btn').forEach(btn => {
        btn.classList.remove('bg-blue-500', 'text-white', 'border-blue-500');
        btn.classList.add('bg-gray-50', 'text-gray-600', 'border-gray-200');
    });
    
    loadArchives();
}

// ---- Quick Date Filters ----
function applyQuickFilter(filterType, event) {
    const today = new Date();
    const dateStart = document.getElementById('filter-date-start');
    const dateEnd = document.getElementById('filter-date-end');
    
    let startDate, endDate;
    
    switch(filterType) {
        case 'today':
            startDate = endDate = today;
            break;
            
        case 'yesterday':
            const yesterday = new Date(today);
            yesterday.setDate(yesterday.getDate() - 1);
            startDate = endDate = yesterday;
            break;
            
        case 'thisWeek':
            // Start of week (Monday)
            const startOfWeek = new Date(today);
            const day = startOfWeek.getDay();
            const diff = startOfWeek.getDate() - day + (day === 0 ? -6 : 1); // adjust when day is sunday
            startOfWeek.setDate(diff);
            startDate = startOfWeek;
            endDate = today;
            break;
            
        case 'lastWeek':
            // Last week Monday to Sunday
            const lastWeekEnd = new Date(today);
            const lastWeekDay = lastWeekEnd.getDay();
            const lastWeekDiff = lastWeekEnd.getDate() - lastWeekDay - (lastWeekDay === 0 ? 6 : 0);
            lastWeekEnd.setDate(lastWeekDiff);
            
            const lastWeekStart = new Date(lastWeekEnd);
            lastWeekStart.setDate(lastWeekStart.getDate() - 6);
            
            startDate = lastWeekStart;
            endDate = lastWeekEnd;
            break;
            
        case 'thisMonth':
            startDate = new Date(today.getFullYear(), today.getMonth(), 1);
            endDate = today;
            break;
            
        case 'lastMonth':
            const lastMonth = today.getMonth() === 0 ? 11 : today.getMonth() - 1;
            const lastMonthYear = today.getMonth() === 0 ? today.getFullYear() - 1 : today.getFullYear();
            startDate = new Date(lastMonthYear, lastMonth, 1);
            endDate = new Date(lastMonthYear, lastMonth + 1, 0); // Last day of last month
            break;
    }
    
    // Format dates to YYYY-MM-DD
    const formatDate = (date) => {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    };
    
    if (dateStart && dateEnd) {
        dateStart.value = formatDate(startDate);
        dateEnd.value = formatDate(endDate);
    }
    
    // Highlight active button
    document.querySelectorAll('.quick-filter-btn').forEach(btn => {
        btn.classList.remove('bg-blue-500', 'text-white', 'border-blue-500');
        btn.classList.add('bg-gray-50', 'text-gray-600', 'border-gray-200');
    });
    
    if (event && event.target) {
        event.target.classList.remove('bg-gray-50', 'text-gray-600', 'border-gray-200');
        event.target.classList.add('bg-blue-500', 'text-white', 'border-blue-500');
    }
    
    // Trigger load with new date range
    loadArchives();
}

function acknowledgeFile(fileId) {
    if (currentUser?.role === 'admin_zona') {
        API.post(`/api/files/${fileId}/acknowledge`).then((res) => {
            const index = filteredArchives.findIndex(a => a.id === fileId);
            if (index !== -1 && res.status) {
                filteredArchives[index].status = res.status;
                renderTable();
            }
        }).catch(err => {});
    }
}

// ---- Dispute (Sanggah) System ----
let _disputeFileId = null;
let _disputeFileName = null;

function openDisputeModal(fileId, fileName) {
    _disputeFileId = fileId;
    _disputeFileName = fileName;
    const modal = document.getElementById('dispute-modal');
    if (!modal) return;
    document.getElementById('dispute-file-name').textContent = fileName;
    document.getElementById('dispute-reason').value = '';
    document.getElementById('dispute-note').value = '';
    modal.classList.remove('hidden');
}

function closeDisputeModal() {
    const modal = document.getElementById('dispute-modal');
    if (modal) modal.classList.add('hidden');
    _disputeFileId = null;
    _disputeFileName = null;
}

async function submitDispute() {
    if (!_disputeFileId) return;
    const reason = document.getElementById('dispute-reason').value;
    const note = document.getElementById('dispute-note').value.trim();

    if (!reason) {
        Toast.warning('Pilih alasan revisi terlebih dahulu.');
        return;
    }

    try {
        await API.post(`/api/files/${_disputeFileId}/dispute`, { reason, note });
        Toast.success('Permintaan revisi berhasil diajukan!');
        closeDisputeModal();

        // 1. Update the 'archives' (True Source)
        const archivesIdx = archives.findIndex(a => a.id == _disputeFileId);
        if (archivesIdx !== -1) {
            archives[archivesIdx].status = 'Revision';
            archives[archivesIdx].dispute_reason = reason;
            archives[archivesIdx].dispute_note = note;
        }

        // 2. Update the 'filteredArchives' (Current View)
        const filteredIdx = filteredArchives.findIndex(a => a.id == _disputeFileId);
        if (filteredIdx !== -1) {
            filteredArchives[filteredIdx].status = 'Revision';
            filteredArchives[filteredIdx].dispute_reason = reason;
            filteredArchives[filteredIdx].dispute_note = note;
        }

        // 3. Re-render UI
        renderTable();
        updateStats();
    } catch (err) {
        Toast.error('Gagal mengajukan revisi: ' + err.message);
    }
}

// ---- Bug Report System ----
let _bugFile = null;

function openBugModal() {
    const modal = document.getElementById('bug-modal');
    if (!modal) return;
    document.getElementById('bug-tipe').value = '';
    document.getElementById('bug-deskripsi').value = '';
    removeBugFile(); // Reset file

    const mediumRadio = document.querySelector('input[name="bug-level"][value="Medium"]');
    if (mediumRadio) mediumRadio.checked = true;
    modal.classList.remove('hidden');
}

function closeBugModal() {
    const modal = document.getElementById('bug-modal');
    if (modal) modal.classList.add('hidden');
}

// ---- Bug History for Admin Zona ----
function openBugHistoryModal() {
    const modal = document.getElementById('bug-history-modal');
    if (modal) {
        modal.classList.remove('hidden');
        loadBugHistory();
    }
}

function closeBugHistoryModal() {
    const modal = document.getElementById('bug-history-modal');
    if (modal) modal.classList.add('hidden');
}

async function loadBugHistory() {
    const list = document.getElementById('bug-history-list');
    if (!list) return;

    list.innerHTML = `
        <div class="p-12 text-center">
            <p class="text-[10px] font-bold text-gray-400 uppercase tracking-widest animate-pulse">Memuat riwayat...</p>
        </div>
    `;

    try {
        const res = await API.get('/api/bugs');
        const reports = res.reports || [];

        if (reports.length === 0) {
            list.innerHTML = `
                <div class="p-12 text-center">
                    <p class="text-[10px] font-black text-gray-300 uppercase tracking-[0.2em]">Belum ada riwayat laporan</p>
                </div>
            `;
            return;
        }

        list.innerHTML = reports.map(b => {
            const date = new Date(b.created_at).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
            let statusColor = 'bg-gray-100 text-gray-500';
            if (b.status === 'Diproses') statusColor = 'bg-amber-100 text-amber-600';
            if (b.status === 'Selesai') statusColor = 'bg-emerald-100 text-emerald-600';

            return `
                <div class="p-4 bg-gray-50/50 rounded-2xl border border-gray-100 hover:border-amber-200 transition-all group">
                    <div class="flex items-center justify-between mb-2">
                        <span class="text-[10px] font-black uppercase tracking-widest text-gray-400">${b.tipe}</span>
                        <span class="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-tighter ${statusColor}">${b.status}</span>
                    </div>
                    <p class="text-xs font-bold text-gray-800 line-clamp-2 mb-2 leading-relaxed">${b.deskripsi}</p>
                    <div class="flex items-center justify-between text-[9px] font-bold text-gray-400 uppercase">
                        <span>🗓️ ${date}</span>
                        <span class="flex items-center gap-1">
                            ${b.tautan_file ? '📎 Ada Lampiran' : '🚫 Tanpa Lampiran'}
                        </span>
                    </div>
                    ${b.admin_notes ? `
                        <div class="mt-3 pt-3 border-t border-dashed border-gray-200">
                            <p class="text-[9px] font-black text-amber-600 uppercase mb-1">Catatan Admin:</p>
                            <p class="text-[10px] font-medium text-gray-600 italic">"${b.admin_notes}"</p>
                        </div>
                    ` : ''}
                </div>
            `;
        }).join('');
    } catch (err) {
        list.innerHTML = `<p class="text-center py-8 text-red-500 text-[10px] font-black uppercase">${String(err && err.message ? err.message : '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}</p>`;
    }
}

function handleBugFileSelect(e) {
    const file = e.target.files[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
        Toast.warning('Ukuran file maksimal 5MB.');
        e.target.value = '';
        return;
    }

    _bugFile = file;
    const reader = new FileReader();
    reader.onload = (e) => {
        document.getElementById('bug-preview-img').src = e.target.result;
        document.getElementById('bug-preview-container').classList.remove('hidden');
        document.getElementById('bug-upload-placeholder').classList.add('hidden');
    };
    reader.readAsDataURL(file);
}

function removeBugFile(e) {
    if (e) e.preventDefault();
    _bugFile = null;
    document.getElementById('bug-file').value = '';
    document.getElementById('bug-preview-container').classList.add('hidden');
    document.getElementById('bug-upload-placeholder').classList.remove('hidden');
    document.getElementById('bug-preview-img').src = '';
}

async function submitBugReport() {
    const tipe = document.getElementById('bug-tipe').value;
    const deskripsi = document.getElementById('bug-deskripsi').value.trim();
    const level = document.querySelector('input[name="bug-level"]:checked')?.value || 'Medium';
    const btn = document.getElementById('btn-submit-bug');

    if (!tipe) {
        Toast.warning('Pilih tipe bug terlebih dahulu.');
        return;
    }
    if (!deskripsi) {
        Toast.warning('Deskripsi bug wajib diisi.');
        return;
    }

    const originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<div class="loader-mini"><div class="loader-ring"></div><div class="loader-ring"></div><div class="loader-ring"></div></div><span>Mengirim...</span>`;

    try {
        let tautan_file = null;

        // 1. Upload File if exists
        if (_bugFile) {
            const formData = new FormData();
            formData.append('file', _bugFile);
            const uploadRes = await fetch(`${CONFIG.API_URL}/api/bugs/upload`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${API.getToken()}` },
                body: formData
            });
            const uploadData = await uploadRes.json();
            if (!uploadRes.ok) throw new Error(uploadData.error || 'Gagal upload screenshot');
            tautan_file = uploadData.url;
        }

        // 2. Submit Report
        await API.post('/api/bugs', { tipe, level, deskripsi, tautan_file });

        Toast.success('Laporan bug berhasil dikirim! Terimakasih atas masukannya.');
        closeBugModal();

        // Refresh history if history modal is open or about to be
        if (!document.getElementById('bug-history-modal').classList.contains('hidden')) {
            loadBugHistory();
        }
    } catch (err) {
        Toast.error('Gagal mengirim laporan bug: ' + err.message);
    } finally {
        btn.disabled = false;
        btn.innerHTML = originalHtml;
    }
}

// ---- Preview via PDF.js ----
let previewFileId = null;

function handlePreviewLoaded() {
    document.getElementById('preview-loading')?.classList.add('hidden');

    // Mark the file only after the requested document has actually loaded in
    // the iframe. Loading about:blank while resetting the modal must not count
    // as a preview.
    const iframe = document.getElementById('preview-iframe');
    if (previewFileId && iframe?.src && !iframe.src.endsWith('about:blank')) {
        const fileId = previewFileId;
        previewFileId = null;
        acknowledgeFile(fileId);
    }
}

function openPreview(fileId, fileName) {
    try {
        const modal = document.getElementById('preview-modal');
        const iframe = document.getElementById('preview-iframe');
        const title = document.getElementById('preview-title');
        const download = document.getElementById('preview-download');

        if (!modal || !iframe) {
            Toast.error('Preview modal tidak ditemukan.');
            return;
        }

        if (title) title.textContent = fileName;

        // Reset iframe to avoid showing previous document
        previewFileId = null;
        iframe.src = 'about:blank';

        const loading = document.getElementById('preview-loading');
        if (loading) loading.classList.remove('hidden');

        const token = API.getToken();
        const viewUrl = `${CONFIG.API_URL}/api/files/${fileId}/view?token=${token}`;
        const downloadUrl = `${CONFIG.API_URL}/api/files/${fileId}/download?token=${token}`;

        if (download) download.href = downloadUrl;

        // Show modal first, then wait for layout to fully settle before loading
        modal.classList.remove('hidden');
        document.body.style.overflow = 'hidden';

        // Wait for the browser to paint the modal at full size, then load the PDF
        requestAnimationFrame(() => {
            setTimeout(() => {
                previewFileId = fileId;
                iframe.src = viewUrl;
                
                // Add timeout to show error if preview fails to load
                setTimeout(() => {
                    if (loading && !loading.classList.contains('hidden')) {
                        loading.classList.add('hidden');
                        Toast.warning('Preview tidak tersedia (file hanya tersimpan di cloud). Gunakan fitur Download untuk membuka file.');
                    }
                }, 5000);
            }, 400);
        });
    } catch (err) {
        Toast.error('Gagal membuka preview: ' + err.message);
    }
}


function closePreview() {
    const modal = document.getElementById('preview-modal');
    const iframe = document.getElementById('preview-iframe');
    previewFileId = null;
    modal.classList.add('hidden');
    iframe.src = 'about:blank'; // Clear src to stop loading
    document.body.style.overflow = '';
}

// Handler when preview iframe loads
function handlePreviewLoaded() {
    
    const loading = document.getElementById('preview-loading');
    if (loading) loading.classList.add('hidden');
}


async function sendBroadcast() {
    const input = document.getElementById('broadcast-input');
    const zonaSelect = document.getElementById('broadcast-zona');
    const content = input?.value.trim();
    const target_zona_id = zonaSelect?.value || null;

    if (!content) return;

    try {
        await API.post('/api/broadcasts', { content, target_zona_id });
        Toast.success('Pengumuman berhasil disiarkan!');
        input.value = '';

        // Live updates — reload management list and global bar
        if (typeof window.loadGlobalBroadcast === 'function') {
            await window.loadGlobalBroadcast();
        }
        await openManageBroadcasts();
    } catch (err) {
        Toast.error('Gagal mengirim pengumuman: ' + err.message);
    }
}

// ---- Broadcast Management (Super Admin) ----
async function openManageBroadcasts() {
    const modal = document.getElementById('broadcast-manage-modal');
    const list = document.getElementById('broadcast-list');
    if (!modal || !list) return;

    list.innerHTML = '<div class="py-10 flex justify-center"><div class="premium-loader"><div class="loader-rings"><div class="loader-ring"></div><div class="loader-ring"></div><div class="loader-ring"></div></div></div></div>';
    modal.classList.remove('hidden');

    try {
        const { broadcasts } = await API.get('/api/broadcasts');
        if (!broadcasts || broadcasts.length === 0) {
            list.innerHTML = '<p class="text-center text-gray-500 py-10 text-sm">Belum ada riwayat pengumuman.</p>';
            return;
        }

        list.innerHTML = broadcasts.map(b => `
            <div class="glass-card p-4 rounded-2xl border border-white/5 flex items-center justify-between group">
                <div class="flex-1 min-w-0 pr-4">
                    <div class="flex items-center gap-2 mb-1">
                        <span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 uppercase tracking-tighter">
                            ${b.zonas?.nama || 'Semua Zona'}
                        </span>
                        <span class="text-[10px] text-gray-500">${new Date(b.created_at).toLocaleString('id-ID')}</span>
                    </div>
                    <p class="text-sm text-gray-700 truncate" title="${b.content}">${b.content}</p>
                </div>
                <button onclick="deleteBroadcast('${b.id}')" class="p-2 rounded-xl text-gray-500 hover:text-red-400 hover:bg-red-500/10 transition-all opacity-0 group-hover:opacity-100">
                    <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                </button>
            </div>
        `).join('');
    } catch (err) {
        list.innerHTML = `<p class="text-center text-red-400 py-10 text-sm">${String(err && err.message ? err.message : '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}</p>`;
    }
}

function closeBroadcastManage() {
    document.getElementById('broadcast-manage-modal')?.classList.add('hidden');
}

async function deleteBroadcast(id) {
    showConfirm(
        'Hapus Pengumuman',
        'Apakah Anda yakin ingin menghapus pengumuman ini? Tindakan ini tidak dapat dibatalkan.',
        async () => {
            try {
                await API.del(`/api/broadcasts/${id}`);
                Toast.success('Pengumuman dihapus');
                openManageBroadcasts(); // Refresh list
                if (typeof window.loadGlobalBroadcast === 'function') {
                    await window.loadGlobalBroadcast();
                }
            } catch (err) {
                Toast.error('Gagal menghapus: ' + err.message);
            }
        }
    );
}

// ---- Storage Stats ----
async function loadStorageStats() {
    try {
        // OPTIMIZATION: Parallelize all 3 API calls instead of sequential
        const [stats, filesResponse, invoiceStatsResponse] = await Promise.all([
            API.get('/api/stats/storage').catch(err => {
                console.warn('[loadStorageStats] Failed to load stats/storage:', err);
                return null;
            }),
            API.get('/api/files').catch(err => {
                console.warn('[loadStorageStats] Failed to load files:', err);
                return null;
            }),
            API.get('/api/invoice/stats').catch(err => {
                console.warn('[loadStorageStats] Failed to load invoice/stats:', err);
                return null;
            })
        ]);

        // 1. Storage usage (from database/Google Drive)
        if (stats) {
            const { total_bytes, today_bytes, limit_bytes } = stats;
            const storageEl = document.getElementById('stat-storage');
            const progressEl = document.getElementById('stat-storage-progress');
            if (storageEl) {
                // Use only database bytes (Google Drive real data)
                const usedBytes = total_bytes || 0;
                const usedGB = (usedBytes / (1024 ** 3)).toFixed(2);
                const totalGB = ((limit_bytes || (1024 ** 4)) / (1024 ** 3)).toFixed(0);
                storageEl.textContent = `${usedGB} / ${totalGB} GB`;
                if (progressEl) {
                    const percent = Math.min((usedBytes / (limit_bytes || (1024 ** 4))) * 100, 100);
                    progressEl.style.width = percent + '%';
                }
            }

            // 2. Today's Usage (from database)
            const todayEl = document.getElementById('stat-storage-today');
            if (todayEl) {
                if (today_bytes >= 1024 ** 2) {
                    todayEl.textContent = (today_bytes / (1024 ** 2)).toFixed(2) + ' MB';
                } else {
                    todayEl.textContent = (today_bytes / 1024).toFixed(1) + ' KB';
                }
            }
        }

        // 3. Total Arsip Invoice Merah — dari Database (files table)
        if (filesResponse) {
            const invoiceEl = document.getElementById('stat-invoice');
            const invoiceCount = filesResponse.total || 0;
            if (invoiceEl) {
                invoiceEl.textContent = invoiceCount.toLocaleString('id-ID');
                _alistInvoiceLoaded = true;
            }
        }

        // 4. Invoice System Statistics (from invoice_file_list table)
        if (invoiceStatsResponse && invoiceStatsResponse.stats) {
            const { total_count, uploaded_count, pending_count } = invoiceStatsResponse.stats;
            
            // Update stat cards in stats-grid
            const invoiceNewEl = document.getElementById('stat-invoice-new');
            if (invoiceNewEl) {
                invoiceNewEl.textContent = (total_count || 0).toLocaleString('id-ID');
            }
            
            const uploadedEl = document.getElementById('stat-invoice-uploaded');
            if (uploadedEl) {
                uploadedEl.textContent = (uploaded_count || 0).toLocaleString('id-ID');
            }
            
            const pendingEl = document.getElementById('stat-invoice-pending');
            if (pendingEl) {
                pendingEl.textContent = (pending_count || 0).toLocaleString('id-ID');
            }

            // Update quick stats in main dashboard card
            const quickTotal = document.getElementById('quick-stat-total');
            const quickUploaded = document.getElementById('quick-stat-uploaded');
            const quickPending = document.getElementById('quick-stat-pending');
            
            if (quickTotal) quickTotal.textContent = (total_count || 0).toLocaleString('id-ID');
            if (quickUploaded) quickUploaded.textContent = (uploaded_count || 0).toLocaleString('id-ID');
            if (quickPending) quickPending.textContent = (pending_count || 0).toLocaleString('id-ID');
        }

    } catch (err) {
        console.error('[loadStorageStats] Unexpected error:', err);
    }
}



// ---- Soft Delete / Hard Delete (Super Admin) ----
async function deleteArchive(id, fileName, isHardDelete = false) {
    const msg = isHardDelete
        ? `Apakah Anda yakin ingin MENGHAPUS PERMANEN "${fileName}"? Tindakan ini tidak dapat dibatalkan.`
        : `Apakah Anda yakin ingin memindahkan "${fileName}" ke Tong Sampah?`;

    showConfirm(
        isHardDelete ? 'Hapus Permanen' : 'Pindahkan ke Sampah',
        msg,
        async () => {
            try {
                const endpoint = isHardDelete
                    ? `/api/files/${id}?hard=true`
                    : `/api/files/${id}`;

                await API.del(endpoint);
                Toast.success(isHardDelete ? 'Arsip dihapus permanen' : 'Arsip dipindahkan ke Sampah');
                await loadArchives();
            } catch (err) {
                Toast.error('Gagal menghapus: ' + err.message);
            }
        },
        'Hapus'
    );
}

// ---- Restore Archive ----
function toggleAnomalyFilter() {
    isAnomalyFilterActive = !isAnomalyFilterActive;
    const btn = document.getElementById('btn-filter-anomaly');
    if (isAnomalyFilterActive) {
        btn.classList.remove('border-transparent');
        btn.classList.add('border-red-500/50', 'bg-red-500/10');
    } else {
        btn.classList.add('border-transparent');
        btn.classList.remove('border-red-500/50', 'bg-red-500/10');
    }
    loadArchives();
}

async function restoreArchive(id, fileName) {
    showConfirm(
        'Pulihkan Arsip',
        `Kembalikan arsip "${fileName}" menjadi aktif kembali?`,
        async () => {
            try {
                await API.put(`/api/files/${id}/restore`);
                Toast.success('Arsip berhasil dipulihkan');
                await loadArchives();
            } catch (err) {
                Toast.error('Gagal memulihkan: ' + err.message);
            }
        },
        'Pulihkan'
    );
}

// ---- Event Listeners ----
function setupEventListeners() {
    // Filters
    ['filter-category', 'filter-tipe', 'filter-zona', 'filter-toko', 'filter-date-start', 'filter-date-end'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.addEventListener('change', () => {
                if (id === 'filter-zona') populateTokoFilter();
                applyFilters();
            });
        }
    });

    // Search (trigger on Enter key only)
    const searchInput = document.getElementById('search-input');
    const searchMobile = document.getElementById('search-input-mobile');
    const searchOnEnter = (e) => { if (e.key === 'Enter') { e.preventDefault(); applyFilters(); } };

    if (searchInput) searchInput.addEventListener('keydown', searchOnEnter);
    if (searchMobile) searchMobile.addEventListener('keydown', searchOnEnter);

    // Close preview on Escape
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closePreview();
    });
    
    // Invoice filters - Enter key support for regular dashboard (moderator/super_admin)
    const invoiceFilterInputs = ['filterStatus', 'filterKeterangan', 'filterYear', 'filterMonth', 'filterSearch', 'filterToko'];
    const handleInvoiceFilterEnter = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            // Only apply filters for search input (filterSearch)
            // Other filters require explicit "Terapkan" button click
            if (e.target.id === 'filterSearch') {
                applyInvoiceFilters();
            }
        }
    };
    invoiceFilterInputs.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.addEventListener('keydown', handleInvoiceFilterEnter);
            // REMOVED: Auto-load on dropdown change
            // Change event listeners on hidden inputs (custom dropdowns) have been removed
            // Filtering now only happens when user explicitly clicks "Terapkan" button
            // Exception: Search field still supports Enter key for immediate search
            // if (el.tagName === 'SELECT') {
            //     el.addEventListener('change', applyInvoiceFilters);
            // } else if (el.tagName === 'INPUT' && el.type === 'hidden') {
            //     el.addEventListener('change', applyInvoiceFilters);
            // }
        }
    });
    
    // Admin zona filters - Enter key support
    const adminZonaFilterInputs = ['filterSupplier', 'filterAdminZonaKeterangan', 'filterAdminZonaMonth'];
    const handleAdminZonaFilterEnter = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            applyAdminZonaFilters();
        }
    };
    adminZonaFilterInputs.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.addEventListener('keydown', handleAdminZonaFilterEnter);
        }
    });
}

document.addEventListener('DOMContentLoaded', setupEventListeners);

// ---- Back to Top Button ----
function initBackToTopButton() {
    // Create button
    const backToTopBtn = document.createElement('button');
    backToTopBtn.id = 'back-to-top-btn';
    backToTopBtn.innerHTML = `
        <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M9 19l3-3m0 0l3 3m-3-3v12"/>
        </svg>
    `;
    backToTopBtn.title = 'Kembali ke Grafik Invoice';
    backToTopBtn.style.cssText = `
        position: fixed;
        bottom: 24px;
        right: 24px;
        z-index: 9999;
        padding: 12px;
        background-color: rgb(37, 99, 235);
        color: white;
        border: none;
        border-radius: 50%;
        cursor: pointer;
        box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1);
        opacity: 0;
        visibility: hidden;
        transform: translateY(20px);
        transition: all 0.3s ease;
        display: none;
    `;
    
    document.body.appendChild(backToTopBtn);

    // Show/hide based on scroll
    window.addEventListener('scroll', () => {
        if (window.scrollY > 400) {
            backToTopBtn.style.display = 'flex';
            backToTopBtn.style.alignItems = 'center';
            backToTopBtn.style.justifyContent = 'center';
            setTimeout(() => {
                backToTopBtn.style.opacity = '1';
                backToTopBtn.style.visibility = 'visible';
                backToTopBtn.style.transform = 'translateY(0)';
            }, 10);
        } else {
            backToTopBtn.style.opacity = '0';
            backToTopBtn.style.visibility = 'hidden';
            backToTopBtn.style.transform = 'translateY(20px)';
            setTimeout(() => {
                backToTopBtn.style.display = 'none';
            }, 300);
        }
    });

    // Scroll to top on click with animation
    backToTopBtn.addEventListener('click', (e) => {
        e.preventDefault();
        
        const scrollDuration = 800; // ms
        const scrollTop = window.scrollY;
        const startTime = Date.now();
        
        const easeInOutQuad = (t) => t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
        
        const scroll = () => {
            const now = Date.now();
            const elapsed = now - startTime;
            const progress = Math.min(elapsed / scrollDuration, 1);
            const ease = easeInOutQuad(progress);
            
            window.scrollTo(0, scrollTop * (1 - ease));
            
            if (progress < 1) {
                requestAnimationFrame(scroll);
            }
        };
        
        requestAnimationFrame(scroll);
    });
    
    // Hover effects
    backToTopBtn.addEventListener('mouseenter', () => {
        backToTopBtn.style.backgroundColor = 'rgb(29, 78, 216)';
        backToTopBtn.style.transform = 'translateY(0) scale(1.1)';
    });
    
    backToTopBtn.addEventListener('mouseleave', () => {
        backToTopBtn.style.backgroundColor = 'rgb(37, 99, 235)';
        if (window.scrollY > 400) {
            backToTopBtn.style.transform = 'translateY(0)';
        }
    });
}

// Initialize back-to-top button
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initBackToTopButton);
} else {
    initBackToTopButton();
}

/**
 * Parses patterns like "17 FEB" or "2 MAR" from filename.
 * Used as fallback if database field is empty.
 */
function extractDateFromFilename(name) {
    if (!name) return null;
    const text = name.toUpperCase();

    // 1. DD/MM/YYYY or DD-MM-YYYY
    const dmyRegex = /(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4}|\d{2})/;
    const dmyMatch = text.match(dmyRegex);
    if (dmyMatch) {
        let y = dmyMatch[3];
        if (y.length === 2) y = '20' + y;
        const m = dmyMatch[2].padStart(2, '0');
        const d = dmyMatch[1].padStart(2, '0');
        return `${parseInt(d, 10)} ${['JAN', 'FEB', 'MAR', 'APR', 'MEI', 'JUN', 'JUL', 'AGT', 'SEP', 'OKT', 'NOV', 'DES'][parseInt(m, 10) - 1]} ${y}`;
    }

    // 2. YYYY/MM/DD or YYYY-MM-DD
    const ymdRegex = /(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/;
    const ymdMatch = text.match(ymdRegex);
    if (ymdMatch) {
        const y = ymdMatch[1];
        const m = ymdMatch[2].padStart(2, '0');
        const d = ymdMatch[3].padStart(2, '0');
        return `${parseInt(d, 10)} ${['JAN', 'FEB', 'MAR', 'APR', 'MEI', 'JUN', 'JUL', 'AGT', 'SEP', 'OKT', 'NOV', 'DES'][parseInt(m, 10) - 1]} ${y}`;
    }

    const months = {
        'JAN': '01', 'FEB': '02', 'PEB': '02', 'MAR': '03', 'APR': '04',
        'MEI': '05', 'MAY': '05', 'JUN': '06', 'JUL': '07', 'AGU': '08',
        'AUG': '08', 'SEP': '09', 'OKT': '10', 'OCT': '10', 'NOV': '11',
        'NOP': '11', 'DES': '12', 'DEC': '12'
    };

    // 3. DD MMM (e.g. 17 FEB or 2 MAR, 17FEB, 2MAR)
    // Matches 1-2 digits followed optionally by space then 3 letters
    const regex = /(\d{1,2})\s*([A-Z]{3})/i;
    const match = text.match(regex);
    if (match) {
        const day = match[1].padStart(2, '0');
        const monthAbbr = match[2];
        const month = months[monthAbbr];
        if (month) {
            const year = new Date().getFullYear();
            return `${parseInt(day, 10)} ${['JAN', 'FEB', 'MAR', 'APR', 'MEI', 'JUN', 'JUL', 'AGT', 'SEP', 'OKT', 'NOV', 'DES'][parseInt(month, 10) - 1]} ${year}`;
        }
    }
    return null;
}

/**
 * Bulk Selection Logic
 */
function toggleSelectAll(master) {
    if (master.checked) {
        selectedIds = filteredArchives.map(a => a.id);
    } else {
        selectedIds = [];
    }

    // Sync UI for the current page only
    const checkboxes = document.querySelectorAll('.row-checkbox');
    checkboxes.forEach(cb => {
        cb.checked = master.checked;
    });

    updateBulkUI();
}

function toggleItemSelection(id, cb) {
    if (cb.checked) {
        if (!selectedIds.includes(id)) selectedIds.push(id);
    } else {
        selectedIds = selectedIds.filter(sid => sid !== id);
        // Uncheck master if one unselected
        const master = document.getElementById('select-all');
        if (master) master.checked = false;
    }
    updateBulkUI();
}

function updateBulkUI() {
    const bar = document.getElementById('bulk-action-bar');
    const countEl = document.getElementById('selected-count');

    if (!bar || !countEl) return;

    if (selectedIds.length >= 3) {
        bar.classList.remove('translate-y-24', 'opacity-0', 'pointer-events-none');
        bar.classList.add('translate-y-0', 'opacity-100', 'pointer-events-auto');
        countEl.textContent = selectedIds.length;
    } else {
        bar.classList.add('translate-y-24', 'opacity-0', 'pointer-events-none');
        bar.classList.remove('translate-y-0', 'opacity-100', 'pointer-events-auto');
        const master = document.getElementById('select-all');
        if (master) master.checked = false;
    }
}

function clearSelection() {
    selectedIds = [];
    const checkboxes = document.querySelectorAll('.custom-checkbox');
    checkboxes.forEach(cb => cb.checked = false);
    updateBulkUI();
}

async function bulkDownloadSelected() {
    if (selectedIds.length === 0) return;

    const btn = document.getElementById('btn-bulk-download');
    const originalContent = btn.innerHTML;
    btn.disabled = true;

    try {
        // ZIP Bulk Download via Backend
        btn.innerHTML = `
            <div class="loader-mini">
                <div class="loader-ring"></div>
                <div class="loader-ring"></div>
                <div class="loader-ring"></div>
            </div>
            <span>Zipping...</span>
        `;

        const token = API.getToken();
        const downloadUrl = `${CONFIG.API_URL}/api/files/bulk-download?token=${token}`;

        // We use a hidden form to send a large number of IDs via POST 
        // while still allowing the browser to handle the resulting stream as a download.
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = downloadUrl;
        form.style.display = 'none';

        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = 'ids';
        input.value = selectedIds.join(',');
        form.appendChild(input);

        document.body.appendChild(form);
        form.submit();
        document.body.removeChild(form);

        // Give it some time before resetting UI
        setTimeout(() => {
            Toast.success('Proses ZIP dimulai. Tunggu hingga download selesai.');
            btn.disabled = false;
            btn.innerHTML = originalContent;
            clearSelection();
        }, 3000);
    } catch (err) {
        Toast.error('Gagal mendownload berkas masal.');
    } finally {
        btn.disabled = false;
        btn.innerHTML = originalContent;
        clearSelection();
    }
}

async function bulkDeleteSelected() {
    if (selectedIds.length === 0) return;

    showConfirm(
        viewMode === 'active' ? 'Pindahkan ke Sampah' : 'Hapus Permanen',
        viewMode === 'active'
            ? `Apakah Anda yakin ingin memindahkan ${selectedIds.length} berkas ke Tong Sampah?`
            : `HAPUS PERMANEN ${selectedIds.length} berkas? Tindakan ini tidak dapat dibatalkan.`,
        async () => {
            const btn = document.getElementById('btn-bulk-delete');
            const originalContent = btn.innerHTML;
            btn.disabled = true;

            try {
                const endpoint = viewMode === 'active'
                    ? '/api/files/bulk-delete'
                    : '/api/files/bulk-trash-delete';

                await API.post(endpoint, { ids: selectedIds });

                Toast.success(`${selectedIds.length} arsip berhasil dihapus.`);
                clearSelection();
                await loadArchives();
            } catch (err) {
                Toast.error('Gagal menghapus: ' + err.message);
            } finally {
                btn.innerHTML = originalContent;
                btn.disabled = false;
            }
        },
        'Hapus',
        'Batal',
        false // Solid Light Theme
    );
}

// ============================================================
// REQUEST TIKET (MODAL LOGIC)
// ============================================================

function openRequestModal() {
    const modal = document.getElementById('request-modal');
    if (modal) {
        modal.classList.remove('hidden');
        document.getElementById('request-input').value = '';
        document.getElementById('request-input').focus();
    }
}

function closeRequestModal() {
    const modal = document.getElementById('request-modal');
    if (modal) modal.classList.add('hidden');
}

async function submitRequest() {
    const btnSubmit = document.getElementById('btn-submit-request');
    const input = document.getElementById('request-input');
    const pesan = input.value.trim();

    if (!pesan) {
        Toast.error('Pesan tidak boleh kosong.');
        return;
    }

    const originalText = btnSubmit.innerHTML;
    btnSubmit.innerHTML = `
        <div class="loader-mini">
            <div class="loader-ring"></div>
            <div class="loader-ring"></div>
            <div class="loader-ring"></div>
        </div>
    `;
    btnSubmit.disabled = true;

    try {
        await API.post('/api/requests', { pesan });
        Toast.success('Pesan berhasil dikirim ke ANKA');
        closeRequestModal();
    } catch (err) {
        Toast.error('Gagal mengirim request: ' + err.message);
    } finally {
        btnSubmit.innerHTML = originalText;
        btnSubmit.disabled = false;
    }
}

async function loadRequestHistory() {
    const loader = document.getElementById('history-loading');
    const emptyState = document.getElementById('history-empty');
    const tbody = document.getElementById('request-history-body');

    loader.classList.remove('hidden');
    emptyState.classList.add('hidden');
    tbody.innerHTML = '';

    try {
        const res = await API.get('/api/requests?limit=50');
        const list = res.requests || [];

        if (list.length === 0) {
            emptyState.classList.remove('hidden');
        } else {
            list.forEach(item => {
                let statusClass = 'text-yellow-400 bg-yellow-500/10 border-yellow-500/20';
                if (item.status === 'Selesai') statusClass = 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20';
                else if (item.status === 'Ditolak') statusClass = 'text-red-400 bg-red-500/10 border-red-500/20';

                let notesHtml = '';
                if (item.status === 'Ditolak' && item.notes) {
                    notesHtml = `<p class="text-xs text-red-400/90 mt-1 italic leading-relaxed">Alasan Ditolak: ${item.notes}</p>`;
                }

                const tr = document.createElement('tr');
                tr.className = 'border-b border-white/5 hover:bg-white/5 transition-colors';
                tr.innerHTML = `
                    <td class="py-3 text-gray-300 align-top">${new Date(item.created_at).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                    <td class="py-3 text-white font-medium align-top">
                        ${item.pesan}
                        ${notesHtml}
                    </td>
                    <td class="py-3 text-right align-top">
                        <span class="px-2 py-1 rounded text-xs border ${statusClass} inline-block whitespace-nowrap">${item.status}</span>
                    </td>
                `;
                tbody.appendChild(tr);
            });
        }
    } catch (err) {
        Toast.error('Gagal memuat riwayat: ' + err.message);
    } finally {
        loader.classList.add('hidden');
    }
}

function openRequestHistoryModal() {
    const modal = document.getElementById('request-history-modal');
    if (modal) {
        modal.classList.remove('hidden');
        loadRequestHistory();
    }
}

function closeRequestHistoryModal() {
    const modal = document.getElementById('request-history-modal');
    if (modal) modal.classList.add('hidden');
}

// ---- Maintenance Mode ----
async function loadMaintenanceStatus() {
    try {
        const sys = await API.get('/api/system/maintenance');
        updateMaintenanceUI(sys.isMaintenance);
    } catch (err) {
    }
}

function updateMaintenanceUI(isActive) {
    const btn = document.getElementById('maintenance-btn');
    const text = document.getElementById('maintenance-text');
    const ping = document.getElementById('maintenance-ping');
    const dot = document.getElementById('maintenance-dot');

    if (!btn) return;

    // Set data attribute for reliable state tracking
    btn.dataset.maintenance = isActive ? 'active' : 'inactive';

    if (isActive) {
        btn.className = 'flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-bold bg-red-500/20 text-red-400 border border-red-500/30 hover:bg-red-500/30 transition-all duration-300 shadow-lg shadow-red-500/20 cursor-pointer';
        text.textContent = 'PERBAIKAN AKTIF';
        ping.classList.remove('hidden');
        dot.className = 'relative inline-flex rounded-full h-3 w-3 bg-red-500';
    } else {
        btn.className = 'flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-bold bg-gray-500/10 text-gray-400 border border-white/5 hover:bg-white/5 transition-all duration-300 cursor-pointer';
        text.textContent = 'Mode Perbaikan';
        ping.classList.add('hidden');
        dot.className = 'relative inline-flex rounded-full h-3 w-3 bg-gray-500';
    }
}

async function toggleMaintenance() {
    const btn = document.getElementById('maintenance-btn');
    if (!btn) return;

    // Load maintenance status first (lazy-loading when user clicks)
    await loadMaintenanceStatus();

    const currentStatus = btn.dataset.maintenance || (document.getElementById('maintenance-text').textContent === 'PERBAIKAN AKTIF' ? 'active' : 'inactive');
    const isActive = currentStatus === 'active';

    if (isActive) {
        const formHtml = `
            <div class="space-y-4 text-left">
                <p class="text-[11px] text-gray-500 leading-relaxed">Dokumentasikan perbaikan ini agar user tahu apa saja yang telah diperbarui saat mereka login nanti.</p>
                <div>
                    <label class="block text-[10px] uppercase tracking-widest text-gray-500 mb-1 font-bold">Judul Perbaikan</label>
                    <select id="maint-res-title" class="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 text-sm text-gray-900 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/10 transition-all cursor-pointer">
                        <option value="" disabled selected>Pilih Kategori...</option>
                        <option value="Update Website">Update Website</option>
                        <option value="Perbaikan Bug">Perbaikan Bug</option>
                        <option value="Optimalisasi Sistem">Optimalisasi Sistem</option>
                        <option value="Lainnya">Lainnya</option>
                    </select>
                </div>
                <div id="maint-details-container" class="space-y-3">
                    <label class="block text-[10px] uppercase tracking-widest text-gray-500 mb-1 font-bold">Detail Perbaikan</label>
                    <div id="maint-detail-list" class="space-y-3">
                        <div class="maint-detail-item rounded-2xl border border-gray-200 bg-gray-50/70 p-3">
                            <div class="flex items-center gap-2">
                                <span class="maint-detail-number w-7 h-7 shrink-0 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center text-xs font-black">1.</span>
                                <input type="text" class="maint-detail-summary flex-1 bg-white border border-gray-200 rounded-xl px-4 py-3 text-sm text-gray-900 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/10 transition-all" placeholder="Ringkasan perbaikan...">
                            </div>
                            <input type="text" class="maint-detail-description mt-2 ml-9 w-[calc(100%-2.25rem)] bg-white border border-gray-200 rounded-lg px-3 py-2 text-[11px] text-gray-700 placeholder:text-gray-400 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/10 transition-all" placeholder="Detail penjelasan (subteks, opsional)...">
                        </div>
                    </div>
                </div>
                <button type="button" id="btn-add-detail" title="Tambah detail perbaikan" aria-label="Tambah detail perbaikan" class="mx-auto w-10 h-10 rounded-full border border-dashed border-indigo-300 hover:border-indigo-500 hover:bg-indigo-50 text-indigo-500 hover:text-indigo-600 text-xl font-bold transition-all flex items-center justify-center">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" /></svg>
                </button>
            </div>
        `;

        showConfirm(
            'Selesaikan Perbaikan',
            'Sistem akan kembali online dan update tersedia di menu Update History.',
            async () => {
                await API.put('/api/system/maintenance', { is_maintenance: false });
                Toast.success('Sistem kembali Online');
                loadMaintenanceStatus();
                return true;
            },
            'Selesaikan',
            'Batal',
            false // Light mode
        );

    } else {
        showConfirm(
            'Aktifkan Perbaikan',
            'Sistem akan masuk ke mode perbaikan. Semua Admin Zona akan otomatis diperintahkan logout.',
            async () => {
                await API.put('/api/system/maintenance', { is_maintenance: true });
                Toast.success('Mode Perbaikan Aktif');
                loadMaintenanceStatus();
                return true;
            },
            'Aktifkan Sekarang',
            'Batal',
            false // Light default for Premium look
        );
    }
}

// ---- Search Synchronization ----
function syncSearch(value) {
    const dashboardSearch = document.getElementById('dashboard-search-input');

    // Update input to stay in sync (useful for programmatic calls)
    if (dashboardSearch) dashboardSearch.value = value;

    // Trigger search logic
    currentPage = 1;
    loadArchives();
}

// ============================================================
// HELPER FUNCTIONS - Labels & Metadata
// ============================================================

/**
 * Get combined display labels for file category + PPN type
 * Handles both old format (category=NON_PPN) and new format (category=INVOICE, tipe_ppn=NON)
 */
function getCategoryBadges(category, tipe_ppn) {
    
    
    // Handle INVOICE category
    if (category === 'INVOICE') {
        const typeName = tipe_ppn === 'PPN' || tipe_ppn === 'NON_PPN' ? 'PPN' : 'NON';
        const result = {
            typeLabel: typeName,
            categoryLabel: 'Invoice Merah'
        };
        
        return result;
    }
    
    // Handle legacy format where category is NON_PPN or PPN
    if (category === 'NON_PPN' || category === 'NON') {
        const result = {
            typeLabel: 'NON',
            categoryLabel: 'Invoice Merah'
        };
        
        return result;
    }
    
    if (category === 'PPN') {
        const result = {
            typeLabel: 'PPN',
            categoryLabel: 'Invoice Merah'
        };
        
        return result;
    }
    
    // For PIUTANG, no type badge
    const result = {
        typeLabel: null,
        categoryLabel: category === 'PIUTANG' || category === 'BUKTI PIUTANG' ? 'Bukti Piutang' : category
    };
    
    return result;
}

/**
 * Get combined display label for file category + PPN type
 * Examples: "Invoice Merah - PPN", "Invoice Putih - NON", "Bukti Piutang"
 */
function getCombinedCategoryLabel(category, tipe_ppn) {
    // For INVOICE category, combine with PPN type
    if (category === 'INVOICE') {
        if (tipe_ppn === 'PPN') {
            return 'Invoice Merah - PPN';
        } else if (tipe_ppn === 'NON' || tipe_ppn === 'NON_PPN') {
            return 'Invoice Putih - NON';
        } else {
            return 'Invoice Merah'; // Fallback
        }
    }
    
    // For other categories, just return category label
    const labels = {
        'PIUTANG': 'Bukti Piutang',
        'BUKTI PIUTANG': 'Bukti Piutang'
    };
    return labels[category] || category;
}

/**
 * Get display label for file category
 */
function getCategoryLabel(category) {
    const labels = {
        'INVOICE': 'Invoice Merah',
        'PIUTANG': 'Bukti Piutang',
        'BUKTI PIUTANG': 'Bukti Piutang'
    };
    return labels[category] || category;
}

/**
 * Get display label for PPN type
 */
function getTipePPNLabel(tipe_ppn) {
    const labels = {
        'PPN': 'PPN',
        'NON': 'NON',
        'NON_PPN': 'NON'
    };
    return labels[tipe_ppn] || tipe_ppn;
}

/**
 * Extract nominal (Rp value) from filename
 * Looks for patterns like "13.242.200", "1.521.000" (dot-separated numbers)
 * Returns formatted string like "Rp 13.242.200" or null if not found
 */
function extractNominalFromFilename(filename) {
    if (!filename) return null;
    
    // Pattern: digits with dots, e.g., "13.242.200" or "1.521.000"
    // Match 1-2 digits, then (dot + 3 digits) repeated 1-3 times
    const nominalMatch = filename.match(/\b(\d{1,2}(?:\.\d{3})+)\b/);
    
    if (nominalMatch) {
        const nominal = nominalMatch[1];
        return `Rp ${nominal}`;
    }
    
    return null;
}

// ============================================================
// File Detail View Function
// ============================================================
function openFileDetail(fileId) {
    window.location.href = `/file-detail?id=${fileId}`;
}


// ============================================
// INVOICE LIST FUNCTIONS - Migrated from invoice-list.js
// ============================================

const INVOICE_PAGE_SIZE = 20;
let invoiceCurrentPage = 1;
let invoiceTotalCount = 0;

// ============================================
// SUMBER TUNGGU: hitung status file, filter, & sort
// ============================================
// Modul bersama js/invoice-table-utils.js (juga dipakai unit test).
// Fallback kecil di bawah hanya dipakai bila file util belum ter-deploy
// (mis. sebagian user masih cache lama) - agar halaman tidak pernah error.
const InvoiceTable = (typeof window !== 'undefined' && window.InvoiceTableUtils) ? window.InvoiceTableUtils : null;

function countInvoiceFiles(inv) {
    if (InvoiceTable) return InvoiceTable.countFiles(inv);
    // Fallback (identik aturan dengan modul utama)
    const isPPN = String((inv && inv.keterangan) || '').trim().toUpperCase() === 'PPN';
    const invoicePath = (inv && (inv.invoice_pdf_path || inv.uploaded_file_path)) || null;
    const buktiPath = (inv && inv.bukti_bayar_path) || null;
    const fakturPath = (inv && inv.faktur_pajak_path) || null;
    const required = isPPN ? 3 : 2;
    const uploaded = (invoicePath ? 1 : 0) + (buktiPath ? 1 : 0) + (fakturPath ? 1 : 0);
    return {
        required: required,
        uploaded: uploaded,
        badgeCount: Math.min(uploaded, required),
        isComplete: uploaded >= required,
        hasInvoice: !!invoicePath,
        hasBuktiBayar: !!buktiPath,
        hasFakturPajak: !!fakturPath
    };
}

// ============================================
// MODE LOKAL: dataset lengkap di memory -> sort & paginate tanpa server
// ============================================
// Setelah user menekan "Terapkan", dataset hasil filter disimpan di
// memory. Klik sort lalu diurutkan di browser (INSTANT, tanpa request),
// seperti halaman admin zona.
// - dashboardDataset    : semua baris hasil filter (BELUM difilter status)
// - dashboardRows       : baris setelah filter status (Lunas/Belum Lunas)
// - dashboardSort       : kolom & arah sort terakhir
const LOCAL_DATASET_LIMIT = 5000;   // di atas ini -> kembali ke mode server
let dashboardDataset = null;
let dashboardRows = null;
let dashboardSort = { field: 'tanggal', direction: 'desc' };

function getSortedDashboardRows() {
    if (!dashboardRows) return [];
    if (!InvoiceTable) return dashboardRows;
    return InvoiceTable.sortInvoices(dashboardRows, dashboardSort.field, dashboardSort.direction);
}

function filterDashboardRowsByStatus(rows, status) {
    if (!status) return rows.slice();
    if (InvoiceTable) return InvoiceTable.filterByStatus(rows, status);
    // Fallback bila modul util belum tersedia
    return rows.filter(inv => {
        const info = countInvoiceFiles(inv);
        if (status === 'Lunas') return info.isComplete;
        if (status === 'Belum Lunas') return !info.isComplete;
        return true;
    });
}

/**
 * Ambil seluruh baris dari endpoint yang membatasi jumlah baris per
 * request (Supabase "max rows", mis. 500 baris).
 * Tanpa ini, dataset di browser hanya berisi 500 dari 865 baris ->
 * total invoice & pagination jadi salah setelah user klik sort.
 */
async function fetchAllRowsCompat(fetchPage, totalCount) {
    if (InvoiceTable && InvoiceTable.fetchAllRows) {
        return InvoiceTable.fetchAllRows(fetchPage, totalCount);
    }
    // Fallback (modul util belum ter-deploy): ambil bertahap 500 baris
    const rows = [];
    let offset = 0;
    for (let i = 0; i < 20 && offset < totalCount; i++) {
        const data = await fetchPage(offset, 500);
        if (!data || !data.length) break;
        for (let j = 0; j < data.length; j++) rows.push(data[j]);
        offset += data.length;
        if (data.length < 500) break;
    }
    return rows;
}

// ============================================
// Track currently active filters for pagination
// ============================================
let activeInvoiceFilters = {
    status: '',
    toko: '',
    keterangan: '',
    date_from: '',
    date_to: '',
    search: '',
    sort_by: 'tanggal',        // NEW: Track sort field
    sort_order: 'desc'          // NEW: Track sort direction
};

// ============================================
// NEW FLOW: Filter State & Background Scanning
// ============================================
let invoiceFilterState = {
    hasFiltered: false, // Whether user has applied filter
    year: '',
    month: ''
};
let invoiceBackgroundScanStarted = false; // Track if background scan started

/**
 * Load invoice filter state from localStorage
 * Returns: {year, month, hasFiltered}
 */
function loadInvoiceFilterState() {
    try {
        const saved = localStorage.getItem('invoiceFilterState');
        if (saved) {
            const state = JSON.parse(saved);
            
            invoiceFilterState = state;
            return state;
        }
    } catch (e) {
    }
    return invoiceFilterState;
}

/**
 * Save invoice filter state to localStorage
 */
function saveInvoiceFilterState() {
    try {
        localStorage.setItem('invoiceFilterState', JSON.stringify(invoiceFilterState));
        
    } catch (e) {
    }
}

// Fetch and display monitoring stats (for admins)
async function loadMonitoringStats() {
    try {
        const token = localStorage.getItem('access_token') || localStorage.getItem('jwt_token');
        const userRole = localStorage.getItem('user_role');
        
        // Only show for admins
        if (userRole !== 'super_admin' && userRole !== 'moderator') {
            return;
        }

        const response = await fetch(`${CONFIG.API_URL}/api/invoice/sync-stats`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });

        if (!response.ok) return;

        const data = await response.json();
        const stats = data.stats;

        // Find or create stats panel
        let statsPanel = document.getElementById('monitoring-stats-panel');
        if (!statsPanel) {
            const container = document.querySelector('.invoice-table-container') || document.body;
            statsPanel = document.createElement('div');
            statsPanel.id = 'monitoring-stats-panel';
            statsPanel.style.cssText = `
                background: #f8f9fa;
                border-left: 4px solid #3498db;
                padding: 12px 15px;
                margin-bottom: 15px;
                border-radius: 4px;
                font-size: 12px;
                color: #555;
                display: none;
            `;
            container.insertBefore(statsPanel, container.firstChild);
        }

        // Update stats display
        const lastRun = stats.lastRun ? new Date(stats.lastRun).toLocaleString() : 'Never';
        const errorMsg = stats.errorCount > 0 ? ` | ⚠️  ${stats.errorCount} errors` : '';
        
        statsPanel.innerHTML = `
            <strong>📊 Sync Status:</strong> 
            Last: ${lastRun} | 
            Checked: ${stats.totalChecked} | 
            Fixed: ${stats.totalCorrected}${errorMsg}
        `;
        
        // Show panel only if there's important info
        if (stats.totalCorrected > 0 || stats.errorCount > 0) {
            statsPanel.style.display = 'block';
            if (stats.errorCount > 0) {
                statsPanel.style.borderLeftColor = '#e74c3c';
                statsPanel.style.backgroundColor = '#fadbd8';
            }
        }

    } catch (err) {
        
    }
}

async function loadInvoicesInDashboard(page = 1) {
    try {
        // ============================================================
        // MODE LOKAL: dataset sudah lengkap di memory (setelah "Terapkan")
        // -> sort & paginate di browser, TANPA request ke server (INSTANT)
        // ============================================================
        if (dashboardDataset && dashboardRows) {
            const rows = getSortedDashboardRows();
            const pageRows = InvoiceTable
                ? InvoiceTable.paginate(rows, page, INVOICE_PAGE_SIZE)
                : rows.slice((page - 1) * INVOICE_PAGE_SIZE, page * INVOICE_PAGE_SIZE);

            await renderInvoiceTable(pageRows);
            invoiceCurrentPage = page;
            invoiceTotalCount = rows.length;
            updatePaginationInfo();
            return;
        }
        
        
        const token = API.getToken() || localStorage.getItem('jwt_token');
        
        
        const headers = {};
        if (token) {
            headers['Authorization'] = `Bearer ${token}`;
        }
        
        const offset = (page - 1) * INVOICE_PAGE_SIZE;
        
        // BUILD URL WITH ACTIVE FILTERS AND SORT
        const params = new URLSearchParams();
        if (activeInvoiceFilters.toko) params.append('toko', activeInvoiceFilters.toko);
        if (activeInvoiceFilters.keterangan) params.append('keterangan', activeInvoiceFilters.keterangan);
        if (activeInvoiceFilters.search) params.append('search', activeInvoiceFilters.search);
        if (activeInvoiceFilters.date_from) params.append('date_from', activeInvoiceFilters.date_from);
        if (activeInvoiceFilters.date_to) params.append('date_to', activeInvoiceFilters.date_to);
        params.append('sort_by', activeInvoiceFilters.sort_by || 'tanggal');
        params.append('sort_order', activeInvoiceFilters.sort_order || 'desc');
        params.append('limit', INVOICE_PAGE_SIZE);
        params.append('offset', offset);
        
        const url = `${CONFIG.API_URL}/api/invoice/list?${params.toString()}`;
        
        // DEBUG: Log what we're requesting
        console.log('[loadInvoicesInDashboard] Page:', page, 'Offset:', offset, 'Sort:', activeInvoiceFilters.sort_by, activeInvoiceFilters.sort_order, 'Filters:', activeInvoiceFilters);
        
        // Check if we have cached stats (prevents repeated calculations)
        const cachedStats = window.invoiceStatsCache?.getStats({
            status: activeInvoiceFilters.status,
            toko: activeInvoiceFilters.toko,
            keterangan: activeInvoiceFilters.keterangan,
            date_from: activeInvoiceFilters.date_from,
            date_to: activeInvoiceFilters.date_to,
            search: activeInvoiceFilters.search
        });
        
        const response = await fetch(url, {
            method: 'GET',
            headers: headers
        });
        
        if (!response.ok) {
            const errText = await response.text();
            throw new Error('Failed to load invoices: ' + response.statusText + ' - ' + errText);
        }
        
        const result = await response.json();
        
        await renderInvoiceTable(result.data || []);
        invoiceCurrentPage = page;
        
        // Track total count for pagination
        if (result.count !== undefined) {
            invoiceTotalCount = result.count;
            
            updatePaginationInfo();
            
            // Use aggregatedStats from backend + cache for next time
            if (result.aggregatedStats) {
                // Store stats in cache (60s TTL)
                if (window.invoiceStatsCache) {
                    window.invoiceStatsCache.setStats(result.aggregatedStats, {
                        status: activeInvoiceFilters.status,
                        toko: activeInvoiceFilters.toko,
                        keterangan: activeInvoiceFilters.keterangan,
                        date_from: activeInvoiceFilters.date_from,
                        date_to: activeInvoiceFilters.date_to,
                        search: activeInvoiceFilters.search
                    });
                }
                updateInvoiceStatsFromAggregated(result.aggregatedStats);
            } else if (cachedStats) {
                // Use cached stats if available
                updateInvoiceStatsFromAggregated(cachedStats);
            } else {
                // Fallback to old method
                updateInvoiceStatsFromData(result.data || [], result.count);
            }
        } else {
            invoiceTotalCount = (result.data || []).length;
            updatePaginationInfo();
            updateInvoiceStatsFromData(result.data || [], invoiceTotalCount);
            
            // Load and display monitoring stats (for admins only)
            await loadMonitoringStats();
        }
        
    } catch (error) {
    }
}

async function renderInvoiceTable(invoices) {
    const tbody = document.getElementById('invoiceTableBody');
    if (!tbody) {
        document.querySelectorAll('tbody').forEach((el, i) => {
        });
        return;
    }
    
    
    
    if (invoices.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" style="text-align: center; padding: 40px; color: #7f8c8d;">Belum ada data invoice</td></tr>';
        return;
    }
    
    // ============================================================
    // PERF (fix N+1): render langsung dari data list
    // ============================================================
    // SEBELUMNYA: setiap baris memicu 2-3 request /api/invoice/check-file
    // (40-60 request + scan R2 + update DB per halaman) sehingga tabel
    // lama muncul ("Memeriksa ketersediaan file...").
    // SEKARANG: status file dibaca dari kolom path yang SUDAH ikut di
    // response /api/invoice/list (select *), jadi 0 request tambahan.
    // Sumber kebenaran tetap sama: invoice_file_list (path) + files_uploaded_count.
    
    const allInvoicesWithStatus = invoices.map((inv) => {
        // ============================================================
        // Status file dihitung dari kolom path - SUMBER YANG SAMA dengan
        // tombol download. Sebelumnya badge x/y memakai files_uploaded_count
        // (kolom cache) sementara tombol memakai kolom path -> keduanya
        // bisa berbeda sehingga user melihat "3/3" tapi tombolnya cuma 2.
        // ============================================================
        // Hitungan kini memakai modul bersama (js/invoice-table-utils.js)
        // yang sama dipakai filter status & sort - satu sumber, tidak
        // bisa lagi berbeda antar tempat.
        const info = countInvoiceFiles(inv);
        const isPPN = info.required === 3;
        const requiredCount = info.required;
        const actualUploadedCount = info.badgeCount;   // min(uploaded, required)
        const pathCount = info.uploaded;
        const isComplete = info.isComplete;
        
        // Build individual file status for action menu
        let invoiceExists = info.hasInvoice, buktiExists = info.hasBuktiBayar, fakturExists = info.hasFakturPajak;
        const buttons = [];
        
        if (invoiceExists) {
            buttons.push(`<button onclick="downloadInvoiceFile(this, '${inv.faktur}', 'invoice')" style="background: #3498db; color: white; border: none; padding: 3px 6px; border-radius: 3px; cursor: pointer; font-size: 10px; white-space: nowrap; transition: all 0.2s;" title="Download Invoice">📄</button>`);
        }
        if (buktiExists) {
            buttons.push(`<button onclick="downloadInvoiceFile(this, '${inv.faktur}', 'bukti_bayar')" style="background: #27ae60; color: white; border: none; padding: 3px 6px; border-radius: 3px; cursor: pointer; font-size: 10px; white-space: nowrap; transition: all 0.2s;" title="Download Bukti Bayar">💰</button>`);
        }
        if (fakturExists) {
            buttons.push(`<button onclick="downloadInvoiceFile(this, '${inv.faktur}', 'faktur_pajak')" style="background: #9b59b6; color: white; border: none; padding: 3px 6px; border-radius: 3px; cursor: pointer; font-size: 10px; white-space: nowrap; transition: all 0.2s;" title="Download Faktur Pajak">📋</button>`);
        }
        
        // Store file status for popup usage later
        const fileStatus = {
            hasInvoice: invoiceExists,
            hasBuktiBayar: buktiExists,
            hasFakturPajak: fakturExists,
            isPPN: isPPN,
            isComplete: isComplete,
            actualCount: pathCount,
            requiredCount: requiredCount
        };
        
        return {
            ...inv,
            actualUploadedCount,
            requiredCount,
            buttons,
            isComplete: isComplete,
            fileStatus  // Store for popup
        };
    });
    
    // Use collected results instead
    const invoicesWithFileStatus = allInvoicesWithStatus;
    
    
    
    // Render rows with placeholder status
    tbody.innerHTML = invoicesWithFileStatus.map(inv => {
        const requiredCount = inv.requiredCount;
        const actualUploadedCount = inv.actualUploadedCount;
        const statusText = `${actualUploadedCount}/${requiredCount}`;
        
        // Color based on actual file count - detect dark mode
        const isDarkMode = document.documentElement.getAttribute('data-dark-mode') === 'true';
        let statusStyle;
        
        if (isDarkMode) {
            // Dark mode colors
            statusStyle = 'background: #7c5a0a; color: #fef08a;'; // Yellow
            if (actualUploadedCount === requiredCount) {
                statusStyle = 'background: #064e3b; color: #10b981;'; // Green
            } else if (actualUploadedCount === 0) {
                statusStyle = 'background: #7f1d1d; color: #fca5a5;'; // Red
            } else if (actualUploadedCount === requiredCount - 1) {
                statusStyle = 'background: #92400e; color: #fdba74;'; // Orange
            }
        } else {
            // Light mode colors
            statusStyle = 'background: #fff3cd; color: #000000;'; // Yellow
            if (actualUploadedCount === requiredCount) {
                statusStyle = 'background: #d4edda; color: #000000;'; // Green
            } else if (actualUploadedCount === 0) {
                statusStyle = 'background: #f8d7da; color: #000000;'; // Red
            } else if (actualUploadedCount === requiredCount - 1) {
                statusStyle = 'background: #ffe8cc; color: #000000;'; // Orange
            }
        }
        
        // Format date dd/mm/yy
        let formattedDate = inv.tanggal || '-';
        if (inv.tanggal && inv.tanggal.includes('-')) {
            const parts = inv.tanggal.split('-');
            if (parts.length === 3) {
                formattedDate = `${parts[2]}/${parts[1]}/${parts[0].slice(-2)}`;
            }
        }
        
        // Capitalize first letter of tipe
        const tipe = inv.jenis_transaksi ? inv.jenis_transaksi.charAt(0).toUpperCase() + inv.jenis_transaksi.slice(1).toLowerCase() : '-';
        
        // Auto-adjust font size for long text
        const konsumenText = inv.konsumen || '-';
        const tokoText = inv.toko || '-';
        const konsumenFontSize = konsumenText.length > 25 ? '11px' : '14px';
        const tokoFontSize = tokoText.length > 20 ? '11px' : '14px';
        
        // Build dropdown menu items dari buttons yang ada
        let downloadMenuItems = '';
        if (inv.buttons && inv.buttons.length > 0) {
            inv.buttons.forEach(btnHTML => {
                // Extract info from button HTML
                const faktur = inv.faktur;
                const isInvoice = btnHTML.includes("'invoice'");
                const isBuktiBayar = btnHTML.includes("'bukti_bayar'");
                const isFakturPajak = btnHTML.includes("'faktur_pajak'");
                
                if (isInvoice) {
                    downloadMenuItems += `<button onclick="downloadInvoiceFile(this, '${faktur}', 'invoice')" style="display: block; width: 100%; text-align: left; background: none; border: none; padding: 10px 15px; cursor: pointer; color: #3498db; font-size: 13px;" onmouseover="this.style.background='#f5f5f5'" onmouseout="this.style.background='none'">
                        📄 Download Invoice
                    </button>`;
                } else if (isBuktiBayar) {
                    downloadMenuItems += `<button onclick="downloadInvoiceFile(this, '${faktur}', 'bukti_bayar')" style="display: block; width: 100%; text-align: left; background: none; border: none; padding: 10px 15px; cursor: pointer; color: #27ae60; font-size: 13px;" onmouseover="this.style.background='#f5f5f5'" onmouseout="this.style.background='none'">
                        💰 Download Bukti Bayar
                    </button>`;
                } else if (isFakturPajak) {
                    downloadMenuItems += `<button onclick="downloadInvoiceFile(this, '${faktur}', 'faktur_pajak')" style="display: block; width: 100%; text-align: left; background: none; border: none; padding: 10px 15px; cursor: pointer; color: #9b59b6; font-size: 13px;" onmouseover="this.style.background='#f5f5f5'" onmouseout="this.style.background='none'">
                        📋 Download Faktur Pajak
                    </button>`;
                }
            });
        }
        
        // Add combine button if complete
        if (inv.isComplete) {
            downloadMenuItems += `<button onclick="combinePDF('${inv.faktur}')" style="display: block; width: 100%; text-align: left; background: none; border: none; padding: 10px 15px; cursor: pointer; color: #e67e22; font-size: 13px;" onmouseover="this.style.background='#f5f5f5'" onmouseout="this.style.background='none'">
                📦 Combine PDF
            </button>`;
        }
        
        return `
            <tr style="transition: background 0.2s; border-bottom: 2px solid #34495e;" data-faktur="${escapeHtml(inv.faktur)}" data-file-status='${JSON.stringify(inv.fileStatus)}'>
                <td style="padding: 15px 12px; font-size: 14px; color: #2c3e50; vertical-align: middle;">
                    <span style="display: inline-block; padding: 6px 12px; border-radius: 4px; font-size: 12px; font-weight: 600; text-transform: uppercase; ${statusStyle}">
                        ${statusText}
                    </span>
                </td>
                <td style="padding: 15px 12px; font-size: 14px; color: #2c3e50; vertical-align: middle;">${formattedDate}</td>
                <td style="padding: 15px 12px; font-size: 14px; color: #2c3e50; vertical-align: middle; letter-spacing: 0.05em;"><strong>${inv.faktur || '-'}</strong></td>
                <td style="padding: 15px 12px; font-size: 14px; color: #2c3e50; vertical-align: middle;">${inv.metode_bayar || '-'}</td>
                <td style="padding: 15px 12px; font-size: 14px; color: #2c3e50; vertical-align: middle;">${tipe}</td>
                <td style="padding: 15px 12px; font-size: ${konsumenFontSize}; color: #2c3e50; vertical-align: middle;">${escapeHtml(konsumenText)}</td>
                <td style="padding: 15px 12px; font-size: ${tokoFontSize}; color: #2c3e50; vertical-align: middle;">${escapeHtml(tokoText)}</td>
                <td style="padding: 15px 12px; font-size: 14px; color: #2c3e50; vertical-align: middle;">${formatCurrency(inv.total_jumlah_jual)}</td>
                <td style="padding: 15px 12px; font-size: 14px; color: #2c3e50; vertical-align: middle;">${inv.keterangan || '-'}</td>
                ${(currentUser?.role === 'super_admin' || currentUser?.role === 'moderator') ? `
                <td style="padding: 15px 12px; font-size: 14px; color: #2c3e50; vertical-align: middle; text-align: center; position: relative;">
                    <button onclick="toggleActionMenu(event, '${inv.faktur}', '${inv.id}')" style="background: none; border: none; cursor: pointer; color: #7f8c8d; font-size: 20px; padding: 8px 12px; min-width: 40px; height: 40px; display: flex; align-items: center; justify-content: center; border-radius: 4px; transition: all 0.2s;" onmouseover="this.style.backgroundColor='#f0f0f0'; this.style.color='#2c3e50';" onmouseout="this.style.backgroundColor='transparent'; this.style.color='#7f8c8d';" title="Aksi">
                        ⋮
                    </button>
                    <div id="menu-${inv.id}" class="action-menu" style="display: none; position: absolute; top: 100%; right: 0; background: white; border: 1px solid #ddd; border-radius: 4px; box-shadow: 0 2px 8px rgba(0,0,0,0.1); z-index: 100; min-width: 180px;">
                        ${downloadMenuItems}
                        ${downloadMenuItems ? '<div style="border-top: 1px solid #eee; margin: 5px 0;"></div>' : ''}
                        <button onclick="deleteInvoice('${inv.faktur}', '${inv.id}')" style="display: block; width: 100%; text-align: left; background: none; border: none; padding: 10px 15px; cursor: pointer; color: #e74c3c; font-size: 13px;" onmouseover="this.style.background='#f5f5f5'" onmouseout="this.style.background='none'">
                            <i class="fas fa-trash"></i> Hapus
                        </button>
                    </div>
                </td>
                ` : ''}
            </tr>
        `}).join('');
        
        
        
        // DO NOT update stats here - stats are now calculated from aggregated backend data
        // which provides accurate counts from ALL invoices, not just current page
        // updateInvoiceStatsFromData(invoicesWithFileStatus, invoiceTotalCount); // REMOVED - causes wrong counts with pagination
}

// Removed checkAndUpdateInvoiceButtons - now checking happens before render

function formatCurrency(value) {
    if (!value) return 'Rp 0';
    return 'Rp ' + parseInt(value).toLocaleString('id-ID');
}

async function downloadInvoiceFile(btn, faktur, fileType) {
    try {
        // Define colors and stages for each file type
        const fileTypeColors = {
            'invoice': { bg: '#3498db', icon: '📄', text: 'Invoice' },
            'bukti_bayar': { bg: '#27ae60', icon: '💰', text: 'Bukti Bayar' },
            'faktur_pajak': { bg: '#9b59b6', icon: '📋', text: 'Faktur Pajak' }
        };
        
        const colorConfig = fileTypeColors[fileType] || { bg: '#95a5a6', icon: '📁', text: 'File' };
        
        const stages = [
            { num: 1, text: 'Mencari file...', percent: 0 },
            { num: 2, text: 'Mengambil file dari server...', percent: 30 },
            { num: 3, text: 'Memproses file...', percent: 60 },
            { num: 4, text: 'Mendownload file...', percent: 90 },
            { num: 5, text: 'Selesai!', percent: 100 }
        ];
        
        let currentStage = 0;
        
        // Helper function to update progress display
        const updateProgress = (stageIndex) => {
            if (stageIndex >= stages.length) return;
            
            const stage = stages[stageIndex];
            const progressPercent = stage.percent;
            
            // Update SweetAlert with new progress
            Swal.update({
                html: `
                    <div style="margin: 20px 0; display: flex; flex-direction: column; align-items: center; gap: 15px;">
                        <div style="position: relative; width: 60px; height: 60px;">
                            <i class="fas fa-spinner fa-spin" style="
                                font-size: 3rem;
                                color: rgba(255,255,255,0.8);
                                animation: spin 2s linear infinite;
                            "></i>
                        </div>
                        <div style="
                            width: 200px;
                            height: 8px;
                            background: rgba(255,255,255,0.3);
                            border-radius: 4px;
                            overflow: hidden;
                        ">
                            <div style="
                                width: ${progressPercent}%;
                                height: 100%;
                                background: linear-gradient(90deg, rgba(255,255,255,0.8), rgba(255,255,255,1), rgba(255,255,255,0.8));
                                border-radius: 4px;
                                transition: width 0.3s ease;
                            "></div>
                        </div>
                        <div style="text-align: center;">
                            <p style="color: rgba(255,255,255,0.9); margin: 10px 0 5px 0; font-size: 16px; font-weight: 600;">
                                ${stage.num}️⃣ ${stage.text}
                            </p>
                            <p style="color: rgba(255,255,255,0.7); margin: 0; font-size: 14px;">
                                ${progressPercent}%
                            </p>
                        </div>
                    </div>
                    <style>
                        @keyframes spin {
                            0% { transform: rotate(0deg); }
                            100% { transform: rotate(360deg); }
                        }
                    </style>
                `
            });
        };
        
        // Show initial progress popup
        Swal.fire({
            title: `${colorConfig.icon} Mengunduh ${colorConfig.text}`,
            html: `
                <div style="margin: 20px 0; display: flex; flex-direction: column; align-items: center; gap: 15px;">
                    <div style="position: relative; width: 60px; height: 60px;">
                        <i class="fas fa-spinner fa-spin" style="
                            font-size: 3rem;
                            color: rgba(255,255,255,0.8);
                            animation: spin 2s linear infinite;
                        "></i>
                    </div>
                    <div style="
                        width: 200px;
                        height: 8px;
                        background: rgba(255,255,255,0.3);
                        border-radius: 4px;
                        overflow: hidden;
                    ">
                        <div style="
                            width: 0%;
                            height: 100%;
                            background: linear-gradient(90deg, rgba(255,255,255,0.8), rgba(255,255,255,1), rgba(255,255,255,0.8));
                            border-radius: 4px;
                            transition: width 0.3s ease;
                        "></div>
                    </div>
                    <div style="text-align: center;">
                        <p style="color: rgba(255,255,255,0.9); margin: 10px 0 5px 0; font-size: 16px; font-weight: 600;">
                            1️⃣ Mencari file...
                        </p>
                        <p style="color: rgba(255,255,255,0.7); margin: 0; font-size: 14px;">
                            0%
                        </p>
                    </div>
                </div>
                <style>
                    @keyframes spin {
                        0% { transform: rotate(0deg); }
                        100% { transform: rotate(360deg); }
                    }
                </style>
            `,
            showConfirmButton: false,
            allowOutsideClick: false,
            background: colorConfig.bg,
            color: '#ffffff',
            customClass: {
                popup: 'colored-download-popup'
            }
        });
        
        // Progress stage 1: Mencari file (0%)
        currentStage = 0;
        updateProgress(currentStage);
        // REMOVED: await new Promise(resolve => setTimeout(resolve, 300)); // Delay removed for faster response
        
        // Progress stage 2: Mengambil file dari server (30%)
        currentStage = 1;
        updateProgress(currentStage);
        
        const token = localStorage.getItem('access_token') || localStorage.getItem('jwt_token');
        
        // Skip file existence check - if user clicked button, file must exist
        // Download endpoint will return 404 if file doesn't exist
        const response = await fetch(`${CONFIG.API_URL}/api/invoice/download-file/${faktur}/${fileType}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        
        if (!response.ok) {
            Swal.close();
            // Respons bisa jadi bukan JSON (mis. reset dari proxy/CDN) -
            // jangan biarkan .json() melempar error yang membingungkan.
            let errMsg = 'Gagal mengunduh file';
            try {
                const errorData = await response.json();
                if (errorData && errorData.error) errMsg = errorData.error;
            } catch (_) { /* respons bukan JSON - pakai pesan default */ }
            throw new Error(errMsg);
        }
        
        // Progress stage 3: Memproses file (60%)
        currentStage = 2;
        updateProgress(currentStage);
        // REMOVED: await new Promise(resolve => setTimeout(resolve, 200)); // Delay removed for faster processing
        
        const blob = await response.blob();
        
        // Progress stage 4: Mendownload file (90%)
        currentStage = 3;
        updateProgress(currentStage);
        
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        
        // Get filename from Content-Disposition header
        const contentDisposition = response.headers.get('Content-Disposition');
        let filename = `${faktur}_${fileType}.pdf`;
        if (contentDisposition) {
            const matches = /filename="([^"]*)"/.exec(contentDisposition);
            if (matches) filename = matches[1];
        }
        
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
        
        // Progress stage 5: Selesai! (100%)
        currentStage = 4;
        updateProgress(currentStage);
        
        // Close loading and show success
        await new Promise(resolve => setTimeout(resolve, 100)); // Reduced from 500ms for faster feedback
        Swal.fire({
            icon: 'success',
            title: 'Berhasil!',
            text: `${colorConfig.text} berhasil diunduh`,
            timer: 1500,
            showConfirmButton: false
        });
    } catch (error) {
        Swal.fire({
            icon: 'error',
            title: 'Gagal Mengunduh',
            text: error.message,
            confirmButtonColor: '#e74c3c'
        });
    }
}

// Combine PDFs into single file with detailed progress stages
async function combinePDF(faktur) {
    try {
        const stages = [
            { num: 1, text: 'Mencari file...', percent: 0 },
            { num: 2, text: 'Mengambil file dari server...', percent: 30 },
            { num: 3, text: 'Menggabungkan PDF...', percent: 60 },
            { num: 4, text: 'Memproses hasil gabungan...', percent: 90 },
            { num: 5, text: 'Selesai!', percent: 100 }
        ];
        
        let currentStage = 0;
        
        // Helper function to update progress display
        const updateProgress = (stageIndex) => {
            if (stageIndex >= stages.length) return;
            
            const stage = stages[stageIndex];
            const progressPercent = stage.percent;
            
            // Update SweetAlert with new progress
            Swal.update({
                html: `
                    <div style="margin: 20px 0; display: flex; flex-direction: column; align-items: center; gap: 15px;">
                        <div style="position: relative; width: 60px; height: 60px;">
                            <i class="fas fa-spinner fa-spin" style="
                                font-size: 3rem;
                                color: rgba(255,255,255,0.8);
                                animation: spin 2s linear infinite;
                            "></i>
                        </div>
                        <div style="
                            width: 200px;
                            height: 8px;
                            background: rgba(255,255,255,0.3);
                            border-radius: 4px;
                            overflow: hidden;
                        ">
                            <div style="
                                width: ${progressPercent}%;
                                height: 100%;
                                background: linear-gradient(90deg, rgba(255,255,255,0.8), rgba(255,255,255,1), rgba(255,255,255,0.8));
                                border-radius: 4px;
                                transition: width 0.3s ease;
                            "></div>
                        </div>
                        <div style="text-align: center;">
                            <p style="color: rgba(255,255,255,0.9); margin: 10px 0 5px 0; font-size: 16px; font-weight: 600;">
                                ${stage.num}️⃣ ${stage.text}
                            </p>
                            <p style="color: rgba(255,255,255,0.7); margin: 0; font-size: 14px;">
                                ${progressPercent}%
                            </p>
                        </div>
                    </div>
                    <style>
                        @keyframes spin {
                            0% { transform: rotate(0deg); }
                            100% { transform: rotate(360deg); }
                        }
                    </style>
                `
            });
        };
        
        // Show initial progress popup
        Swal.fire({
            title: '📄 Menggabungkan PDF',
            html: `
                <div style="margin: 20px 0; display: flex; flex-direction: column; align-items: center; gap: 15px;">
                    <div style="position: relative; width: 60px; height: 60px;">
                        <i class="fas fa-spinner fa-spin" style="
                            font-size: 3rem;
                            color: rgba(255,255,255,0.8);
                            animation: spin 2s linear infinite;
                        "></i>
                    </div>
                    <div style="
                        width: 200px;
                        height: 8px;
                        background: rgba(255,255,255,0.3);
                        border-radius: 4px;
                        overflow: hidden;
                    ">
                        <div style="
                            width: 0%;
                            height: 100%;
                            background: linear-gradient(90deg, rgba(255,255,255,0.8), rgba(255,255,255,1), rgba(255,255,255,0.8));
                            border-radius: 4px;
                            transition: width 0.3s ease;
                        "></div>
                    </div>
                    <div style="text-align: center;">
                        <p style="color: rgba(255,255,255,0.9); margin: 10px 0 5px 0; font-size: 16px; font-weight: 600;">
                            1️⃣ Mencari file...
                        </p>
                        <p style="color: rgba(255,255,255,0.7); margin: 0; font-size: 14px;">
                            0%
                        </p>
                    </div>
                </div>
                <style>
                    @keyframes spin {
                        0% { transform: rotate(0deg); }
                        100% { transform: rotate(360deg); }
                    }
                </style>
            `,
            showConfirmButton: false,
            allowOutsideClick: false,
            background: '#3498db',
            color: '#ffffff',
            customClass: {
                popup: 'colored-download-popup'
            }
        });

        // Progress stage 1: Mencari file (0%)
        currentStage = 0;
        updateProgress(currentStage);
        // REMOVED: await new Promise(resolve => setTimeout(resolve, 300)); // Delay removed for faster response
        
        // Progress stage 2: Mengambil file dari server (30%)
        currentStage = 1;
        updateProgress(currentStage);

        const token = localStorage.getItem('access_token') || localStorage.getItem('jwt_token');
        const response = await fetch(`${CONFIG.API_URL}/api/invoice/combine-pdf/${faktur}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        
        if (!response.ok) {
            Swal.close();
            // Respons bisa jadi bukan JSON (mis. reset proxy/CDN)
            let errMsg = 'Gagal menggabungkan PDF';
            try {
                const error = await response.json();
                if (error && error.error) errMsg = error.error;
            } catch (_) { /* respons bukan JSON - pakai pesan default */ }
            throw new Error(errMsg);
        }
        
        // Progress stage 3: Menggabungkan PDF (60%)
        currentStage = 2;
        updateProgress(currentStage);
        // REMOVED: await new Promise(resolve => setTimeout(resolve, 200)); // Delay removed for faster processing
        
        const blob = await response.blob();
        
        // Progress stage 4: Memproses hasil gabungan (90%)
        currentStage = 3;
        updateProgress(currentStage);
        
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${faktur}.pdf`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);

        // Progress stage 5: Selesai! (100%)
        currentStage = 4;
        updateProgress(currentStage);

        // Show success
        await new Promise(resolve => setTimeout(resolve, 100)); // Reduced from 500ms for faster feedback
        Swal.fire({
            icon: 'success',
            title: 'Berhasil!',
            text: 'PDF berhasil digabungkan dan diunduh',
            timer: 1500,
            showConfirmButton: false
        });
    } catch (error) {
        Swal.fire({
            icon: 'error',
            title: 'Gagal Menggabungkan',
            text: error.message,
            confirmButtonColor: '#e74c3c'
        });
    }
}

// ============================================================
// PERF: cache opsi filter di browser (30 menit)
// ============================================================
const INVOICE_FILTER_OPTIONS_CACHE_TTL = 30 * 60 * 1000;

/**
 * Isi dropdown filter (Tahun / Toko / Kategori) dari data opsi ringkas
 */
function applyInvoiceFilterOptions(options) {
    if (!options) return;
    
    // Populate year select (CUSTOM DROPDOWN)
    const yearSelect = document.getElementById('filterYear');
    if (yearSelect) {
        const yearOptions = (options.years || []).map(year => ({ value: year, label: year }));
        populateCustomDropdownOptions('tahunDropdown', yearOptions);
    }
    
    // DO NOT populate month dropdown - hardcoded 12 bulan di dashboard.html
    
    // Populate toko custom dropdown
    // admin_zona memakai konsumen (nama toko dari Excel), role lain memakai field toko
    const tokoList = currentUser?.role === 'admin_zona' ? (options.konsumen || []) : (options.toko || []);
    const tokoOptions = tokoList.map(toko => ({ value: toko, label: toko }));
    populateCustomDropdownOptions('tokoDropdown', tokoOptions);
    
    // Populate kategori (keterangan) custom dropdown
    const keteranganOptions = (options.keterangans || []).map(ket => ({ value: ket, label: ket }));
    populateCustomDropdownOptions('kategoriDropdown', keteranganOptions);
}

/**
 * Ambil opsi filter dari endpoint ringan /api/invoice/filter-options.
 * Cache browser 30 menit supaya dashboard tidak menarik data tiap buka.
 * Return null bila endpoint tidak tersedia (fallback ke cara lama).
 */
async function fetchInvoiceFilterOptions(headers) {
    // Cache key per role + zona (data berbeda per zona)
    const cacheKey = 'invoice_filter_options_' + (currentUser?.role || 'anon') + '_' + (currentUser?.zona_id || 'all');
    
    // 1) Cache lokal
    try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && parsed.timestamp && parsed.data && (Date.now() - parsed.timestamp) < INVOICE_FILTER_OPTIONS_CACHE_TTL) {
                console.log('[FilterOptions] Cache HIT');
                return parsed.data;
            }
        }
    } catch (cacheErr) {
        // abaikan cache error
    }
    
    // 2) Endpoint ringan
    try {
        const res = await fetch(`${CONFIG.API_URL}/api/invoice/filter-options`, {
            method: 'GET',
            headers: headers
        });
        if (!res.ok) return null;
        
        const json = await res.json();
        if (!json || !json.success) return null;
        
        const options = {
            years: json.years || [],
            toko: json.toko || [],
            konsumen: json.konsumen || [],
            keterangans: json.keterangans || [],
            totalCount: json.totalCount
        };
        
        try {
            localStorage.setItem(cacheKey, JSON.stringify({ timestamp: Date.now(), data: options }));
        } catch (storeErr) {
            // cache penuh / tidak tersedia - abaikan
        }
        
        return options;
    } catch (optErr) {
        return null;
    }
}

// Load unique filter values from database
async function loadFilterOptions() {
    try {
        
        const token = API.getToken() || localStorage.getItem('jwt_token');
        const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
        
        // PERF: coba endpoint ringan (+cache) dulu.
        // Cara lama (tarik /api/invoice/list?limit=10000 = 8.000+ baris penuh)
        // hanya dipakai sebagai fallback bila endpoint baru tidak tersedia.
        const lightweightOptions = await fetchInvoiceFilterOptions(headers);
        if (lightweightOptions) {
            if (typeof lightweightOptions.totalCount === 'number') {
                invoiceTotalCount = lightweightOptions.totalCount;
            }
            applyInvoiceFilterOptions(lightweightOptions);
            return;
        }
        
        console.log('[FilterOptions] Fallback ke /api/invoice/list?limit=10000');
        
        
        
        
        // Get all invoices with high limit to count everything
        // Note: API automatically filters by zona_id for admin_zona users
        const url = `${CONFIG.API_URL}/api/invoice/list?limit=10000&offset=0`;
        
        
        const response = await fetch(url, {
            method: 'GET',
            headers: headers
        });
        
        
        
        if (!response.ok) {
            const errText = await response.text();
            throw new Error(`Failed to load filter options (${response.status}): ${errText}`);
        }
        
        const result = await response.json();
        
        
        const invoices = result.data || [];
        invoiceTotalCount = result.count || invoices.length || 0;
        
        
        
        
        if (invoices.length === 0) {
        }
        
        // Get unique values from filtered invoices
        // For admin_zona: show konsumen (actual store names from Excel)
        // For regular users: show toko field
        const tokos = [...new Set(invoices.map(inv => 
            currentUser?.role === 'admin_zona' ? inv.konsumen : inv.toko
        ).filter(Boolean))];
        const keterangans = [...new Set(invoices.map(inv => inv.keterangan).filter(Boolean))];
        
        // Extract unique years and months from invoices
        const yearSet = new Set();
        const monthSet = new Set();
        invoices.forEach(inv => {
            // Try both tanggal and tanggal_dokumen fields
            const dateField = inv.tanggal || inv.tanggal_dokumen;
            if (dateField) {
                const date = new Date(dateField);
                if (!isNaN(date.getTime())) {
                    yearSet.add(date.getFullYear().toString());
                    monthSet.add(date.getMonth() + 1); // getMonth() returns 0-11
                }
            }
        });
        const years = Array.from(yearSet).sort().reverse();
        const months = Array.from(monthSet).sort((a, b) => a - b);
        
        
        if (currentUser?.role === 'admin_zona') {
            
        }
        
        // Populate year select (CUSTOM DROPDOWN)
        const yearSelect = document.getElementById('filterYear');
        if (yearSelect) {
            // Create options array with value and label
            const yearOptions = years.map(year => ({ value: year, label: year }));
            populateCustomDropdownOptions('tahunDropdown', yearOptions);
            
        }
        
        // DO NOT populate month dropdown - it's hardcoded with all 12 months in HTML
        // The dropdown is already populated with Januari-Desember in dashboard.html
        // No need to call populateCustomDropdownOptions for bulanDropdown
        
        // Populate toko custom dropdown
        const tokoOptions = tokos.map(toko => ({ value: toko, label: toko }));
        populateCustomDropdownOptions('tokoDropdown', tokoOptions);
        
        
        // Populate kategori (keterangan) custom dropdown
        const keteranganOptions = keterangans.map(ket => ({ value: ket, label: ket }));
        populateCustomDropdownOptions('kategoriDropdown', keteranganOptions);
        
        
        // DO NOT update stats here - stats should remain at 0 until user applies filter
        // updateInvoiceStatsFromData(invoices, invoiceTotalCount); // REMOVED
        
    } catch (error) {
    }
}

// Update stats from loaded invoice data
function updateInvoiceStatsFromData(invoices, totalCount) {
    
    
    
    // Count statuses based on ACTUAL file existence (isComplete flag)
    // isComplete is set after checking if all required files exist on remote storage
    const lunasInvoices = invoices.filter(r => {
        // Lunas = all required files exist (isComplete = true)
        return r.isComplete === true;
    });
    
    const belumLunasInvoices = invoices.filter(r => {
        // Belum Lunas = not all files exist yet
        return r.isComplete !== true;
    });
    
    const lunasCount = lunasInvoices.length;
    const belumLunasCount = belumLunasInvoices.length;
    
    // Calculate totals in Rupiah
    let totalAmount = 0;
    let lunasAmount = 0;
    let belumLunasAmount = 0;
    
    invoices.forEach(inv => {
        const nominal = parseFloat(inv.total_jumlah_jual) || 0;
        totalAmount += nominal;
        
        if (inv.isComplete === true) {
            lunasAmount += nominal;
        } else {
            belumLunasAmount += nominal;
        }
    });
    
    // Use the provided totalCount (which is already the filtered count)
    // Don't extrapolate - use actual counts from filtered data
    const finalTotalCount = totalCount;
    const finalLunasCount = lunasCount;
    const finalBelumLunasCount = belumLunasCount;
    
    
    
    // Update stat elements by ID
    const elements = {
        total: document.getElementById('statTotal'),
        uploaded: document.getElementById('statUploaded'),
        pending: document.getElementById('statPending'),
        totalAmount: document.getElementById('statTotalAmount'),
        lunasAmount: document.getElementById('statLunasAmount'),
        pendingAmount: document.getElementById('statPendingAmount')
    };
    
    
    
    if (elements.total) elements.total.textContent = finalTotalCount;
    if (elements.uploaded) elements.uploaded.textContent = finalLunasCount;
    if (elements.pending) elements.pending.textContent = finalBelumLunasCount;
    
    // Update Rupiah stats
    if (elements.totalAmount) elements.totalAmount.textContent = formatCurrency(totalAmount);
    if (elements.lunasAmount) elements.lunasAmount.textContent = formatCurrency(lunasAmount);
    if (elements.pendingAmount) elements.pendingAmount.textContent = formatCurrency(belumLunasAmount);
    
    
    
}

// Update stats from aggregated backend data (accurate stats from ALL invoices, not just current page)
function updateInvoiceStatsFromAggregated(stats) {
    const elements = {
        total: document.getElementById('statTotal'),
        uploaded: document.getElementById('statUploaded'),
        pending: document.getElementById('statPending'),
        totalAmount: document.getElementById('statTotalAmount'),
        lunasAmount: document.getElementById('statLunasAmount'),
        pendingAmount: document.getElementById('statPendingAmount')
    };
    
    // Update count stats
    if (elements.total) elements.total.textContent = stats.totalCount || 0;
    if (elements.uploaded) elements.uploaded.textContent = stats.lunasCount || 0;
    if (elements.pending) elements.pending.textContent = stats.belumLunasCount || 0;
    
    // Update Rupiah stats
    if (elements.totalAmount) elements.totalAmount.textContent = formatCurrency(stats.totalAmount || 0);
    if (elements.lunasAmount) elements.lunasAmount.textContent = formatCurrency(stats.lunasAmount || 0);
    if (elements.pendingAmount) elements.pendingAmount.textContent = formatCurrency(stats.belumLunasAmount || 0);
}

// Reset stats to 0 (called on initial load before filtering)
function resetInvoiceStatsToZero() {
    const elements = {
        total: document.getElementById('statTotal'),
        uploaded: document.getElementById('statUploaded'),
        pending: document.getElementById('statPending'),
        totalAmount: document.getElementById('statTotalAmount'),
        lunasAmount: document.getElementById('statLunasAmount'),
        pendingAmount: document.getElementById('statPendingAmount')
    };
    
    // Set counts to 0
    if (elements.total) elements.total.textContent = '0';
    if (elements.uploaded) elements.uploaded.textContent = '0';
    if (elements.pending) elements.pending.textContent = '0';
    
    // Set Rupiah amounts to Rp 0
    if (elements.totalAmount) elements.totalAmount.textContent = formatCurrency(0);
    if (elements.lunasAmount) elements.lunasAmount.textContent = formatCurrency(0);
    if (elements.pendingAmount) elements.pendingAmount.textContent = formatCurrency(0);
}

// Initialize dashboard stats and empty state (but DON'T auto-load data)
// ============================================
// DELETE INVOICE
// ============================================
function toggleActionMenu(event, faktur, invoiceId) {
    event.stopPropagation();
    
    // Show SweetAlert2 popup instead of dropdown menu
    showInvoiceActionMenu(faktur, invoiceId);
}

// Show invoice action menu as SweetAlert2 popup
async function showInvoiceActionMenu(faktur, invoiceId) {
    try {
        // Get current user role
        const isModerator = currentUser && (currentUser.role === 'moderator' || currentUser.role === 'super_admin');
        
        // Get file status from cached data attribute first (fastest)
        const row = document.querySelector(`tr[data-faktur="${faktur}"]`);
        let fileStatus = null;
        
        if (row && row.getAttribute('data-file-status')) {
            try {
                fileStatus = JSON.parse(row.getAttribute('data-file-status'));
                console.log('[Action Menu] Using cached file status:', fileStatus);
            } catch (e) {
                console.warn('[Action Menu] Failed to parse cached status:', e.message);
            }
        }
        
        // If no cached data, try to fetch fresh data
        if (!fileStatus) {
            try {
                const token = localStorage.getItem('jwt_token');
                const response = await fetch(`/api/invoice/check-faktur/${faktur}`, {
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                if (response.ok) {
                    const result = await response.json();
                    const invoice = result.data;
                    if (invoice) {
                        // Server kirim flag has_*, tidak lagi bocor path storage.
                        // Fallback ke kolom lama selagi server versi lama masih jalan.
                        fileStatus = {
                            hasInvoice: invoice.has_invoice !== undefined ? !!invoice.has_invoice : !!(invoice.invoice_pdf_path || invoice.uploaded_file_path),
                            hasBuktiBayar: invoice.has_bukti_bayar !== undefined ? !!invoice.has_bukti_bayar : !!invoice.bukti_bayar_path,
                            hasFakturPajak: invoice.has_faktur_pajak !== undefined ? !!invoice.has_faktur_pajak : !!invoice.faktur_pajak_path,
                            isPPN: invoice.keterangan && invoice.keterangan.toUpperCase() === 'PPN'
                        };
                        console.log('[Action Menu] Fetched fresh file status:', fileStatus);
                    }
                }
            } catch (err) {
                console.warn('[Action Menu] Could not fetch fresh data:', err.message);
            }
        }
        
        // Final fallback: assume no files (safer than showing wrong buttons)
        if (!fileStatus) {
            fileStatus = {
                hasInvoice: false,
                hasBuktiBayar: false,
                hasFakturPajak: false,
                isPPN: false
            };
            console.log('[Action Menu] Using fallback empty status');
        }
        
        // Build menu HTML using cached file status (NO API CALLS - instant render)
        let buttonsHTML = '';
        
        // Show invoice download button ONLY if file marked as existing
        if (fileStatus.hasInvoice) {
            buttonsHTML += `<button type="button" class="download-action-btn download-action-invoice" onclick="downloadInvoiceFile(this, '${faktur}', 'invoice');">
                <span class="download-action-left"><i class="fas fa-file-pdf" aria-hidden="true"></i><span>Invoice</span></span>
                <i class="fas fa-download download-action-trailing" aria-hidden="true"></i>
            </button>`;
        }
        
        // Show bukti bayar download button ONLY if file marked as existing
        if (fileStatus.hasBuktiBayar) {
            buttonsHTML += `<button type="button" class="download-action-btn download-action-bukti" onclick="downloadInvoiceFile(this, '${faktur}', 'bukti_bayar');">
                <span class="download-action-left"><i class="fas fa-receipt" aria-hidden="true"></i><span>Bukti Bayar</span></span>
                <i class="fas fa-download download-action-trailing" aria-hidden="true"></i>
            </button>`;
        }
        
        // Show faktur pajak download button ONLY if file marked as existing
        if (fileStatus.hasFakturPajak && fileStatus.isPPN) {
            buttonsHTML += `<button type="button" class="download-action-btn download-action-pajak" onclick="downloadInvoiceFile(this, '${faktur}', 'faktur_pajak');">
                <span class="download-action-left"><i class="fas fa-file-invoice-dollar" aria-hidden="true"></i><span>Faktur Pajak</span></span>
                <i class="fas fa-download download-action-trailing" aria-hidden="true"></i>
            </button>`;
        }
        
        // Show combine button only if ALL REQUIRED files exist
        // (invoice + bukti bayar, + faktur pajak bila PPN)
        const requiredTypes = fileStatus.isPPN
            ? ['invoice', 'bukti_bayar', 'faktur_pajak']
            : ['invoice', 'bukti_bayar'];
        const missingRequired = requiredTypes.filter(t => {
            if (t === 'invoice') return !fileStatus.hasInvoice;
            if (t === 'bukti_bayar') return !fileStatus.hasBuktiBayar;
            return !fileStatus.hasFakturPajak;
        });

        if (missingRequired.length === 0) {
            buttonsHTML += `<button type="button" class="download-action-btn download-action-combine" onclick="combinePDF('${faktur}');">
                <span class="download-action-left"><i class="fas fa-layer-group" aria-hidden="true"></i><span>Combine PDF</span></span>
                <i class="fas fa-arrow-right download-action-trailing" aria-hidden="true"></i>
            </button>`;
        }

        if (!buttonsHTML) {
            buttonsHTML = `<div style="padding: 14px 12px; text-align: center; color: #94a3b8; font-size: 13px; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.06); border-radius: 12px;">Belum ada file yang tersedia</div>`;
        }
        
        // Add delete button only for moderators
        if (isModerator) {
            buttonsHTML += `<div style="height: 1px; background: rgba(255, 255, 255, 0.08); margin: 4px 0;"></div>`;
            buttonsHTML += `<button type="button" class="download-action-btn download-action-delete" onclick="deleteInvoice('${faktur}', '${invoiceId}');">
                <span class="download-action-left"><i class="fas fa-trash-alt" aria-hidden="true"></i><span>Hapus Invoice</span></span>
            </button>`;
        }

        const menuHTML = `
            <div style="display: flex; flex-direction: column; gap: 14px; text-align: left;">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-bottom: 12px; border-bottom: 1px solid rgba(255, 255, 255, 0.08);">
                    <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
                        <div style="width: 36px; height: 36px; border-radius: 10px; background: rgba(167, 139, 250, 0.16); border: 1px solid rgba(167, 139, 250, 0.28); color: #a78bfa; display: flex; align-items: center; justify-content: center; flex-shrink: 0; font-size: 15px;">
                            <i class="fas fa-cloud-download-alt" aria-hidden="true"></i>
                        </div>
                        <div style="min-width: 0;">
                            <div style="font-size: 15px; font-weight: 600; color: #ffffff; line-height: 1.25;">Download Files</div>
                            <div style="font-size: 12px; color: #94a3b8; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${faktur}</div>
                        </div>
                    </div>
                    <button type="button" onclick="Swal.close()" aria-label="Tutup" style="width: 30px; height: 30px; border-radius: 9999px; border: 1px solid rgba(255, 255, 255, 0.08); background: rgba(255, 255, 255, 0.04); color: #94a3b8; cursor: pointer; display: flex; align-items: center; justify-content: center; flex-shrink: 0; transition: background-color 0.2s, color 0.2s;" onmouseover="this.style.background='rgba(255,255,255,0.1)';this.style.color='#fff'" onmouseout="this.style.background='rgba(255,255,255,0.04)';this.style.color='#94a3b8'">
                        <i class="fas fa-times" style="font-size: 12px;" aria-hidden="true"></i>
                    </button>
                </div>
                <div style="display: flex; flex-direction: column; gap: 8px;">
                    ${buttonsHTML}
                </div>
            </div>
        `;
        
        // Show SweetAlert2 popup immediately (glassmorphism dark theme)
        Swal.fire({
            html: menuHTML,
            showConfirmButton: false,
            background: 'rgba(20, 23, 34, 0.72)',
            backdrop: 'rgba(6, 8, 15, 0.62)',
            customClass: {
                popup: 'download-menu-popup'
            },
            allowOutsideClick: true,
            allowEscapeKey: true
        });
        
    } catch (error) {
        Swal.fire({
            icon: 'error',
            title: 'Error',
            text: 'Gagal memuat menu aksi',
            confirmButtonColor: '#e74c3c'
        });
    }
}

// Close menu when clicking outside
document.addEventListener('click', () => {
    document.querySelectorAll('.action-menu').forEach(m => {
        m.style.display = 'none';
    });
});

async function deleteInvoice(faktur, invoiceId) {
    // Show sleek dark-mode optimized delete modal with modern card design
    Swal.fire({
        title: '🗑️ Hapus?',
        html: `
            <div style="text-align: left; margin: 0;">
                <p style="color: #e74c3c; margin: 0 0 8px 0; font-size: 13px; font-weight: 700;">
                    ${faktur}
                </p>
                <div style="background: rgba(255, 152, 0, 0.08); border: 1px solid rgba(255, 152, 0, 0.3); padding: 6px 10px; border-radius: 5px; margin-bottom: 6px; backdrop-filter: blur(10px);">
                    <p style="font-size: 9px; color: #ff9800; margin: 0; font-weight: 600; letter-spacing: 0.3px;">AKAN DIHAPUS</p>
                    <ul style="font-size: 10px; color: #ccc; margin: 4px 0 0 0; padding-left: 16px; line-height: 1.3;">
                        <li style="margin: 2px 0;">Data & file PDF</li>
                        <li style="margin: 2px 0;">Bukti bayar & pajak</li>
                    </ul>
                </div>
                <div style="background: rgba(244, 67, 54, 0.08); border: 1px solid rgba(244, 67, 54, 0.3); padding: 6px 10px; border-radius: 5px; backdrop-filter: blur(10px);">
                    <p style="font-size: 9px; color: #ef5350; margin: 0; font-weight: 600; letter-spacing: 0.3px;">⚡ PERMANENT</p>
                </div>
            </div>
        `,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#ef5350',
        cancelButtonColor: '#555',
        confirmButtonText: 'HAPUS',
        cancelButtonText: 'BATAL',
        reverseButtons: true,
        allowOutsideClick: false,
        width: '290px',
        padding: '14px',
        background: 'rgba(30, 40, 55, 0.95)',
        didOpen: async () => {
            // Style buttons
            const confirmBtn = Swal.getConfirmButton();
            confirmBtn.style.padding = '7px 16px';
            confirmBtn.style.fontSize = '11px';
            confirmBtn.style.borderRadius = '4px';
            confirmBtn.style.fontWeight = '700';
            confirmBtn.style.border = 'none';
            confirmBtn.style.minWidth = '75px';
            confirmBtn.style.letterSpacing = '0.5px';
            confirmBtn.style.textTransform = 'uppercase';
            confirmBtn.style.background = 'linear-gradient(135deg, #ef5350 0%, #e53935 100%)';
            confirmBtn.style.boxShadow = '0 4px 12px rgba(239, 83, 80, 0.3)';
            confirmBtn.style.transition = 'all 0.2s ease';
            
            const cancelBtn = Swal.getCancelButton();
            cancelBtn.style.padding = '7px 16px';
            cancelBtn.style.fontSize = '11px';
            cancelBtn.style.borderRadius = '4px';
            cancelBtn.style.fontWeight = '700';
            cancelBtn.style.border = '1px solid #666';
            cancelBtn.style.minWidth = '75px';
            cancelBtn.style.letterSpacing = '0.5px';
            cancelBtn.style.textTransform = 'uppercase';
            cancelBtn.style.background = 'transparent';
            cancelBtn.style.color = '#aaa';
            cancelBtn.style.transition = 'all 0.2s ease';
            
            // Hover effects
            confirmBtn.addEventListener('mouseenter', () => {
                confirmBtn.style.transform = 'translateY(-2px)';
                confirmBtn.style.boxShadow = '0 6px 16px rgba(239, 83, 80, 0.4)';
            });
            confirmBtn.addEventListener('mouseleave', () => {
                confirmBtn.style.transform = 'translateY(0)';
                confirmBtn.style.boxShadow = '0 4px 12px rgba(239, 83, 80, 0.3)';
            });
            
            cancelBtn.addEventListener('mouseenter', () => {
                cancelBtn.style.background = 'rgba(100, 100, 100, 0.2)';
                cancelBtn.style.color = '#ddd';
            });
            cancelBtn.addEventListener('mouseleave', () => {
                cancelBtn.style.background = 'transparent';
                cancelBtn.style.color = '#aaa';
            });
            
            // Style modal
            const popup = Swal.getPopup();
            if (popup) {
                popup.style.boxShadow = '0 8px 32px rgba(0, 0, 0, 0.5)';
                popup.style.borderRadius = '8px';
                popup.style.border = '1px solid rgba(255, 255, 255, 0.1)';
                popup.style.backdropFilter = 'blur(10px)';
            }
            
            // Style title
            const title = Swal.getTitle();
            if (title) {
                title.style.fontSize = '16px';
                title.style.marginBottom = '8px';
                title.style.color = '#fff';
                title.style.fontWeight = '600';
            }
            
            // Style icon
            const icon = Swal.getIcon();
            if (icon) {
                icon.style.borderColor = '#ff9800';
                icon.style.color = '#ff9800';
            }
        }
    }).then(async (result) => {
        if (result.isConfirmed) {
            try {
                const token = API.getToken() || localStorage.getItem('jwt_token');
                const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
                
                
                
                // Show loading animation
                Swal.fire({
                    title: '🗑️ Menghapus Invoice',
                    html: `
                        <div style="margin: 20px 0; display: flex; flex-direction: column; align-items: center; gap: 15px;">
                            <div style="position: relative; width: 60px; height: 60px;">
                                <i class="fas fa-spinner fa-spin" style="
                                    font-size: 3rem;
                                    color: rgba(0,0,0,0.6);
                                    animation: spin 2s linear infinite;
                                "></i>
                            </div>
                            <div style="
                                width: 120px;
                                height: 4px;
                                background: rgba(0,0,0,0.1);
                                border-radius: 2px;
                                overflow: hidden;
                            ">
                                <div style="
                                    width: 100%;
                                    height: 100%;
                                    background: linear-gradient(90deg, transparent, rgba(0,0,0,0.4), transparent);
                                    animation: slide 1.5s infinite;
                                "></div>
                            </div>
                        </div>
                        <p style="color: #7f8c8d; margin-top: 15px; font-size: 14px;">Menghapus data dan file dari Google Drive...</p>
                        <style>
                            @keyframes spin {
                                0% { transform: rotate(0deg); }
                                100% { transform: rotate(360deg); }
                            }
                            @keyframes slide {
                                0% { transform: translateX(-100%); }
                                50% { transform: translateX(100%); }
                                100% { transform: translateX(100%); }
                            }
                        </style>
                    `,
                    showConfirmButton: false,
                    allowOutsideClick: false,
                    background: '#f8f9fa',
                    color: '#2c3e50',
                    customClass: {
                        popup: 'delete-loading-popup'
                    }
                });
                
                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), 15000); // 15 second timeout
                
                const response = await fetch(`/api/invoice/${faktur}`, {
                    method: 'DELETE',
                    headers: headers,
                    signal: controller.signal
                });
                
                clearTimeout(timeoutId);
                
                if (!response.ok) {
                    const errorData = await response.json().catch(() => ({}));
                    throw new Error(errorData.error || `Error: ${response.status} ${response.statusText}`);
                }
                
                const result = await response.json().catch(() => ({}));
                
                // Close loading modal first
                Swal.close();
                
                // Show success with details
                await Swal.fire({
                    icon: 'success',
                    title: '✅ Berhasil Dihapus!',
                    html: `
                        <div style="text-align: left; margin: 15px 0;">
                            <p style="font-size: 14px; color: #27ae60; margin-bottom: 10px;">
                                Invoice <strong>${faktur}</strong> berhasil dihapus
                            </p>
                            <div style="background: #d4edda; border-left: 4px solid #28a745; padding: 12px; border-radius: 3px;">
                                <p style="font-size: 12px; color: #155724; margin: 0;">
                                    <i class="fas fa-check-circle"></i> Invoice dan file telah dihapus
                                </p>
                            </div>
                        </div>
                    `,
                    confirmButtonColor: '#27ae60',
                    confirmButtonText: 'OK',
                    allowOutsideClick: false
                });
                
                // Reload the data
                Swal.close();
                setTimeout(async () => {
                    try {
                        await loadInvoicesInDashboard(1);
                        await loadFilterOptions();
                    } catch (err) {
                        console.error('Failed to reload:', err);
                    }
                }, 500);
                
            } catch (error) {
                console.error('[Dashboard] Delete error:', error);
                Swal.close();
                
                await Swal.fire({
                    icon: 'error',
                    title: '❌ Gagal Menghapus',
                    html: `
                        <div style="text-align: left; margin: 15px 0;">
                            <p style="font-size: 13px; color: #721c24;">
                                ${error.name === 'AbortError' ? 'Request timeout - server tidak merespons' : error.message}
                            </p>
                            <p style="font-size: 11px; color: #7f8c8d; margin-top: 10px;">
                                Invoice: <strong>${faktur}</strong>
                            </p>
                        </div>
                    `,
                    confirmButtonColor: '#e74c3c',
                    confirmButtonText: 'OK'
                });
            }
        }
    });
}

// ============================================
// CUSTOM CONFIRMATION MODAL
// ============================================
let confirmationCallback = null;

function showConfirmation(title, message, callback) {
    confirmationCallback = callback;
    document.getElementById('confirmTitle').textContent = title;
    document.getElementById('confirmMessage').textContent = message;
    const modal = document.getElementById('confirmationModal');
    modal.style.display = 'flex';
}

function closeConfirmation() {
    confirmationCallback = null;
    document.getElementById('confirmationModal').style.display = 'none';
}

function executeConfirmation() {
    if (confirmationCallback) {
        confirmationCallback();
    }
    closeConfirmation();
}

// ============================================
// INVOICE FILTER FUNCTIONS
// ============================================

async function applyInvoiceFilters() {
    try {
        const _tbodyEarly = document.getElementById('invoiceTableBody');
        if (_tbodyEarly) _tbodyEarly.innerHTML = '<tr><td colspan="10" style="text-align:center;padding:60px 40px;"><div style="display:inline-block;width:36px;height:36px;border:3px solid rgba(59,130,246,0.25);border-top-color:#3b82f6;border-radius:50%;animation:spin 0.8s linear infinite;"></div><div style="margin-top:12px;color:#6b7280;font-size:13px;">Memuat data...</div></td></tr>';
        const _ov = document.getElementById('dashboardLoadingOverlay');
        if (_ov) { _ov.classList.remove('hidden'); _ov.style.display = 'flex'; }
        const status = document.getElementById('filterStatus')?.value || '';
        const toko = document.getElementById('filterToko')?.value || '';
        const keterangan = document.getElementById('filterKeterangan')?.value || '';
        const year = document.getElementById('filterYear')?.value || '';
        const month = document.getElementById('filterMonth')?.value || '';
        const search = document.getElementById('filterSearch')?.value || '';
        
        // Month is already validated at this point via event listener
        // No need to validate again
        
        // Save filter state to localStorage (year and month are sticky)
        invoiceFilterState.hasFiltered = true;
        invoiceFilterState.year = year;
        invoiceFilterState.month = month;
        saveInvoiceFilterState();
        
        
        // Trigger R2 batch scan for filtered invoices (async, don't wait)
        // Only scan when user applies filters to avoid expensive operations on initial load
        if (status || toko || keterangan || year || month || search) {
            triggerBatchR2Scan(status, toko, keterangan, year, month, search);
        }
        
        
        const token = API.getToken() || localStorage.getItem('jwt_token');
        const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
        
        // Build query string
        const params = new URLSearchParams();
        // DON'T send status to backend - we'll filter it in frontend based on isComplete
        // if (status) params.append('status', status);
        if (toko) params.append('toko', toko);
        if (keterangan) params.append('keterangan', keterangan);
        if (search) params.append('search', search);
        
        // Handle Year and Month filtering
        let dateFromValue = '';
        let dateToValue = '';
        
        if (year && month) {
            // Both year and month selected
            dateFromValue = `${year}-${String(month).padStart(2, '0')}-01`;
            const dateToObj = new Date(parseInt(year), parseInt(month), 0);
            dateToValue = `${year}-${String(month).padStart(2, '0')}-${dateToObj.getDate()}`;
            params.append('date_from', dateFromValue);
            params.append('date_to', dateToValue);
            
        } else if (year) {
            // Only year selected
            dateFromValue = `${year}-01-01`;
            dateToValue = `${year}-12-31`;
            params.append('date_from', dateFromValue);
            params.append('date_to', dateToValue);
            
        } else if (month) {
            // Only month (use current year)
            const currentYear = new Date().getFullYear();
            dateFromValue = `${currentYear}-${String(month).padStart(2, '0')}-01`;
            const dateToObj = new Date(currentYear, parseInt(month), 0);
            dateToValue = `${currentYear}-${String(month).padStart(2, '0')}-${dateToObj.getDate()}`;
            params.append('date_from', dateFromValue);
            params.append('date_to', dateToValue);
            
        }
        
        // SAVE ACTIVE FILTERS - Used when paginating
        activeInvoiceFilters = {
            status: status,
            toko: toko,
            keterangan: keterangan,
            date_from: dateFromValue,
            date_to: dateToValue,
            search: search,
            sort_by: 'tanggal',      // Reset to default sort when applying new filters
            sort_order: 'desc'
        };
        
        // ============================================================
        // Ambil dataset LENGKAP hasil filter (bukan hanya 1 halaman).
        // Dataset ini disimpan di memory -> sort & navigasi halaman
        // berikutnya berjalan di browser (INSTANT, tanpa request),
        // seperti halaman admin zona.
        // LANGKAH 1: hitung dulu jumlah data dengan permintaan kecil
        //            (limit 1) supaya tidak menarik ribuan baris hanya
        //            untuk tahu jumlahnya.
        // LANGKAH 2: kalau jumlahnya wajar (<= LOCAL_DATASET_LIMIT) ambil
        //            seluruhnya (mode lokal). Kalau terlalu banyak, tetap
        //            pakai mode server (1 halaman, sort di backend).
        // ============================================================
        params.append('limit', 1);
        params.append('offset', 0);
        invoiceCurrentPage = 1;  // Reset to page 1 when applying filters
        
        let response = await fetch(`${CONFIG.API_URL}/api/invoice/list?${params.toString()}`, {
            method: 'GET',
            headers: headers
        });
        
        if (!response.ok) {
            throw new Error('Failed to filter invoices');
        }
        
        let result = await response.json();
        const totalMatching = (result.count !== undefined) ? result.count : 0;
        let useLocalDataset = totalMatching > 0 && totalMatching <= LOCAL_DATASET_LIMIT;
        
        if (useLocalDataset) {
            // Ambil SELURUH dataset hasil filter.
            // CATATAN: server bisa membatasi jumlah baris per request
            // (Supabase "max rows" = 500) -> wajib ambil bertahap,
            // kalau tidak dataset di browser terpotong (mis. 865 -> 500)
            // dan total invoice jadi salah setelah sort.
            const fetchPage = async (offset, limit) => {
                const pageParams = new URLSearchParams(params);
                pageParams.set('limit', limit);
                pageParams.set('offset', offset);
                // Urutan harus sama di semua request agar tidak ada baris
                // yang terlewat/berubah urutan
                pageParams.set('sort_by', 'tanggal');
                pageParams.set('sort_order', 'desc');

                const pageRes = await fetch(`${CONFIG.API_URL}/api/invoice/list?${pageParams.toString()}`, {
                    method: 'GET',
                    headers: headers
                });
                if (!pageRes.ok) {
                    throw new Error('Failed to load invoice dataset');
                }
                const pageJson = await pageRes.json();
                return pageJson.data || [];
            };

            const fullRows = await fetchAllRowsCompat(fetchPage, totalMatching);

            if (fullRows.length >= totalMatching) {
                result = Object.assign({}, result, { data: fullRows, count: totalMatching });
            } else {
                // Tidak berhasil mengambil semua -> mode server (sort di backend)
                useLocalDataset = false;
            }
        }
        
        if (!useLocalDataset) {
            // Ambil 1 halaman saja (mode server)
            params.set('limit', INVOICE_PAGE_SIZE);
            response = await fetch(`${CONFIG.API_URL}/api/invoice/list?${params.toString()}`, {
                method: 'GET',
                headers: headers
            });
            if (!response.ok) {
                throw new Error('Failed to filter invoices');
            }
            result = await response.json();
        }
        
        // Simpan dataset untuk mode lokal (sort + paginasi tanpa server)
        if (useLocalDataset) {
            dashboardDataset = result.data || [];
            dashboardRows = filterDashboardRowsByStatus(dashboardDataset, status);
            // Filter baru -> kembali ke sort default (tanggal desc),
            // sama seperti activeInvoiceFilters yang di-reset di atas
            dashboardSort = { field: 'tanggal', direction: 'desc' };
        } else {
            dashboardDataset = null;
            dashboardRows = null;
        }
        
        // Track total count for pagination
        if (result.count !== undefined) {
            invoiceTotalCount = result.count;
            
            // Get aggregated stats (from ALL data before status filter)
            let aggregatedStats = result.aggregatedStats;
            
            // Filter by status AFTER receiving data (because status is calculated from isComplete)
            let filteredData = result.data || [];
            
            if (status) {
                // Sumber yang sama dengan badge status & tombol download
                // (modul bersama js/invoice-table-utils.js)
                filteredData = filterDashboardRowsByStatus(result.data || [], status);
                
                // Update total count based on filtered data (for table display)
                invoiceTotalCount = filteredData.length;
                
                // IMPORTANT: When status filter is applied, we need to recalculate aggregated stats
                // to only show stats for the filtered status
                if (aggregatedStats) {
                    if (status === 'Lunas') {
                        // Show only Lunas stats
                        aggregatedStats = {
                            totalCount: aggregatedStats.lunasCount,
                            lunasCount: aggregatedStats.lunasCount,
                            belumLunasCount: 0,
                            totalAmount: aggregatedStats.lunasAmount,
                            lunasAmount: aggregatedStats.lunasAmount,
                            belumLunasAmount: 0
                        };
                    } else if (status === 'Belum Lunas') {
                        // Show only Belum Lunas stats
                        aggregatedStats = {
                            totalCount: aggregatedStats.belumLunasCount,
                            lunasCount: 0,
                            belumLunasCount: aggregatedStats.belumLunasCount,
                            totalAmount: aggregatedStats.belumLunasAmount,
                            lunasAmount: 0,
                            belumLunasAmount: aggregatedStats.belumLunasAmount
                        };
                    }
                }
            }
            
            // Render table: hanya 1 halaman yang digambar (bukan seluruh
            // dataset) supaya DOM tetap ringan. Baris di dataset sudah
            // difilter status; urutan (sort) diterapkan di sini.
            const rowsToRender = useLocalDataset
                ? (InvoiceTable
                    ? InvoiceTable.paginate(InvoiceTable.sortInvoices(filteredData, dashboardSort.field, dashboardSort.direction), 1, INVOICE_PAGE_SIZE)
                    : filteredData.slice(0, INVOICE_PAGE_SIZE))
                : filteredData.slice(0, INVOICE_PAGE_SIZE);

            await renderInvoiceTable(rowsToRender);
            invoiceCurrentPage = 1;
            updatePaginationInfo();
            
            // IMPORTANT: Use aggregatedStats from backend if available (accurate stats from ALL data)
            // Stats are adjusted based on status filter above
            if (aggregatedStats) {
                updateInvoiceStatsFromAggregated(aggregatedStats);
            } else {
                updateInvoiceStatsFromData(result.data || [], result.count);
            }
        }
        
        // Calculate and display total nominal
        updateTotalNominalDisplay(result.data || []);

        const _ov2 = document.getElementById('dashboardLoadingOverlay');
        if (_ov2) { _ov2.classList.add('hidden'); _ov2.style.display = 'none'; }

    } catch (error) {
        const _ov3 = document.getElementById('dashboardLoadingOverlay');
        if (_ov3) { _ov3.classList.add('hidden'); _ov3.style.display = 'none'; }
        Toast.error('Error applying filters: ' + error.message, '❌ Error');
    }
}

// ============================================
// Update Total Nominal Display
// ============================================
function updateTotalNominalDisplay(invoices) {
    const totalDisplay = document.getElementById('totalNominalDisplay');
    if (!totalDisplay) return;
    
    // Calculate total from all invoices
    const total = invoices.reduce((sum, invoice) => {
        const nominal = parseFloat(invoice.total_jumlah_jual) || 0;
        return sum + nominal;
    }, 0);
    
    // Format as Indonesian Rupiah
    const formattedTotal = new Intl.NumberFormat('id-ID', {
        style: 'currency',
        currency: 'IDR',
        minimumFractionDigits: 0
    }).format(total);
    
    totalDisplay.textContent = `Total: ${formattedTotal}`;
    
}

function resetInvoiceFilters() {
    
    const filterStatus = document.getElementById('filterStatus');
    const filterToko = document.getElementById('filterToko');
    const filterKeterangan = document.getElementById('filterKeterangan');
    const filterSearch = document.getElementById('filterSearch');
    const filterYear = document.getElementById('filterYear');
    const filterMonth = document.getElementById('filterMonth');
    
    // Reset ALL filters to default/empty
    if (filterStatus) filterStatus.value = '';
    if (filterToko) filterToko.value = '';
    if (filterKeterangan) filterKeterangan.value = '';
    if (filterSearch) filterSearch.value = '';
    if (filterYear) filterYear.value = '';
    if (filterMonth) filterMonth.value = '';
    
    // Reset custom dropdown UI to show default labels
    resetCustomDropdownUI('statusDropdown', 'Semua Status');
    resetCustomDropdownUI('kategoriDropdown', 'Semua');
    resetCustomDropdownUI('tokoDropdown', 'Semua Toko');
    resetCustomDropdownUI('tahunDropdown', 'Semua Tahun');
    resetCustomDropdownUI('bulanDropdown', 'Semua Bulan');
    
    // Disable Terapkan and Reset buttons
    const applyBtn = document.getElementById('applyFiltersBtn');
    const resetBtn = document.getElementById('resetBtn');
    if (applyBtn) {
        applyBtn.disabled = true;
        applyBtn.style.opacity = '0.5';
        applyBtn.style.cursor = 'not-allowed';
    }
    if (resetBtn) {
        resetBtn.disabled = true;
        resetBtn.style.opacity = '0.5';
        resetBtn.style.cursor = 'not-allowed';
    }
    
    // Disable all filters except month
    disableFiltersExceptMonth();
    
    // Reset total nominal display
    const totalDisplay = document.getElementById('totalNominalDisplay');
    if (totalDisplay) totalDisplay.textContent = 'Total: Rp 0';
    
    // Reset stats to 0
    resetInvoiceStatsToZero();
    
    // Reset pagination state variables
    invoiceCurrentPage = 1;
    invoiceTotalCount = 0;
    
    // Update pagination info display
    updatePaginationInfo();
    
    // Also manually ensure it shows 0
    const paginationInfo = document.getElementById('paginationInfo');
    if (paginationInfo) {
        paginationInfo.textContent = 'Menampilkan 0 - 0 dari 0 invoice';
    }
    
    // Clear filter state completely
    invoiceFilterState.year = '';
    invoiceFilterState.month = '';
    invoiceFilterState.hasFiltered = false;
    saveInvoiceFilterState();
    showInvoiceEmptyState();
    
}

/**
 * Reset custom dropdown UI to default state
 * @param {string} dropdownId - ID of the dropdown
 * @param {string} defaultLabel - Default label text to show
 */
function resetCustomDropdownUI(dropdownId, defaultLabel) {
    const dropdown = document.getElementById(dropdownId);
    if (!dropdown) return;
    
    const trigger = dropdown.querySelector('.dropdown-trigger .dropdown-label');
    
    // Update trigger label
    if (trigger) {
        trigger.textContent = defaultLabel;
    }
    
    // Update checkmarks - remove all first, then add to first option (default)
    dropdown.querySelectorAll('.dropdown-option').forEach(opt => {
        opt.classList.remove('selected');
        const checkmark = opt.querySelector('.checkmark');
        if (checkmark) {
            checkmark.textContent = '';
        }
    });
    
    // Mark first option as selected (the "Semua..." option)
    const firstOption = dropdown.querySelector('.dropdown-option');
    if (firstOption) {
        firstOption.classList.add('selected');
        const checkmark = firstOption.querySelector('.checkmark');
        if (checkmark) {
            checkmark.textContent = '✓';
        }
    }
}

// Setup admin zona specific filters - hide stats
function setupAdminZonaFilters() {
    
    
    // Hide stats for admin zona (they only see their zone's data)
    const statTotal = document.getElementById('statTotal');
    const statUploaded = document.getElementById('statUploaded');
    const statPending = document.getElementById('statPending');
    const statMissing = document.getElementById('statMissing');
    
    if (statTotal) statTotal.closest('div').style.display = 'none';
    if (statUploaded) statUploaded.closest('div').style.display = 'none';
    if (statPending) statPending.closest('div').style.display = 'none';
    if (statMissing) statMissing.closest('div').style.display = 'none';
    
    // Hide invoice table filters and show admin_zona filters
    const invoiceTableSection = document.getElementById('invoiceTableSection');
    const adminZonaFilterSection = document.getElementById('adminZonaFilterSection');
    
    if (invoiceTableSection) {
        invoiceTableSection.style.display = 'none';
        
    }
    
    if (adminZonaFilterSection) {
        adminZonaFilterSection.style.display = 'block';
        
    }
    
    // Restore saved year and month from invoiceFilterState
    if (invoiceFilterState.year) {
        const yearSelect = document.getElementById('filterYear');
        if (yearSelect) {
            yearSelect.value = invoiceFilterState.year;
            
        }
    }
    
    if (invoiceFilterState.month) {
        const monthSelect = document.getElementById('filterAdminZonaMonth');
        if (monthSelect) {
            monthSelect.value = invoiceFilterState.month;
            
        }
    }
    
    
}

// Setup regular filters for super_admin and moderator - restore saved filter state
function setupRegularFilters() {
    
    // DISABLE all filters except month on initial page load
    disableFiltersExceptMonth();
    
    // Disable Terapkan and Reset buttons until month is selected
    const applyBtn = document.getElementById('applyFiltersBtn');
    const resetBtn = document.getElementById('resetBtn');
    if (applyBtn) {
        applyBtn.disabled = true;
        applyBtn.style.opacity = '0.5';
        applyBtn.style.cursor = 'not-allowed';
    }
    if (resetBtn) {
        resetBtn.disabled = true;
        resetBtn.style.opacity = '0.5';
        resetBtn.style.cursor = 'not-allowed';
    }
    
    // DISABLE pagination buttons until data is loaded
    const prevPageBtn = document.getElementById('prevPageBtn');
    const nextPageBtn = document.getElementById('nextPageBtn');
    if (prevPageBtn) {
        prevPageBtn.disabled = true;
    }
    if (nextPageBtn) {
        nextPageBtn.disabled = true;
    }
    
    // Restore saved year and month from invoiceFilterState
    if (invoiceFilterState.year) {
        const yearSelect = document.getElementById('filterYear');
        if (yearSelect) {
            yearSelect.value = invoiceFilterState.year;
        }
    }
    
    if (invoiceFilterState.month) {
        const monthSelect = document.getElementById('filterMonth');
        if (monthSelect) {
            monthSelect.value = invoiceFilterState.month;
        }
    }
    
    // Add event listener to month dropdown to enable all filters when month is selected
    const filterMonth = document.getElementById('filterMonth');
    if (filterMonth) {
        // NO LONGER calling populateAvailableMonths() - months are hardcoded in HTML
        
        // Track previous value to detect actual changes
        let previousMonthValue = filterMonth.value || '';
        
        filterMonth.addEventListener('change', () => {
            const monthValue = filterMonth.value || '';
            previousMonthValue = monthValue;
            
            if (monthValue && monthValue !== '' && monthValue !== 'Semua Bulan' && monthValue !== 'all') {
                // Valid month selected - enable all filters and buttons
                console.log('[Filter] Month selected:', monthValue);
                enableAllFilters();
                
                // Enable Terapkan and Reset buttons
                if (applyBtn) {
                    applyBtn.disabled = false;
                    applyBtn.style.opacity = '1';
                    applyBtn.style.cursor = 'pointer';
                    applyBtn.title = 'Klik untuk menerapkan filter';
                }
                if (resetBtn) {
                    resetBtn.disabled = false;
                    resetBtn.style.opacity = '1';
                    resetBtn.style.cursor = 'pointer';
                }
            } else {
                // No valid month - disable all filters and buttons
                console.log('[Filter] No month or empty month selected');
                disableFiltersExceptMonth();
                
                if (applyBtn) {
                    applyBtn.disabled = true;
                    applyBtn.style.opacity = '0.5';
                    applyBtn.style.cursor = 'not-allowed';
                }
                if (resetBtn) {
                    resetBtn.disabled = true;
                    resetBtn.style.opacity = '0.5';
                    resetBtn.style.cursor = 'not-allowed';
                }
                
                showInvoiceEmptyState();
            }
        });
    }
}




// Admin Zona Filter Functions
async function applyAdminZonaFilters() {
    const supplier = document.getElementById('filterSupplier')?.value || '';
    const keterangan = document.getElementById('filterAdminZonaKeterangan')?.value || '';
    const year = document.getElementById('filterYear')?.value || '';
    const month = document.getElementById('filterAdminZonaMonth')?.value || '';
    
    
    
    // Save filter state (year and month are sticky)
    invoiceFilterState.hasFiltered = true;
    invoiceFilterState.year = year;
    invoiceFilterState.month = month;
    saveInvoiceFilterState();
    
    
    try {
        const params = new URLSearchParams();
        if (supplier) params.append('konsumen', supplier);
        if (keterangan) params.append('keterangan', keterangan);
        if (year) params.append('year', year);
        if (month) params.append('month', month);
        
        const url = `${CONFIG.API_URL}/api/invoice/list?${params.toString()}`;
        
        
        const response = await API.get(url);
        
        
        // Display results - for now just log
        Toast.info(`Found ${response.count || 0} invoices matching filters`, 'ℹ️ Result');
    } catch (err) {
        Toast.error('Gagal memuat data: ' + err.message, '❌ Error');
    }
}

function resetAdminZonaFilters() {
    document.getElementById('filterSupplier').value = '';
    document.getElementById('filterAdminZonaKeterangan').value = '';
    // Do NOT reset year and month - keep them sticky
    // document.getElementById('filterYear').value = '';
    // document.getElementById('filterAdminZonaMonth').value = '';
    
    // Clear filter state flag but keep year/month
    invoiceFilterState.hasFiltered = false;
    saveInvoiceFilterState();
    showInvoiceEmptyState();
    
    
}
function populateMonthDropdown() {
    
    // input type="month" returns value in YYYY-MM format automatically
}

/**
 * Display EMPTY STATE message in invoice table
 * Message: "Silahkan pilih tahun dan bulan terlebih dahulu"
 */
function showInvoiceEmptyState() {
    const tableBody = document.getElementById('invoiceTableBody');
    if (!tableBody) {
        return;
    }
    
    tableBody.innerHTML = `
        <tr>
            <td colspan="10" style="text-align: center; padding: 60px 20px; color: #7f8c8d;">
                <div style="font-size: 48px; margin-bottom: 16px;">📅</div>
                <div style="font-size: 18px; font-weight: 600; color: #2c3e50; margin-bottom: 8px;">Silahkan pilih tahun dan bulan terlebih dahulu</div>
                <div style="font-size: 14px; color: #95a5a6;">Gunakan filter di atas untuk memilih periode data yang ingin Anda lihat</div>
            </td>
        </tr>
    `;
    
    
}

/**
 * Start background scanning of all invoice data
 * This pre-fetches all data without showing progress to user
 */
async function startInvoiceBackgroundScan() {
    if (invoiceBackgroundScanStarted) {
        
        return;
    }
    
    invoiceBackgroundScanStarted = true;
    
    
    try {
        const year = document.getElementById('filterYear')?.value || '';
        const month = document.getElementById('filterMonth')?.value || '';
        
        const token = API.getToken() || localStorage.getItem('jwt_token');
        const headers = {};
        if (token) {
            headers['Authorization'] = `Bearer ${token}`;
        }
        
        // Build query string based on selected year/month
        const params = new URLSearchParams();
        if (year && month) {
            const dateFromValue = `${year}-${String(month).padStart(2, '0')}-01`;
            const dateToObj = new Date(parseInt(year), parseInt(month), 0);
            const dateToValue = `${year}-${String(month).padStart(2, '0')}-${dateToObj.getDate()}`;
            params.append('date_from', dateFromValue);
            params.append('date_to', dateToValue);
        } else if (year) {
            params.append('date_from', `${year}-01-01`);
            params.append('date_to', `${year}-12-31`);
        }
        
        params.append('limit', 10000);
        params.append('offset', 0);
        
        // Fetch filtered data
        const response = await fetch(`${CONFIG.API_URL}/api/invoice/list?${params.toString()}`, {
            method: 'GET',
            headers: headers
        });
        
        if (!response.ok) {
            throw new Error('Failed to scan invoices');
        }
        
        const result = await response.json();
        
        
    } catch (error) {
        // Don't show error to user - this is background task
    }
}

/**
 * Trigger batch R2 scan for filtered invoices
 * This is called when user applies filters (e.g., selects a month)
 * Scans R2 for accurate file counts WITHOUT blocking the UI
 * Results are silently cached in the browser
 *
 * PERF: scan background membebani R2 + database. Karena user sering
 * berganti filter, pemicuannya diberi cooldown 10 menit per kombinasi
 * filter (sessionStorage) supaya R2 tidak dibanjiri request berulang.
 */
const R2_SCAN_COOLDOWN_MS = 10 * 60 * 1000;

async function triggerBatchR2Scan(status, toko, keterangan, year, month, search) {
    try {
        const token = API.getToken() || localStorage.getItem('jwt_token');
        const headers = token ? { 'Authorization': `Bearer ${token}` } : {};
        headers['Content-Type'] = 'application/json';
        
        // Build request body with same filters as the list query
        const scanRequest = {
            toko: toko || undefined,
            keterangan: keterangan || undefined,
            search: search || undefined
        };
        
        // Add date range if year/month are selected
        if (year && month) {
            const dateFromValue = `${year}-${String(month).padStart(2, '0')}-01`;
            const dateToObj = new Date(parseInt(year), parseInt(month), 0);
            const dateToValue = `${year}-${String(month).padStart(2, '0')}-${dateToObj.getDate()}`;
            scanRequest.date_from = dateFromValue;
            scanRequest.date_to = dateToValue;
        } else if (year) {
            scanRequest.date_from = `${year}-01-01`;
            scanRequest.date_to = `${year}-12-31`;
        } else if (month) {
            const currentYear = new Date().getFullYear();
            const dateFromValue = `${currentYear}-${String(month).padStart(2, '0')}-01`;
            const dateToObj = new Date(currentYear, parseInt(month), 0);
            const dateToValue = `${currentYear}-${String(month).padStart(2, '0')}-${dateToObj.getDate()}`;
            scanRequest.date_from = dateFromValue;
            scanRequest.date_to = dateToValue;
        }
        
        // Remove undefined values
        Object.keys(scanRequest).forEach(key => {
            if (scanRequest[key] === undefined) delete scanRequest[key];
        });
        
        // PERF: cooldown per kombinasi filter (cegah scan R2 berulang)
        let scanKey = null;
        try {
            scanKey = 'r2scan_' + JSON.stringify(scanRequest);
            const last = parseInt(sessionStorage.getItem(scanKey) || '0', 10);
            if (last && (Date.now() - last) < R2_SCAN_COOLDOWN_MS) {
                console.log('[R2Scan] Skipped (cooldown active for this filter)');
                return;
            }
            sessionStorage.setItem(scanKey, String(Date.now()));
        } catch (storageErr) {
            scanKey = null; // sessionStorage tidak tersedia - lanjut tanpa cooldown
        }
        
        // Send scan request to backend (fire and forget)
        fetch(`${CONFIG.API_URL}/api/invoice/scan-filtered`, {
            method: 'POST',
            headers: headers,
            body: JSON.stringify(scanRequest)
        }).then(response => {
            if (!response.ok) {
                console.warn('[R2Scan] Request failed:', response.status);
                return;
            }
            return response.json();
        }).then(result => {
            if (result && result.success) {
                console.log('[R2Scan] Background scan initiated');
            }
        }).catch(err => {
            console.warn('[R2Scan] Request error:', err.message);
        });
        
    } catch (error) {
        // Silently fail - don't interrupt user
    }
}

// Initialize invoice system after content is loaded
async function initInvoiceSystem() {
    // Prevent multiple initializations in same session
    if (window.invoiceSystemInitialized) {
        return;
    }
    window.invoiceSystemInitialized = true;
    
    
    
    
    
    
    // Load filter state from localStorage
    loadInvoiceFilterState();
    
    
    // RESET: Clear filter state to force default "Semua" on refresh
    invoiceFilterState.year = '';
    invoiceFilterState.month = '';
    invoiceFilterState.hasFiltered = false;
    saveInvoiceFilterState();
    
    
    // Reset stats to 0 (don't load data until user filters)
    resetInvoiceStatsToZero();
    
    
    // Show EMPTY STATE message (no data yet)
    showInvoiceEmptyState();
    
    
    // Load filter options from data (populate year/month/etc dropdowns)
    await loadFilterOptions();
    
    // DISABLE all filters except MONTH on initial load
    disableFiltersExceptMonth();
    
    // DO NOT start background scan here - wait for user to filter first
    // Background scan will be triggered when user clicks "Terapkan Filter"
    
    // Setup admin zona specific filters or regular filters based on role
    if (typeof currentUser !== 'undefined' && currentUser && currentUser.role === 'admin_zona') {
        
        setupAdminZonaFilters();
    } else {
        
        
        setupRegularFilters();
    }
    
    // Setup pagination buttons
    const btnNext = document.getElementById('btnNextPage');
    const btnPrev = document.getElementById('btnPrevPage');
    
    if (btnNext) {
        btnNext.onclick = nextInvoicePage;
        
    } else {
    }
    
    if (btnPrev) {
        btnPrev.onclick = previousInvoicePage;
        
    } else {
    }
    
    // Setup filter buttons with IDs from invoice-list.html
    const btnApply = document.getElementById('btnApplyFilter');
    const btnReset = document.getElementById('btnResetFilter');
    
    if (btnApply) {
        btnApply.onclick = applyInvoiceFilters;
        
    } else {
    }
    
    if (btnReset) {
        btnReset.onclick = resetInvoiceFilters;
        
    } else {
    }
    
    
}

// Reset state invoice (dipakai initDashboard / navigasi SPA).
// NOTE: sebelumnya initDashboard menulis window.invoiceCurrentPage yang
// TIDAK berefek karena dashboard.js memakai binding `let` (2 sumber truth).
window.resetInvoiceDashboardState = function () {
    invoiceCurrentPage = 1;
    invoiceTotalCount = 0;
    dashboardDataset = null;
    dashboardRows = null;
    dashboardSort = { field: 'tanggal', direction: 'desc' };
};

// ============================================
// SORT TABEL INVOICE
// ============================================
// Pengganti window.sortTable lama yang ada di dashboard.html.
// Versi lama melakukan REQUEST KE SERVER setiap klik sort (lambat) dan
// punya copy-paste logika badge sendiri (badge bisa berubah setelah sort,
// filter Lunas/Belum Lunas hilang).
// Sekarang: sort di browser dari dataset yang sudah dimuat (INSTANT).
// Kalau dataset belum dimuat (belum tekan "Terapkan"), fallback ke
// sort di server seperti sebelumnya.
window.sortDashboardTable = function (field) {
    try {
        if (!window.sortTableState) {
            window.sortTableState = { currentSortField: null, sortDirection: {} };
        }
        const state = window.sortTableState;

        // Arah sort: klik pertama pada kolom baru = asc, klik berikutnya toggle
        if (state.currentSortField === field) {
            state.sortDirection[field] = state.sortDirection[field] === 'asc' ? 'desc' : 'asc';
        } else {
            state.sortDirection[field] = 'asc';
            state.currentSortField = field;
        }
        const direction = state.sortDirection[field] || 'asc';

        // Simpan ke filter aktif (dipakai mode server & saat pindah halaman)
        if (typeof activeInvoiceFilters !== 'undefined') {
            activeInvoiceFilters.sort_by = field;
            activeInvoiceFilters.sort_order = direction;
        }

        if (dashboardDataset && dashboardRows) {
            // MODE LOKAL: urutkan di browser - tanpa request ke server
            dashboardSort = { field: field, direction: direction };
            const rows = getSortedDashboardRows();
            const pageRows = InvoiceTable
                ? InvoiceTable.paginate(rows, 1, INVOICE_PAGE_SIZE)
                : rows.slice(0, INVOICE_PAGE_SIZE);

            invoiceTotalCount = rows.length;
            invoiceCurrentPage = 1;
            renderInvoiceTable(pageRows).then(() => {
                updatePaginationInfo();
                updateSortIndicators(field);
            }).catch(err => console.error('[sortDashboardTable] render error:', err));
        } else {
            // MODE SERVER: sort dilakukan di backend
            activeInvoiceFilters.sort_by = (field === 'status') ? 'files_uploaded_count' : field;
            activeInvoiceFilters.sort_order = direction;
            loadInvoicesInDashboard(1).then(() => {
                updateSortIndicators(field);
            }).catch(err => console.error('[sortDashboardTable] load error:', err));
        }
    } catch (err) {
        console.error('[sortDashboardTable] error:', err);
    }
};

// Indikator arah sort (versi lama di dashboard.html memakai variabel
// yang tidak dideklarasikan -> bisa error & menulis state dobel)
function updateSortIndicators(sortedField) {
    const ids = { status: 'sort-status', tanggal: 'sort-tanggal', total: 'sort-total' };

    document.querySelectorAll('.sort-indicator').forEach(el => {
        el.classList.remove('fa-chevron-up');
        el.classList.add('fa-chevron-down');
    });

    const direction = (window.sortTableState && window.sortTableState.sortDirection[sortedField]) || 'asc';
    const el = document.getElementById(ids[sortedField]);
    if (el) {
        el.classList.remove('fa-chevron-down', 'fa-chevron-up');
        el.classList.add(direction === 'asc' ? 'fa-chevron-up' : 'fa-chevron-down');
    }

    // Simpan state sort ke filter aktif (dipakai pagination server)
    if (typeof activeInvoiceFilters !== 'undefined') {
        activeInvoiceFilters.sort_by = sortedField;
        activeInvoiceFilters.sort_order = direction;
    }
}

function updatePaginationInfo() {
    const paginationInfo = document.getElementById('paginationInfo');
    if (!paginationInfo) return;
    
    const start = (invoiceCurrentPage - 1) * INVOICE_PAGE_SIZE + 1;
    const end = Math.min(invoiceCurrentPage * INVOICE_PAGE_SIZE, invoiceTotalCount);
    const total = invoiceTotalCount;
    
    if (total === 0) {
        paginationInfo.textContent = 'Menampilkan 0 - 0 dari 0 invoice';
    } else {
        paginationInfo.textContent = `Menampilkan ${start} - ${end} dari ${total} invoice`;
    }
    
    // Update button states
    const prevBtn = document.getElementById('prevPageBtn');
    const nextBtn = document.getElementById('nextPageBtn');
    
    if (prevBtn) {
        prevBtn.disabled = invoiceCurrentPage === 1;
    }
    
    if (nextBtn) {
        const totalPages = Math.ceil(invoiceTotalCount / INVOICE_PAGE_SIZE);
        nextBtn.disabled = invoiceCurrentPage >= totalPages;
    }
    
    // UPDATE SORT HEADERS: sort sekarang bekerja di semua halaman
    // (data sudah ada di memory setelah filter diterapkan), jadi tidak
    // perlu lagi dikunci di halaman > 1.
    const sortHeaders = ['th-status', 'th-tanggal', 'th-total'];
    sortHeaders.forEach(headerId => {
        const header = document.getElementById(headerId);
        if (header) {
            header.style.pointerEvents = 'auto';
        }
    });
}

function nextInvoicePage() {
    const totalPages = Math.ceil(invoiceTotalCount / INVOICE_PAGE_SIZE);
    if (invoiceCurrentPage < totalPages) {
        loadInvoicesInDashboard(invoiceCurrentPage + 1);
    }
}

function previousInvoicePage() {
    if (invoiceCurrentPage > 1) {
        loadInvoicesInDashboard(invoiceCurrentPage - 1);
    }
}




// ========================================
// MONTH-FIRST FILTER LOGIC
// ========================================

// Disable all filter dropdowns except month
function disableFiltersExceptMonth() {
    const dropdownsToDisable = [
        'statusDropdown',
        'kategoriDropdown', 
        'tokoDropdown',
        'tahunDropdown'
    ];
    
    dropdownsToDisable.forEach(dropdownId => {
        const dropdown = document.getElementById(dropdownId);
        if (dropdown) {
            const trigger = dropdown.querySelector('.dropdown-trigger');
            if (trigger) {
                trigger.disabled = true;
                trigger.style.opacity = '0.5';
                trigger.style.cursor = 'not-allowed';
                trigger.style.pointerEvents = 'none';
            }
        }
    });
    
    // Disable search bar until month is selected
    const filterSearch = document.getElementById('filterSearch');
    if (filterSearch) {
        filterSearch.disabled = true;
        filterSearch.style.opacity = '0.5';
        filterSearch.style.cursor = 'not-allowed';
        filterSearch.style.pointerEvents = 'none';
        filterSearch.placeholder = '📅 Pilih bulan terlebih dahulu';
    }
}

// Enable all filter dropdowns after month is selected
function enableAllFilters() {
    const dropdownsToEnable = [
        'statusDropdown',
        'kategoriDropdown',
        'tokoDropdown', 
        'tahunDropdown'
    ];
    
    dropdownsToEnable.forEach(dropdownId => {
        const dropdown = document.getElementById(dropdownId);
        if (dropdown) {
            const trigger = dropdown.querySelector('.dropdown-trigger');
            if (trigger) {
                trigger.disabled = false;
                trigger.style.opacity = '1';
                trigger.style.cursor = 'pointer';
                trigger.style.pointerEvents = 'auto';
            }
        }
    });
    
    // Enable search bar when month is selected
    const filterSearch = document.getElementById('filterSearch');
    if (filterSearch) {
        filterSearch.disabled = false;
        filterSearch.style.opacity = '1';
        filterSearch.style.cursor = 'text';
        filterSearch.style.pointerEvents = 'auto';
        filterSearch.placeholder = '🔍 Cari faktur, nomor, atau kategori...';
    }
}

// Check if month is selected and enable/disable accordingly
function checkMonthSelectionAndToggleFilters() {
    const monthInput = document.getElementById('filterMonth');
    const monthValue = monthInput ? monthInput.value : '';
    
    if (monthValue && monthValue !== '') {
        enableAllFilters();
    } else {
        disableFiltersExceptMonth();
    }
}
