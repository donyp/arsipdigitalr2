/**
 * Unified Header Component
 * Provides consistent top header across all pages
 * Features: Greeting, Date/Time, Search, Action buttons
 */

function createUnifiedHeader(options = {}) {
    const {
        showSearch = true,
        showRefresh = false,
        showDarkMode = true,
        showMaintenance = true,
        showLogout = true,
        customButtons = [],
        searchPlaceholder = 'Search...'
    } = options;

    // Create header container
    const header = document.createElement('div');
    header.id = 'unified-header';
    header.className = 'unified-header';
    
    const headerHTML = `
        <div class="unified-header-content">
            <!-- Left: Greeting Section -->
            <div class="header-left">
                <div class="greeting-section">
                    <h2 class="greeting-text">
                        <span class="greeting-prefix">Selamat</span>&nbsp;<span class="greeting-time">pagi</span>,&nbsp;<span class="user-name" data-user-name>User</span>
                    </h2>
                    <p class="greeting-subtitle" id="header-date-role"></p>
                </div>
            </div>

            <!-- Center: Search Bar -->
            ${showSearch ? `
            <div class="header-center">
                <div class="search-box">
                    <i class="fas fa-search"></i>
                    <input 
                        type="text" 
                        class="search-input" 
                        placeholder="${searchPlaceholder}"
                        id="header-search"
                    >
                    <kbd class="search-hint">⌘K</kbd>
                </div>
            </div>
            ` : ''}

            <!-- Right: Action Buttons -->
            <div class="header-right">
                ${showRefresh ? `
                <button class="header-btn refresh-btn" title="Refresh page" onclick="location.reload()">
                    <i class="fas fa-sync-alt"></i>
                </button>
                ` : ''}
                
                ${showDarkMode ? `
                <button class="header-btn dark-mode-btn" id="header-dark-toggle" title="Toggle dark/light mode">
                    <i class="fas fa-moon"></i>
                </button>
                ` : ''}

                <button class="header-btn" id="header-marketing-logout-btn" title="Logout" onclick="typeof logout === 'function' && logout()" style="display: none;">
                    <i class="fas fa-sign-out-alt"></i>
                </button>

                ${showMaintenance ? `
                <button class="header-btn maintenance-btn" id="header-maintenance-btn" title="Maintenance Mode" onclick="goToMaintenance()" style="display: none;">
                    <i class="fas fa-tools"></i>
                </button>
                ` : ''}
                
                ${customButtons.map((btn, idx) => `
                <button 
                    class="header-btn custom-btn" 
                    id="custom-btn-${idx}"
                    title="${btn.title}"
                    onclick="${btn.onclick}"
                >
                    <i class="${btn.icon}"></i>
                </button>
                `).join('')}

                <div class="header-profile-wrap" id="header-profile-wrap" style="display: none;">
                    <button type="button" class="header-profile-pill" id="header-profile-pill" title="Profil Saya">
                        <div class="header-profile-avatar" id="header-profile-avatar">U</div>
                        <div class="header-profile-info">
                            <span class="header-profile-name" id="header-profile-name">User</span>
                            <span class="header-profile-role" id="header-profile-role">-</span>
                        </div>
                    </button>
                    <div class="header-profile-dropdown" id="header-profile-dropdown">
                        <div class="header-profile-dd-head">
                            <div class="header-profile-dd-name" id="header-profile-dd-name">User</div>
                            <div class="header-profile-dd-sub" id="header-profile-dd-sub">-</div>
                        </div>
                        <button type="button" class="header-profile-dd-item" id="header-open-profile-modal-btn">
                            <i class="fas fa-user-cog" style="width: 16px; opacity: 0.85;"></i>
                            <span>Profil</span>
                        </button>
                        <button type="button" class="header-profile-dd-item" id="header-open-sessions-modal-btn">
                            <i class="fas fa-laptop-house" style="width: 16px; opacity: 0.85;"></i>
                            <span>Perangkat &amp; Sesi Aktif</span>
                        </button>
                        <button type="button" class="header-profile-dd-item" id="header-dd-logout-btn" style="display: none; color: #f87171;">
                            <i class="fas fa-sign-out-alt" style="width: 16px; opacity: 0.9;"></i>
                            <span>Logout</span>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `;

    header.innerHTML = headerHTML;
    return header;
}

/**
 * Pastikan CSS header tersedia di dokumen ini.
 *
 * Saat navigasi SPA dari halaman yang TIDAK memuat unified-header.css
 * (mis. /support/admin), router hanya menyuntik unified-header.js.
 * Tanpa CSS, elemen #unified-header tetap dibuat tetapi tampil tanpa
 * style (posisi static, teks menyatu dengan latar) sehingga area header
 * terlihat kosong. Muat CSS-nya di sini agar header selalu benar.
 */
function ensureUnifiedHeaderStyles() {
    const sudahAda = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
        .some((link) => (link.getAttribute('href') || '').includes('unified-header.css'));

    if (sudahAda) return;

    if (!document.getElementById('unified-swal-toast-style')) {
        const st = document.createElement('style');
        st.id = 'unified-swal-toast-style';
        st.textContent = `
            .swal2-container .swal2-popup.swal2-toast {
                border-radius:16px !important; padding:12px 16px !important;
                background:#ffffff !important; color:#0f172a !important;
                border:1px solid rgba(59,130,246,0.18) !important;
                box-shadow:0 18px 42px rgba(15,23,42,0.14) !important;
                font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif !important;
            }
            html[data-dark-mode="true"] .swal2-container .swal2-popup.swal2-toast {
                background:#151b2e !important; color:#f8fafc !important;
                border-color:rgba(148,163,184,0.22) !important;
                box-shadow:0 20px 50px rgba(0,0,0,0.55) !important;
            }
            .swal2-container .swal2-popup.swal2-toast .swal2-title { font-size:13.5px !important; font-weight:600 !important; color:inherit !important; }
            .swal2-container .swal2-popup.swal2-toast.swal2-icon-success { border-left:3px solid #10b981 !important; }
            .swal2-container .swal2-popup.swal2-toast.swal2-icon-error { border-left:3px solid #ef4444 !important; }
            .swal2-container .swal2-popup.swal2-toast.swal2-icon-warning { border-left:3px solid #f59e0b !important; }
            .swal2-container .swal2-popup.swal2-toast.swal2-icon-info { border-left:3px solid #6366f1 !important; }
            @keyframes unifiedToastSlideIn {
                from { opacity:0; transform:translate3d(56px,0,0) scale(0.98); }
                to { opacity:1; transform:translate3d(0,0,0) scale(1); }
            }
            @keyframes unifiedToastSlideOut {
                from { opacity:1; transform:translate3d(0,0,0) scale(1); }
                to { opacity:0; transform:translate3d(56px,0,0) scale(0.98); }
            }
            body .swal2-container .swal2-popup.swal2-toast.swal2-show { animation:unifiedToastSlideIn 0.3s cubic-bezier(0.16,1,0.3,1) forwards !important; }
            body .swal2-container .swal2-popup.swal2-toast.swal2-hide { animation:unifiedToastSlideOut 0.24s cubic-bezier(0.4,0,1,1) forwards !important; }
            .swal2-container .swal2-popup.swal2-toast { overflow:hidden !important; }
            .swal2-container .swal2-popup.swal2-toast .swal2-timer-progress-bar-container { height:3px !important; background:rgba(148,163,184,0.14) !important; }
            .swal2-container .swal2-popup.swal2-toast .swal2-timer-progress-bar { height:3px !important; background:#6366f1 !important; }
            .swal2-container .swal2-popup.swal2-toast.swal2-icon-success .swal2-timer-progress-bar { background:#10b981 !important; }
            .swal2-container .swal2-popup.swal2-toast.swal2-icon-error .swal2-timer-progress-bar { background:#ef4444 !important; }
            .swal2-container .swal2-popup.swal2-toast.swal2-icon-warning .swal2-timer-progress-bar { background:#f59e0b !important; }
        `;
        document.head.appendChild(st);
    }

    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/css/unified-header.css?v=20261218_03';
    link.setAttribute('data-unified-header-style', 'true');
    document.head.appendChild(link);
}

function initializeUnifiedHeader(options = {}) {
    ensureUnifiedHeaderStyles();

    // Hindari timer ganda: kalau header di-inisialisasi ulang (mis. saat
    // navigasi SPA), timer tanggal/jam sebelumnya harus dihentikan.
    if (window._unifiedHeaderTimer) {
        clearInterval(window._unifiedHeaderTimer);
        window._unifiedHeaderTimer = null;
    }
    // Buang header lama (kalau ada) supaya tidak ada dua header
    const existingHeader = document.getElementById('unified-header');
    if (existingHeader) {
        existingHeader.remove();
    }

    const header = createUnifiedHeader(options);
    
    // Insert at the very top of body (before everything)
    const appDiv = document.querySelector('#app');
    if (appDiv && appDiv.parentNode) {
        // Insert before #app
        appDiv.parentNode.insertBefore(header, appDiv);
        console.log('[UNIFIED-HEADER] Inserted before #app');
    } else {
        // Fallback: insert at top of body
        document.body.insertBefore(header, document.body.firstChild);
        console.log('[UNIFIED-HEADER] Inserted at top of body (fallback)');
    }

    // Remove blur when page finishes loading
    const removeBlur = () => {
        const headerEl = document.getElementById('unified-header');
        if (headerEl) {
            headerEl.style.filter = 'blur(0px)';
            headerEl.classList.remove('loading');
            headerEl.classList.add('loaded');
        }
    };

    if (document.readyState === 'complete') {
        removeBlur();
    } else {
        window.addEventListener('load', removeBlur);
    }

    // Initialize dynamic features
    updateDateTime();
    window._unifiedHeaderTimer = setInterval(updateDateTime, 1000);
    
    // Dark mode toggle
    const darkToggle = document.getElementById('header-dark-toggle');
    if (darkToggle) {
        darkToggle.addEventListener('click', toggleDarkMode);
        updateDarkModeIcon();
    }

    // Search functionality
    const searchInput = document.getElementById('header-search');
    if (searchInput) {
        // Keyboard shortcut Cmd+K or Ctrl+K
        document.addEventListener('keydown', (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
                e.preventDefault();
                searchInput.focus();
            }
        });

        searchInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                performSearch(searchInput.value);
            }
        });
    }

    // Load user greeting
    loadUserGreeting();

    // Initialize header profile pill + dropdown + modal (for moderator & super_admin)
    if (typeof initHeaderProfileWidget === 'function') {
        initHeaderProfileWidget();
    }
}

function updateDateTime() {
    const now = new Date();
    
    // Format date
    const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
    const dateStr = now.toLocaleDateString('id-ID', options);
    const dateEl = document.getElementById('header-date');
    if (dateEl) dateEl.textContent = dateStr;
    
    // Format time
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const timeStr = `${hours}:${minutes}`;
    const timeEl = document.getElementById('header-time');
    if (timeEl) timeEl.textContent = timeStr;
    
    // Update greeting
    updateGreeting(now.getHours());
    updateDateRoleSubtitle(now);
}

function formatRoleLabel(rawRole) {
    if (!rawRole) return '';
    const map = {
        super_admin: 'Super Admin',
        moderator: 'Developer',
        developer: 'Developer',
        admin_anka: 'Admin ANKA',
        it_support: 'IT Support',
        marketing: 'Marketing',
        admin_zona: 'Admin Zona',
        admin: 'Admin',
        customer: 'Customer'
    };
    const key = String(rawRole).trim().toLowerCase();
    if (map[key]) return map[key];
    return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function getCurrentUserRole() {
    try {
        if (window.currentUser && window.currentUser.role) {
            return formatRoleLabel(window.currentUser.role);
        }
    } catch (e) {}
    try {
        const userObj = localStorage.getItem('user');
        if (userObj) {
            const parsed = JSON.parse(userObj);
            if (parsed && parsed.role) return formatRoleLabel(parsed.role);
        }
    } catch (e) {}
    return '';
}

const DEVELOPER_ROLE_SVG = (size = 12) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="square" stroke-linejoin="miter" style="display:inline-block;vertical-align:-0.15em;flex-shrink:0;" aria-hidden="true"><polyline points="8 7 3 12 8 17"/><polyline points="16 7 21 12 16 17"/><line x1="14" y1="4" x2="10" y2="20"/></svg>`;

function isDeveloperRole(rawRole) {
    const k = String(rawRole || '').trim().toLowerCase();
    return k === 'developer' || k === 'moderator';
}

function formatRoleHtml(rawRole, size = 12) {
    const label = formatRoleLabel(rawRole);
    if (!label) return '';
    if (isDeveloperRole(rawRole)) {
        return `<span style="display:inline-flex;align-items:center;gap:4px;"><span>${label}</span>${DEVELOPER_ROLE_SVG(size)}</span>`;
    }
    return label;
}

function updateDateRoleSubtitle(now = new Date()) {
    const el = document.getElementById('header-date-role');
    if (!el) return;
    const dateStr = now.toLocaleDateString('id-ID', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
    });
    const rawRole = (window.currentUser && window.currentUser.role) || (() => {
        try { return JSON.parse(localStorage.getItem('user') || '{}').role || ''; } catch (_) { return ''; }
    })();
    const roleHtml = formatRoleHtml(rawRole, 12);
    el.innerHTML = roleHtml ? `${dateStr} · ${roleHtml}` : dateStr;
}

function updateGreeting(hours) {
    const timeEl = document.querySelector('.greeting-time');
    const prefixEl = document.querySelector('.greeting-prefix');
    
    if (!timeEl || !prefixEl) return;
    
    let greeting = 'pagi';
    if (hours >= 12 && hours < 15) {
        greeting = 'siang';
    } else if (hours >= 15 && hours < 19) {
        greeting = 'sore';
    } else if (hours >= 19 || hours < 5) {
        greeting = 'malam';
    }
    
    timeEl.textContent = greeting;
    prefixEl.textContent = 'Selamat';
}

function loadUserGreeting() {
    try {
        updateDateRoleSubtitle(new Date());
        // Set user name in unified header (both .user-name span and dashboard greeting)
        const userEl = document.querySelector('.user-name');
        const dashboardUserEl = document.getElementById('dashboard-user-greeting');
        if (!userEl && !dashboardUserEl) {
            console.log('[loadUserGreeting] No greeting element found');
            return;
        }
        
        // Try to get from localStorage
        let userName = 'User';

        // Prefer live currentUser (from auth.js) which has the real name
        try {
            if (window.currentUser && (window.currentUser.name || window.currentUser.username) && userName === 'User') {
                const cu = window.currentUser;
                if (cu.name && cu.name !== cu.role && cu.name !== 'moderator' && cu.name !== 'super_admin') {
                    userName = cu.name;
                } else if (cu.username && cu.username !== 'moderator' && cu.username !== 'super_admin' && !cu.username.startsWith('admin')) {
                    userName = cu.username;
                } else if (cu.name) {
                    userName = cu.name;
                } else if (cu.username) {
                    userName = cu.username;
                }
                console.log('[loadUserGreeting] Using window.currentUser name:', userName);
            }
        } catch (e) {}

        // First try user_name (simple string)
        const userNameDirect = localStorage.getItem('user_name');
        if (userNameDirect && userName === 'User') {
            console.log('[loadUserGreeting] Using user_name:', userNameDirect);
            userName = userNameDirect;
        }
        // Then try user object (JSON)
        if (userName === 'User') {
            const userObj = localStorage.getItem('user');
            console.log('[loadUserGreeting] user object:', userObj ? userObj.substring(0, 100) : 'NOT FOUND');
            if (userObj) {
                try {
                    const parsed = JSON.parse(userObj);
                    console.log('[loadUserGreeting] parsed user:', parsed);
                    console.log('[loadUserGreeting] parsed.username:', parsed.username);
                    console.log('[loadUserGreeting] parsed.role:', parsed.role);
                    
                    // Use name field (real name) first, not username (login name)
                    // name = "Andi", "Arif", "Doni" (real names)
                    // username = "adminandi", "adminarif", "moderator" (login usernames)
                    // email = "andi@example.com", "arif@example.com"
                    if (parsed.name && parsed.name !== parsed.role && parsed.name !== 'moderator' && parsed.name !== 'super_admin') {
                        userName = parsed.name;
                        console.log('[loadUserGreeting] Using name from user object:', userName);
                    } else if (parsed.email && !parsed.email.includes('@')) {
                        // If email looks like a name (doesn't have @), use it
                        userName = parsed.email;
                        console.log('[loadUserGreeting] Using email as name:', userName);
                    } else if (parsed.username && parsed.username !== 'moderator' && parsed.username !== 'super_admin' && !parsed.username.startsWith('admin')) {
                        // Only use username if it's NOT a role/admin prefix
                        userName = parsed.username;
                        console.log('[loadUserGreeting] Using username:', userName);
                    } else if (parsed.email && parsed.email.includes('@')) {
                        // Use email prefix (before @) as last resort
                        userName = parsed.email.split('@')[0];
                        console.log('[loadUserGreeting] Using email prefix as name:', userName);
                    } else {
                        userName = 'User';
                        console.log('[loadUserGreeting] Using default User');
                    }
                } catch (e) {
                    console.warn('Could not parse user object:', e);
                }
            }
        }
        
        // Try sessionStorage as fallback
        if (userName === 'User') {
            const sessionUserName = sessionStorage.getItem('user_name');
            if (sessionUserName) {
                console.log('[loadUserGreeting] Using sessionStorage user_name:', sessionUserName);
                userName = sessionUserName;
            }
        }
        
        console.log('[loadUserGreeting] Setting greeting to:', userName);
        if (userEl) {
            userEl.textContent = userName;
        }
        if (dashboardUserEl) {
            dashboardUserEl.textContent = userName;
        }
        console.log('[loadUserGreeting] ✅ Greeting updated');
        
        // Retry after 500ms if still default (in case localStorage not ready yet)
        if (userName === 'User') {
            setTimeout(() => {
                loadUserGreeting();
            }, 500);
        }
    } catch (err) {
        console.warn('Could not load user greeting:', err);
    }
}

function updateDarkModeIcon() {
    const btn = document.getElementById('header-dark-toggle');
    if (!btn) return;
    
    const isDark = localStorage.getItem('dark_mode_enabled') === 'true';
    const icon = btn.querySelector('i');
    icon.className = isDark ? 'fas fa-sun' : 'fas fa-moon';
}

function toggleDarkMode() {
    const isDark = localStorage.getItem('dark_mode_enabled') === 'true';
    localStorage.setItem('dark_mode_enabled', isDark ? 'false' : 'true');
    
    // Update data-dark-mode attribute immediately
    const newDarkState = isDark ? 'false' : 'true';
    document.documentElement.setAttribute('data-dark-mode', newDarkState);
    
    // Trigger dark mode change
    if (typeof applyDarkModeInlineStyles === 'function') {
        applyDarkModeInlineStyles(!isDark);
    }
    
    // Update calendar icon colors by removing inline fill and letting CSS handle it
    updateCalendarIconsForDarkMode(!isDark);
    updateDarkModeIcon();
}

function updateCalendarIconsForDarkMode(isDark) {
    const calendarIcons = document.querySelectorAll('.empty-state-icon svg path');
    calendarIcons.forEach(path => {
        path.removeAttribute('fill');
    });
}

function performSearch(query) {
    if (!query.trim()) return;
    
    // Dispatch custom search event
    window.dispatchEvent(new CustomEvent('headerSearch', { detail: { query } }));
    
    console.log('Search for:', query);
    // Can be overridden per-page
}

function goToMaintenance() {
    // Check user role from multiple sources
    let userRole = null;
    let debugInfo = {};
    
    // Try 1: Get from global currentUser (primary - used by auth.js)
    if (typeof currentUser !== 'undefined' && currentUser && currentUser.role) {
        userRole = currentUser.role;
        debugInfo.currentUserRole = currentUser.role;
        debugInfo.method = 'currentUser global';
    }
    
    // Try 2: Get from user object in localStorage
    if (!userRole) {
        try {
            const userObj = localStorage.getItem('user');
            if (userObj) {
                const user = JSON.parse(userObj);
                userRole = user.role;
                debugInfo.localStorageUserRole = user.role;
                debugInfo.method = 'localStorage user object';
            }
        } catch (err) {
            console.error('Error parsing user object:', err);
            debugInfo.userObjError = err.message;
        }
    }
    
    // Try 3: Get from individual role keys
    if (!userRole) {
        const userRole1 = localStorage.getItem('userRole');
        const userRole2 = localStorage.getItem('user_role');
        userRole = userRole1 || userRole2;
        if (userRole) {
            debugInfo.method = 'localStorage userRole keys';
            debugInfo.foundKey = userRole1 ? 'userRole' : 'user_role';
        }
    }
    
    // Try 4: Get from session storage
    if (!userRole) {
        const sessionRole = sessionStorage.getItem('userRole');
        userRole = sessionRole;
        if (userRole) {
            debugInfo.method = 'sessionStorage';
        }
    }
    
    // Try 5: Decode from JWT token
    if (!userRole) {
        try {
            const token = localStorage.getItem('token');
            if (token) {
                const parts = token.split('.');
                if (parts.length === 3) {
                    const payload = JSON.parse(atob(parts[1]));
                    userRole = payload.role;
                    debugInfo.tokenRole = payload.role;
                    debugInfo.method = 'JWT token';
                }
            }
        } catch (err) {
            console.error('Error decoding token:', err);
            debugInfo.tokenError = err.message;
        }
    }
    
    console.log('[Maintenance] Debug Info:', debugInfo);
    console.log('[Maintenance] Current user role:', userRole);
    console.log('[Maintenance] currentUser global:', typeof currentUser !== 'undefined' ? currentUser : 'undefined');
    
    // Maintenance mode: strictly Developer only
    const allowedRoles = ['moderator', 'developer'];
    if (!userRole || !allowedRoles.includes(userRole)) {
        // Show styled alert with debug info
        showMaintenanceAccessDenied(userRole, debugInfo);
        return;
    }
    
    // Navigate to maintenance dashboard
    window.location.href = '/manage/maintenance.html';
}

function showMaintenanceAccessDenied(userRole, debugInfo) {
    // Create a styled notification using SweetAlert2 if available, else fallback
    const message = `Role "${userRole || 'Unknown'}" tidak memiliki akses ke Mode Perbaikan. Hanya admin dan moderator yang dapat mengakses.`;
    
    if (typeof Swal !== 'undefined') {
        Swal.fire({
            icon: 'warning',
            title: 'Akses Ditolak',
            text: message,
            footer: `Method: ${debugInfo.method || 'unknown'}`,
            confirmButtonText: 'OK',
            confirmButtonColor: '#667eea'
        });
    } else {
        // Fallback to console log + toast if available
        console.warn('[Maintenance] Access denied for role:', userRole);
        console.warn('[Maintenance] Debug info:', debugInfo);
        if (typeof showToast === 'function') {
            showToast(message, 'error');
        } else {
            alert(message);
        }
    }
}

// Auto-initialize if DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        // Only init if not already present AND not on admin zona dashboard
        const isAdminZonaDashboard = window.location.pathname === '/dashboard-admin-zona' || 
                                     document.body.className.includes('admin-zona-dashboard');
        if (!document.getElementById('unified-header') && !isAdminZonaDashboard) {
            initializeUnifiedHeader();
        }
        
        // Listen for dark mode changes to update header immediately
        const observer = new MutationObserver((mutations) => {
            mutations.forEach((mutation) => {
                if (mutation.attributeName === 'data-dark-mode') {
                    const header = document.getElementById('unified-header');
                    if (header) {
                        header.style.transition = 'background-color 0.15s ease, border-color 0.15s ease';
                    }
                }
            });
        });
        
        observer.observe(document.documentElement, { attributes: true });
    });
} else {
    // Only init if not already present AND not on admin zona dashboard
    const isAdminZonaDashboard = window.location.pathname === '/dashboard-admin-zona' || 
                                 document.body.className.includes('admin-zona-dashboard');
    if (!document.getElementById('unified-header') && !isAdminZonaDashboard) {
        initializeUnifiedHeader();
    }
    
    // Listen for dark mode changes
    const observer = new MutationObserver((mutations) => {
        mutations.forEach((mutation) => {
            if (mutation.attributeName === 'data-dark-mode') {
                const header = document.getElementById('unified-header');
                if (header) {
                    header.style.transition = 'background-color 0.15s ease, border-color 0.15s ease';
                }
            }
        });
    });
    
    observer.observe(document.documentElement, { attributes: true });
}

// Bfcache: saat kembali dari halaman lain, browser bisa memulihkan shell
// tanpa header (header dihapus oleh SPA router). Pastikan header dibuat lagi.
window.addEventListener('pageshow', function (event) {
    if (!event.persisted) return;
    if (document.getElementById('unified-header')) return;
    if (!document.querySelector('#app')) return;

    const isAdminZonaDashboard = window.location.pathname === '/dashboard-admin-zona' ||
                                 (document.body && document.body.className.includes('admin-zona-dashboard'));
    if (isAdminZonaDashboard) return;

    if (typeof initializeUnifiedHeader === 'function') {
        initializeUnifiedHeader();
        const app = document.getElementById('app');
        if (app) app.style.setProperty('padding-top', '0px', 'important');
    }
});

// HEADER PROFILE PILL + DROPDOWN + VIEW PROFILE MODAL (MODERATOR & SUPER ADMIN)
function initHeaderProfileWidget() {
    const wrap = document.getElementById('header-profile-wrap');
    const pill = document.getElementById('header-profile-pill');
    const dropdown = document.getElementById('header-profile-dropdown');
    const openModalBtn = document.getElementById('header-open-profile-modal-btn');
    if (!wrap || !pill || !dropdown) return;

    function readLocalUser() {
        try {
            if (window.currentUser && window.currentUser.role) return window.currentUser;
            const raw = localStorage.getItem('user') || localStorage.getItem('user_info');
            return raw ? JSON.parse(raw) : null;
        } catch (_) {
            return null;
        }
    }

    function applyUserToHeader(user) {
        if (!user) return;
        const role = String(user.role || '').toLowerCase();
        if (role === 'marketing' || role === 'admin_zona') {
            document.body.classList.add('no-sidebar-layout');
        } else {
            document.body.classList.remove('no-sidebar-layout');
        }

        const maintBtn = document.getElementById('header-maintenance-btn');
        if (maintBtn) {
            maintBtn.style.display = (role === 'developer' || role === 'moderator') ? 'inline-flex' : 'none';
        }

        const mktLogoutBtn = document.getElementById('header-marketing-logout-btn');
        if (mktLogoutBtn) {
            mktLogoutBtn.style.display = 'none';
        }

        const ddLogoutBtn = document.getElementById('header-dd-logout-btn');
        if (ddLogoutBtn) {
            const noSidebar = (role === 'marketing' || role === 'admin_zona');
            ddLogoutBtn.style.display = noSidebar ? 'flex' : 'none';
        }

        const annBtn = document.getElementById('announcementManageBtn');
        if (annBtn && role === 'marketing') {
            annBtn.style.display = 'none';
        }

        // Khusus akun super_admin, role setara moderator, dan role tanpa sidebar
        const privilegedRoles = ['super_admin', 'moderator', 'developer', 'admin_anka', 'it_support', 'marketing', 'admin_zona'];
        if (!privilegedRoles.includes(role)) {
            wrap.style.display = 'none';
            return;
        }
        wrap.style.display = 'inline-flex';

        const displayName = user.name || user.username || 'User';
        const shortName = displayName.split(/\s+/)[0] || displayName;
        const roleLabel = formatRoleLabel(role);
        const initial = displayName.charAt(0).toUpperCase();

        const nameEl = document.getElementById('header-profile-name');
        const roleEl = document.getElementById('header-profile-role');
        const ddNameEl = document.getElementById('header-profile-dd-name');
        const ddSubEl = document.getElementById('header-profile-dd-sub');
        const avatarEl = document.getElementById('header-profile-avatar');

        if (nameEl) nameEl.textContent = shortName;
        if (roleEl) roleEl.innerHTML = formatRoleHtml(role, 11);
        if (ddNameEl) ddNameEl.textContent = displayName;
        if (ddSubEl) {
            const rHtml = formatRoleHtml(role, 11);
            ddSubEl.innerHTML = user.zona_id ? `${rHtml} · Zona ${user.zona_id}` : rHtml;
        }
        if (avatarEl) {
            if (user.avatar && user.avatar !== 'null' && user.avatar !== 'undefined') {
                const img = document.createElement('img');
                img.src = user.avatar;
                img.alt = '';
                img.onerror = () => { avatarEl.textContent = initial; };
                avatarEl.innerHTML = '';
                avatarEl.appendChild(img);
            } else {
                avatarEl.textContent = initial;
            }
        }
    }

    const initialUser = readLocalUser();
    applyUserToHeader(initialUser);

    // Refresh latest avatar & name from /api/auth/me once per page load
    const token = localStorage.getItem('jwt_token') || localStorage.getItem('token');
    if (token) {
        fetch('/api/auth/me', { headers: { 'Authorization': `Bearer ${token}` } })
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
                const u = data && (data.user || data);
                if (u && u.role) {
                    window._unifiedProfileUser = u;
                    try {
                        const existing = JSON.parse(localStorage.getItem('user') || '{}');
                        localStorage.setItem('user', JSON.stringify(Object.assign(existing, u)));
                    } catch (_) {}
                    applyUserToHeader(u);
                }
            })
            .catch(() => {});
    }

    function setDropdownState(dd, p, shouldOpen) {
        if (!dd) return;
        if (dd._ddAnim) {
            try { dd._ddAnim.cancel(); } catch (_) {}
            dd._ddAnim = null;
        }
        if (shouldOpen) {
            dd.classList.add('open');
            if (p) p.classList.add('open');
            dd.style.display = 'block';
            if (typeof dd.animate === 'function') {
                dd._ddAnim = dd.animate(
                    [
                        { opacity: 0, transform: 'translateY(-10px) scale(0.94)' },
                        { opacity: 1, transform: 'translateY(0) scale(1)' }
                    ],
                    { duration: 220, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'both' }
                );
            }
        } else {
            if (!dd.classList.contains('open') && dd.style.display === 'none') return;
            dd.classList.remove('open');
            if (p) p.classList.remove('open');
            if (typeof dd.animate === 'function') {
                dd._ddAnim = dd.animate(
                    [
                        { opacity: 1, transform: 'translateY(0) scale(1)' },
                        { opacity: 0, transform: 'translateY(-8px) scale(0.95)' }
                    ],
                    { duration: 160, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'both' }
                );
                dd._ddAnim.onfinish = () => {
                    if (!dd.classList.contains('open')) {
                        dd.style.display = 'none';
                    }
                    dd._ddAnim = null;
                };
            } else {
                dd.style.display = 'none';
            }
        }
    }

    pill.addEventListener('click', (e) => {
        e.stopPropagation();
        setDropdownState(dropdown, pill, !dropdown.classList.contains('open'));
    });

    if (!window._headerProfileDocClickBound) {
        window._headerProfileDocClickBound = true;
        document.addEventListener('click', (e) => {
            const w = document.getElementById('header-profile-wrap');
            const dd = document.getElementById('header-profile-dropdown');
            const p = document.getElementById('header-profile-pill');
            if (w && dd && !w.contains(e.target) && dd.classList.contains('open')) {
                setDropdownState(dd, p, false);
            }
        });
    }

    if (openModalBtn) {
        openModalBtn.addEventListener('click', () => {
            setDropdownState(dropdown, pill, false);
            openUnifiedProfileModal(window._unifiedProfileUser || readLocalUser(), applyUserToHeader);
        });
    }

    const openSessionsBtn = document.getElementById('header-open-sessions-modal-btn');
    if (openSessionsBtn) {
        openSessionsBtn.addEventListener('click', () => {
            setDropdownState(dropdown, pill, false);
            openActiveSessionsModal();
        });
    }

    const ddLogoutBtn = document.getElementById('header-dd-logout-btn');
    if (ddLogoutBtn) {
        ddLogoutBtn.addEventListener('click', () => {
            setDropdownState(dropdown, pill, false);
            if (typeof window.logout === 'function') {
                window.logout();
            } else {
                localStorage.removeItem('jwt_token');
                localStorage.removeItem('token');
                localStorage.removeItem('user');
                window.location.href = '/login';
            }
        });
    }

    // Cek notifikasi login perangkat baru (sekali per sesi browser / tiap 5 menit)
    if (typeof checkNewDeviceLoginAlerts === 'function') {
        checkNewDeviceLoginAlerts();
    }
}

function openUnifiedProfileModal(user, onAvatarUpdated) {
    if (!user) return;
    let overlay = document.getElementById('unified-profile-modal-overlay');
    if (overlay) overlay.remove();

    const displayName = user.name || user.username || 'User';
    const initial = displayName.charAt(0).toUpperCase();
    const roleLabel = formatRoleLabel(user.role);
    const memberSince = user.created_at
        ? new Date(user.created_at).toLocaleDateString('id-ID', { year: 'numeric', month: 'long', day: 'numeric' })
        : '-';

    overlay = document.createElement('div');
    overlay.id = 'unified-profile-modal-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:10040;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(4,8,20,0.65);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);animation:upmOverlayIn 0.18s ease-out;';

    overlay.innerHTML = `
        <style>
            @keyframes upmOverlayIn { from { opacity: 0; } to { opacity: 1; } }
            @keyframes upmCardIn { from { opacity: 0; transform: translateY(10px) scale(0.97); } to { opacity: 1; transform: translateY(0) scale(1); } }
            #upm-card {
                width: 100%;
                max-width: 472px;
                border-radius: 26px;
                overflow: hidden;
                position: relative;
                background: var(--ds-surface-card, rgba(28, 31, 42, 0.88));
                border: 1px solid var(--ds-border-subtle, rgba(255, 255, 255, 0.14));
                box-shadow: 0 28px 70px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.12);
                backdrop-filter: blur(28px) saturate(175%);
                -webkit-backdrop-filter: blur(28px) saturate(175%);
                color: var(--color-text-primary, #f4f4f5);
                font-family: Inter, sans-serif;
                animation: upmCardIn 0.22s cubic-bezier(0.16, 1, 0.3, 1);
            }
            .upm-hero {
                height: 92px;
                position: relative;
                background:
                    radial-gradient(circle at 20% 20%, rgba(59, 130, 246, 0.38), transparent 60%),
                    radial-gradient(circle at 80% 15%, rgba(99, 102, 241, 0.34), transparent 58%),
                    linear-gradient(180deg, rgba(37, 99, 235, 0.16) 0%, transparent 100%);
            }
            .upm-close-btn {
                position: absolute;
                top: 14px;
                right: 14px;
                width: 32px;
                height: 32px;
                border-radius: 50%;
                background: var(--ds-surface-pill, rgba(255, 255, 255, 0.10));
                border: 1px solid var(--ds-border-subtle, rgba(255, 255, 255, 0.14));
                color: var(--color-text-primary);
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
                font-size: 13px;
                transition: background 0.18s ease, transform 0.18s ease;
            }
            .upm-close-btn:hover {
                background: rgba(148, 163, 184, 0.22);
                transform: scale(1.06);
            }
            .upm-action-btn {
                display: inline-flex;
                align-items: center;
                gap: 6px;
                font-size: 11.5px;
                font-weight: 600;
                padding: 5px 13px;
                border-radius: 9999px;
                cursor: pointer;
                transition: transform 0.16s ease, background 0.16s ease, border-color 0.16s ease;
            }
            .upm-action-btn:hover { transform: translateY(-1px); }
            .upm-info-tile {
                padding: 12px 14px;
                border-radius: 14px;
                background: var(--ds-surface-pill, rgba(255, 255, 255, 0.04));
                border: 1px solid var(--ds-border-subtle, rgba(255, 255, 255, 0.08));
                transition: border-color 0.18s ease, background 0.18s ease;
                min-width: 0;
            }
            .upm-info-tile:hover {
                border-color: rgba(96, 165, 250, 0.30);
            }
            .upm-info-label {
                display: flex;
                align-items: center;
                gap: 6px;
                font-size: 10.5px;
                font-weight: 600;
                letter-spacing: 0.04em;
                text-transform: uppercase;
                color: var(--color-text-secondary);
                margin-bottom: 4px;
            }
            .upm-info-value {
                font-size: 13px;
                font-weight: 600;
                color: var(--color-text-primary);
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
        </style>
        <div id="upm-card">
            <div class="upm-hero">
                <button type="button" id="upm-close-btn" class="upm-close-btn" title="Tutup">
                    <i class="fas fa-times"></i>
                </button>
            </div>

            <div style="padding:0 24px 24px;text-align:center;">
                <div style="position:relative;display:inline-block;margin-top:-48px;cursor:pointer;" id="upm-avatar-trigger" title="Ganti foto profil">
                    <div id="upm-avatar-box" style="width:92px;height:92px;border-radius:50%;background:linear-gradient(135deg,#2563eb,#4f46e5);color:#fff;font-size:34px;font-weight:700;display:flex;align-items:center;justify-content:center;overflow:hidden;border:3.5px solid var(--ds-surface-card,#1e2230);box-shadow:0 12px 30px rgba(37,99,235,0.38);"></div>
                    <span style="position:absolute;right:1px;bottom:2px;width:28px;height:28px;border-radius:50%;background:linear-gradient(135deg,#3b82f6,#4f46e5);color:#fff;display:flex;align-items:center;justify-content:center;font-size:11.5px;border:2.5px solid var(--ds-surface-card,#1e2230);box-shadow:0 4px 10px rgba(0,0,0,0.3);">
                        <i class="fas fa-camera"></i>
                    </span>
                </div>
                <input type="file" id="upm-avatar-input" accept="image/png,image/jpeg,.png,.jpg,.jpeg" style="display:none;">

                <div style="display:flex;justify-content:center;gap:8px;margin:12px 0 14px;">
                    <button type="button" id="upm-change-photo-btn" class="upm-action-btn" style="background:var(--ds-surface-pill);border:1px solid var(--ds-border-control);color:var(--color-text-primary);">
                        <i class="fas fa-image" style="font-size:11px;opacity:0.85;"></i>
                        <span>Ubah Foto</span>
                    </button>
                    <button type="button" id="upm-delete-photo-btn" class="upm-action-btn" style="display:none;background:rgba(239,68,68,0.12);border:1px solid rgba(248,113,113,0.28);color:#f87171;">
                        <i class="fas fa-trash-alt" style="font-size:11px;"></i>
                        <span>Hapus Foto</span>
                    </button>
                </div>

                <h3 style="margin:0 0 6px;font-size:20px;font-weight:700;letter-spacing:-0.02em;color:var(--color-text-primary);">${displayName}</h3>
                <div style="display:inline-flex;align-items:center;gap:6px;padding:4px 12px;border-radius:9999px;font-size:11.5px;font-weight:400;background:rgba(16,185,129,0.12);border:1px solid rgba(52,211,153,0.28);color:#34d399;margin-bottom:20px;">
                    <span style="width:6px;height:6px;border-radius:50%;background:#22c55e;box-shadow:0 0 6px rgba(34,197,94,0.8);"></span>
                    <span>${formatRoleHtml(user.role, 12)}</span>
                </div>

                <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;text-align:left;">
                    <div class="upm-info-tile" style="grid-column:1 / -1;">
                        <div class="upm-info-label"><i class="fas fa-envelope" style="color:#60a5fa;"></i><span>Email</span></div>
                        <div class="upm-info-value" title="${user.email || '-'}">${user.email || '-'}</div>
                    </div>
                    <div class="upm-info-tile">
                        <div class="upm-info-label"><i class="fas fa-at" style="color:#818cf8;"></i><span>Username</span></div>
                        <div class="upm-info-value" title="${user.username || '-'}">${user.username || '-'}</div>
                    </div>
                    <div class="upm-info-tile">
                        <div class="upm-info-label"><i class="fas fa-shield-alt" style="color:#34d399;"></i><span>Role</span></div>
                        <div class="upm-info-value" title="${roleLabel}">${formatRoleHtml(user.role, 12)}</div>
                    </div>
                    <div class="upm-info-tile">
                        <div class="upm-info-label"><i class="fas fa-calendar-alt" style="color:#fbbf24;"></i><span>Bergabung</span></div>
                        <div class="upm-info-value" title="${memberSince}">${memberSince}</div>
                    </div>
                </div>
            </div>
        </div>
    `;

    document.body.appendChild(overlay);

    function renderModalAvatar(avatarUrl) {
        const box = document.getElementById('upm-avatar-box');
        const delBtn = document.getElementById('upm-delete-photo-btn');
        if (!box) return;
        if (avatarUrl && avatarUrl !== 'null' && avatarUrl !== 'undefined') {
            const img = document.createElement('img');
            img.src = avatarUrl;
            img.alt = '';
            img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;';
            img.onerror = () => {
                box.textContent = initial;
                if (delBtn) delBtn.style.display = 'none';
            };
            box.innerHTML = '';
            box.appendChild(img);
            if (delBtn) delBtn.style.display = 'inline-block';
        } else {
            box.textContent = initial;
            if (delBtn) delBtn.style.display = 'none';
        }
    }

    renderModalAvatar(user.avatar);

    const closeModal = () => { if (overlay.parentNode) overlay.remove(); };
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeModal(); });
    document.getElementById('upm-close-btn').addEventListener('click', closeModal);

    const fileInput = document.getElementById('upm-avatar-input');
    document.getElementById('upm-avatar-trigger').addEventListener('click', () => fileInput.click());
    document.getElementById('upm-change-photo-btn').addEventListener('click', () => fileInput.click());

    const showNotice = (msg, isErr) => {
        if (typeof toastr !== 'undefined') {
            isErr ? toastr.error(msg) : toastr.success(msg);
        } else if (typeof Swal !== 'undefined') {
            Swal.fire({ icon: isErr ? 'error' : 'success', title: isErr ? 'Perhatian' : 'Berhasil', text: msg, timer: 2000, showConfirmButton: false });
        } else {
            alert(msg);
        }
    };

    fileInput.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const allowedTypes = ['image/png', 'image/jpeg', 'image/jpg'];
        const isAllowedExt = /\.(png|jpe?g)$/i.test(file.name || '');
        if (!allowedTypes.includes((file.type || '').toLowerCase()) && !isAllowedExt) {
            showNotice('Format foto hanya mendukung PNG atau JPG.', true);
            fileInput.value = '';
            return;
        }
        if (file.size > 2 * 1024 * 1024) {
            showNotice('Ukuran foto maksimal 2 MB.', true);
            fileInput.value = '';
            return;
        }
        const reader = new FileReader();
        reader.onload = (ev) => {
            openUnifiedAvatarCropper(ev.target.result, (newAvatarUrl) => {
                user.avatar = newAvatarUrl;
                window._unifiedProfileUser = user;
                try {
                    const saved = JSON.parse(localStorage.getItem('user') || '{}');
                    saved.avatar = newAvatarUrl;
                    localStorage.setItem('user', JSON.stringify(saved));
                } catch (_) {}
                renderModalAvatar(newAvatarUrl);
                if (typeof onAvatarUpdated === 'function') onAvatarUpdated(user);
                showNotice('Foto profil berhasil diperbarui', false);
            }, (errMsg) => showNotice(errMsg, true));
        };
        reader.readAsDataURL(file);
        fileInput.value = '';
    });

    document.getElementById('upm-delete-photo-btn').addEventListener('click', async () => {
        const btn = document.getElementById('upm-delete-photo-btn');
        btn.disabled = true;
        btn.textContent = 'Menghapus...';
        try {
            const token = localStorage.getItem('jwt_token') || localStorage.getItem('token');
            const res = await fetch('/api/profile/avatar', {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Gagal menghapus foto profil');
            user.avatar = null;
            window._unifiedProfileUser = user;
            try {
                const saved = JSON.parse(localStorage.getItem('user') || '{}');
                saved.avatar = null;
                localStorage.setItem('user', JSON.stringify(saved));
            } catch (_) {}
            renderModalAvatar(null);
            if (typeof onAvatarUpdated === 'function') onAvatarUpdated(user);
            showNotice('Foto profil dihapus, kembali ke inisial', false);
        } catch (err) {
            showNotice(err.message, true);
        } finally {
            btn.disabled = false;
            btn.textContent = 'Hapus Foto';
        }
    });
}

function openUnifiedAvatarCropper(dataUrl, onSuccess, onError) {
    const existing = document.getElementById('unified-avatar-crop-overlay');
    if (existing) existing.remove();

    const cropOverlay = document.createElement('div');
    cropOverlay.id = 'unified-avatar-crop-overlay';
    cropOverlay.style.cssText = 'position:fixed;inset:0;z-index:10060;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(4,8,20,0.75);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);';
    cropOverlay.innerHTML = `
        <div style="width:100%;max-width:380px;border-radius:22px;padding:22px;background:var(--ds-surface-card,rgba(34,36,44,0.92));border:1px solid var(--ds-border-subtle,rgba(255,255,255,0.12));box-shadow:var(--ds-glass-shadow);color:var(--color-text-primary);font-family:Inter,sans-serif;">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
                <h3 style="margin:0;font-size:16px;font-weight:700;">Potong Foto Profil</h3>
                <button type="button" id="uac-close" style="background:var(--ds-surface-pill);border:1px solid var(--ds-border-subtle);color:var(--color-text-secondary);width:30px;height:30px;border-radius:9px;cursor:pointer;"><i class="fas fa-times"></i></button>
            </div>
            <p style="margin:0 0 14px;font-size:12px;color:var(--color-text-secondary);">Geser foto dan atur zoom untuk memposisikan wajah.</p>
            <div style="display:flex;justify-content:center;margin-bottom:14px;">
                <div id="uac-viewport" style="width:240px;height:240px;border-radius:50%;overflow:hidden;border:2px solid rgba(96,165,250,0.55);cursor:grab;touch-action:none;background:rgba(0,0,0,0.25);">
                    <canvas id="uac-canvas" width="240" height="240" style="display:block;"></canvas>
                </div>
            </div>
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:18px;">
                <i class="fas fa-search-minus" style="font-size:12px;color:var(--color-text-secondary);"></i>
                <input type="range" id="uac-zoom" min="1" max="3" step="0.02" value="1" style="flex:1;accent-color:#3b82f6;cursor:pointer;">
                <i class="fas fa-search-plus" style="font-size:12px;color:var(--color-text-secondary);"></i>
            </div>
            <div style="display:flex;gap:10px;">
                <button type="button" id="uac-cancel" style="flex:1;height:40px;border-radius:11px;background:var(--ds-surface-pill);border:1px solid var(--ds-border-control);color:var(--color-text-primary);font-size:13px;font-weight:600;cursor:pointer;">Batal</button>
                <button type="button" id="uac-save" style="flex:1;height:40px;border-radius:11px;background:linear-gradient(135deg,#2563eb,#4f46e5);border:1px solid rgba(255,255,255,0.2);color:#fff;font-size:13px;font-weight:600;cursor:pointer;">Simpan Foto</button>
            </div>
        </div>
    `;
    document.body.appendChild(cropOverlay);

    let imgObj = null, zoom = 1, offX = 0, offY = 0, dragging = false, sx = 0, sy = 0;
    const canvas = document.getElementById('uac-canvas');
    const viewport = document.getElementById('uac-viewport');

    function draw() {
        if (!imgObj) return;
        const ctx = canvas.getContext('2d');
        const size = canvas.width;
        ctx.clearRect(0, 0, size, size);
        const baseScale = Math.max(size / imgObj.width, size / imgObj.height);
        const scale = baseScale * zoom;
        const dw = imgObj.width * scale;
        const dh = imgObj.height * scale;
        const maxX = Math.max(0, (dw - size) / 2);
        const maxY = Math.max(0, (dh - size) / 2);
        offX = Math.max(-maxX, Math.min(maxX, offX));
        offY = Math.max(-maxY, Math.min(maxY, offY));
        ctx.drawImage(imgObj, (size - dw) / 2 + offX, (size - dh) / 2 + offY, dw, dh);
    }

    const img = new Image();
    img.onload = () => { imgObj = img; draw(); };
    img.src = dataUrl;

    document.getElementById('uac-zoom').addEventListener('input', (e) => {
        zoom = parseFloat(e.target.value) || 1;
        draw();
    });

    const startDrag = (x, y) => { dragging = true; sx = x; sy = y; viewport.style.cursor = 'grabbing'; };
    const moveDrag = (x, y) => { if (!dragging) return; offX += x - sx; offY += y - sy; sx = x; sy = y; draw(); };
    const endDrag = () => { dragging = false; viewport.style.cursor = 'grab'; };

    viewport.addEventListener('mousedown', (e) => startDrag(e.clientX, e.clientY));
    window.addEventListener('mousemove', (e) => moveDrag(e.clientX, e.clientY));
    window.addEventListener('mouseup', endDrag);
    viewport.addEventListener('touchstart', (e) => { if (e.touches[0]) startDrag(e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
    window.addEventListener('touchmove', (e) => { if (dragging && e.touches[0]) moveDrag(e.touches[0].clientX, e.touches[0].clientY); }, { passive: true });
    window.addEventListener('touchend', endDrag);

    const closeCrop = () => { if (cropOverlay.parentNode) cropOverlay.remove(); };
    document.getElementById('uac-close').addEventListener('click', closeCrop);
    document.getElementById('uac-cancel').addEventListener('click', closeCrop);

    document.getElementById('uac-save').addEventListener('click', async () => {
        if (!imgObj) return;
        const saveBtn = document.getElementById('uac-save');
        saveBtn.disabled = true;
        saveBtn.textContent = 'Menyimpan...';
        try {
            const outSize = 256, viewSize = 240;
            const off = document.createElement('canvas');
            off.width = outSize;
            off.height = outSize;
            const ctx = off.getContext('2d');
            const baseScale = Math.max(viewSize / imgObj.width, viewSize / imgObj.height);
            const ratio = outSize / viewSize;
            const scale = baseScale * zoom * ratio;
            const dw = imgObj.width * scale;
            const dh = imgObj.height * scale;
            ctx.drawImage(imgObj, (outSize - dw) / 2 + offX * ratio, (outSize - dh) / 2 + offY * ratio, dw, dh);
            const croppedDataUrl = off.toDataURL('image/jpeg', 0.86);

            const token = localStorage.getItem('jwt_token') || localStorage.getItem('token');
            const res = await fetch('/api/profile/avatar', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                body: JSON.stringify({ avatar: croppedDataUrl })
            });
            const result = await res.json();
            if (!res.ok) throw new Error(result.error || 'Gagal menyimpan foto profil');
            closeCrop();
            if (typeof onSuccess === 'function') onSuccess(result.avatar);
        } catch (err) {
            if (typeof onError === 'function') onError(err.message);
        } finally {
            saveBtn.disabled = false;
            saveBtn.textContent = 'Simpan Foto';
        }
    });
}

// KONTROL SESI PER USER & NOTIFIKASI LOGIN PERANGKAT BARU
function formatSessionWibTime(isoStr) {
    if (!isoStr) return '-';
    try {
        let s = String(isoStr).trim();
        if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(s)) {
            s = s.replace(' ', 'T') + 'Z';
        }
        return new Date(s).toLocaleString('id-ID', {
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

function getDeviceIconClass(deviceType) {
    const t = String(deviceType || '').toLowerCase();
    if (t === 'mobile') return 'fa-mobile-alt';
    if (t === 'tablet') return 'fa-tablet-alt';
    return 'fa-desktop';
}

function escapeSessionHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

async function checkNewDeviceLoginAlerts() {
    try {
        const token = localStorage.getItem('jwt_token') || localStorage.getItem('token');
        if (!token) return;

        const now = Date.now();
        const lastCheck = Number(sessionStorage.getItem('last_new_device_check_ts') || '0');
        if (now - lastCheck < 3 * 60 * 1000) return;
        sessionStorage.setItem('last_new_device_check_ts', String(now));

        const res = await fetch('/api/sessions/my', {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) return;
        const data = await res.json();
        const alerts = Array.isArray(data.new_device_alerts) ? data.new_device_alerts : [];
        if (alerts.length === 0) return;

        let ackIds = [];
        try {
            ackIds = JSON.parse(localStorage.getItem('ack_new_device_alerts') || '[]');
            if (!Array.isArray(ackIds)) ackIds = [];
        } catch (_) { ackIds = []; }

        const unack = alerts.filter(a => a.session_id && !ackIds.includes(a.session_id));
        if (unack.length === 0) return;

        const latest = unack[0];
        const nextAck = Array.from(new Set([...ackIds, ...unack.map(a => a.session_id)])).slice(-30);
        localStorage.setItem('ack_new_device_alerts', JSON.stringify(nextAck));

        if (typeof Swal !== 'undefined') {
            const result = await Swal.fire({
                icon: 'warning',
                title: 'Login Perangkat Baru Terdeteksi',
                html: `
                    <div style="text-align:left;font-size:13.5px;line-height:1.55;color:#cbd5e1;">
                        <p style="margin:0 0 10px;">Akun Anda baru saja login dari perangkat baru:</p>
                        <div style="background:rgba(15,23,42,0.65);border:1px solid rgba(148,163,184,0.2);border-radius:12px;padding:10px 12px;">
                            <div><strong>Perangkat:</strong> ${escapeSessionHtml(latest.browser)} · ${escapeSessionHtml(latest.os)} (${escapeSessionHtml(latest.device_type)})</div>
                            <div><strong>IP Address:</strong> ${escapeSessionHtml(latest.ip_address)}</div>
                            <div><strong>Waktu:</strong> ${escapeSessionHtml(formatSessionWibTime(latest.login_at))}</div>
                        </div>
                        <p style="margin:10px 0 0;color:#fca5a5;">Jika bukan Anda, segera putus sesi perangkat tersebut.</p>
                    </div>
                `,
                background: '#111827',
                color: '#f8fafc',
                showCancelButton: true,
                confirmButtonText: 'Kelola Perangkat & Sesi',
                cancelButtonText: 'Tutup',
                confirmButtonColor: '#6366f1'
            });
            if (result.isConfirmed) {
                openActiveSessionsModal();
            }
        }
    } catch (_) {
        // Abaikan error network background
    }
}

async function openActiveSessionsModal() {
    let overlay = document.getElementById('active-sessions-modal-overlay');
    if (overlay) overlay.remove();

    overlay = document.createElement('div');
    overlay.id = 'active-sessions-modal-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:10045;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(4,8,20,0.68);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);';

    overlay.innerHTML = `
        <div id="asm-card" style="width:100%;max-width:600px;max-height:86vh;display:flex;flex-direction:column;border-radius:22px;overflow:hidden;background:var(--ds-surface-card,rgba(24,28,40,0.95));border:1px solid rgba(148,163,184,0.2);box-shadow:0 24px 60px rgba(0,0,0,0.55);color:#f8fafc;font-family:inherit;">
            <div style="display:flex;align-items:center;justify-content:space-between;padding:18px 22px;border-bottom:1px solid rgba(148,163,184,0.14);">
                <div>
                    <div style="font-size:17px;font-weight:700;display:flex;align-items:center;gap:8px;">
                        <i class="fas fa-shield-alt" style="color:#818cf8;"></i>
                        <span>Perangkat &amp; Sesi Aktif</span>
                    </div>
                    <div style="font-size:12.5px;color:#94a3b8;margin-top:2px;">Pantau perangkat yang sedang login dan putus sesi yang mencurigakan</div>
                </div>
                <button type="button" id="asm-close-btn" style="background:rgba(255,255,255,0.08);border:none;color:#cbd5e1;width:32px;height:32px;border-radius:10px;cursor:pointer;font-size:16px;">&times;</button>
            </div>
            <div id="asm-body" style="padding:18px 22px;overflow-y:auto;flex:1;">
                <div style="text-align:center;padding:28px 0;color:#94a3b8;">
                    <i class="fas fa-spinner fa-spin" style="font-size:20px;margin-bottom:8px;"></i>
                    <div>Memuat daftar sesi aktif...</div>
                </div>
            </div>
            <div id="asm-footer" style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px 22px;border-top:1px solid rgba(148,163,184,0.14);background:rgba(15,23,42,0.4);">
                <span id="asm-count-label" style="font-size:12.5px;color:#94a3b8;"></span>
                <button type="button" id="asm-revoke-others-btn" style="display:none;background:rgba(239,68,68,0.16);border:1px solid rgba(239,68,68,0.4);color:#fca5a5;padding:8px 14px;border-radius:10px;font-size:12.5px;font-weight:600;cursor:pointer;">
                    <i class="fas fa-sign-out-alt"></i> Putus Semua Perangkat Lain
                </button>
            </div>
        </div>
    `;

    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    document.getElementById('asm-close-btn')?.addEventListener('click', close);

    async function loadSessions() {
        const body = document.getElementById('asm-body');
        const countLabel = document.getElementById('asm-count-label');
        const revokeOthersBtn = document.getElementById('asm-revoke-others-btn');
        if (!body) return;

        try {
            const token = localStorage.getItem('jwt_token') || localStorage.getItem('token');
            const res = await fetch('/api/sessions/my', {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const data = await res.json();
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Gagal memuat sesi aktif');
            }

            const sessions = data.sessions || [];
            if (countLabel) {
                countLabel.textContent = `${sessions.length} perangkat aktif`;
            }
            if (revokeOthersBtn) {
                const otherCount = sessions.filter(s => !s.is_current).length;
                revokeOthersBtn.style.display = otherCount > 0 ? 'inline-flex' : 'none';
            }

            if (sessions.length === 0) {
                body.innerHTML = '<div style="text-align:center;padding:24px;color:#94a3b8;">Tidak ada sesi aktif tercatat.</div>';
                return;
            }

            body.innerHTML = sessions.map((s) => `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:14px;padding:14px 16px;margin-bottom:10px;border-radius:14px;background:${s.is_current ? 'rgba(99,102,241,0.12)' : 'rgba(15,23,42,0.55)'};border:1px solid ${s.is_current ? 'rgba(129,140,248,0.45)' : 'rgba(148,163,184,0.16)'};">
                    <div style="display:flex;align-items:flex-start;gap:12px;min-width:0;">
                        <div style="width:40px;height:40px;border-radius:12px;background:rgba(129,140,248,0.16);color:#a5b4fc;display:flex;align-items:center;justify-content:center;font-size:17px;flex-shrink:0;">
                            <i class="fas ${getDeviceIconClass(s.device_type)}"></i>
                        </div>
                        <div style="min-width:0;">
                            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                                <span style="font-weight:600;font-size:14px;color:#f8fafc;">${escapeSessionHtml(s.browser)} · ${escapeSessionHtml(s.os)}</span>
                                ${s.is_current ? '<span style="font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;background:rgba(16,185,129,0.2);color:#6ee7b7;border:1px solid rgba(16,185,129,0.35);">Perangkat Ini</span>' : ''}
                            </div>
                            <div style="font-size:12px;color:#94a3b8;margin-top:4px;line-height:1.5;">
                                <div>IP: <span style="color:#cbd5e1;">${escapeSessionHtml(s.ip_address)}</span> · Tipe: ${escapeSessionHtml(s.device_type)}</div>
                                <div>Login: ${escapeSessionHtml(formatSessionWibTime(s.created_at))}</div>
                                <div>Aktif terakhir: ${escapeSessionHtml(formatSessionWibTime(s.last_activity))}</div>
                            </div>
                        </div>
                    </div>
                    ${s.is_current ? '' : `
                        <button type="button" class="asm-revoke-btn" data-session-id="${escapeSessionHtml(s.session_id)}" style="flex-shrink:0;background:rgba(239,68,68,0.14);border:1px solid rgba(239,68,68,0.35);color:#fca5a5;padding:7px 12px;border-radius:10px;font-size:12px;font-weight:600;cursor:pointer;">
                            Putus Sesi
                        </button>
                    `}
                </div>
            `).join('');

            body.querySelectorAll('.asm-revoke-btn').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    const sid = btn.getAttribute('data-session-id');
                    if (!sid) return;
                    if (typeof Swal !== 'undefined') {
                        const ok = await Swal.fire({
                            icon: 'warning',
                            title: 'Putus sesi perangkat ini?',
                            text: 'Perangkat tersebut akan otomatis keluar dan harus login ulang.',
                            background: '#111827',
                            color: '#f8fafc',
                            showCancelButton: true,
                            confirmButtonText: 'Ya, Putus Sesi',
                            cancelButtonText: 'Batal',
                            confirmButtonColor: '#ef4444'
                        });
                        if (!ok.isConfirmed) return;
                    }
                    btn.disabled = true;
                    btn.textContent = 'Memutus...';
                    try {
                        const r = await fetch('/api/sessions/revoke', {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                'Authorization': `Bearer ${token}`
                            },
                            body: JSON.stringify({ session_id: sid })
                        });
                        const j = await r.json();
                        if (!r.ok || !j.success) throw new Error(j.error || 'Gagal memutus sesi');
                        if (typeof Swal !== 'undefined') {
                            Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', title: 'Sesi perangkat diputus', showConfirmButton: false, timer: 2200, timerProgressBar: true });
                        }
                        await loadSessions();
                    } catch (err) {
                        btn.disabled = false;
                        btn.textContent = 'Putus Sesi';
                        if (typeof Swal !== 'undefined') {
                            Swal.fire({ icon: 'error', title: 'Gagal', text: err.message, background: '#111827', color: '#f8fafc' });
                        }
                    }
                });
            });
        } catch (err) {
            body.innerHTML = `<div style="text-align:center;padding:24px;color:#fca5a5;">${escapeSessionHtml(err.message)}</div>`;
        }
    }

    document.getElementById('asm-revoke-others-btn')?.addEventListener('click', async () => {
        const token = localStorage.getItem('jwt_token') || localStorage.getItem('token');
        if (typeof Swal !== 'undefined') {
            const ok = await Swal.fire({
                icon: 'warning',
                title: 'Putus semua perangkat lain?',
                text: 'Semua perangkat selain perangkat ini akan otomatis logout.',
                background: '#111827',
                color: '#f8fafc',
                showCancelButton: true,
                confirmButtonText: 'Ya, Putus Semua',
                cancelButtonText: 'Batal',
                confirmButtonColor: '#ef4444'
            });
            if (!ok.isConfirmed) return;
        }
        try {
            const r = await fetch('/api/sessions/revoke-others', {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const j = await r.json();
            if (!r.ok || !j.success) throw new Error(j.error || 'Gagal memutus sesi lain');
            if (typeof Swal !== 'undefined') {
                Swal.fire({ toast: true, position: 'bottom-end', icon: 'success', title: 'Semua sesi lain telah diputus', showConfirmButton: false, timer: 2400, timerProgressBar: true });
            }
            await loadSessions();
        } catch (err) {
            if (typeof Swal !== 'undefined') {
                Swal.fire({ icon: 'error', title: 'Gagal', text: err.message, background: '#111827', color: '#f8fafc' });
            }
        }
    });

    await loadSessions();
}

window.openActiveSessionsModal = openActiveSessionsModal;

function formatRelativeWibTime(isoString) {
    if (!isoString) return '-';
    let s = String(isoString).trim();
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(s)) {
        s = s.replace(' ', 'T') + 'Z';
    }
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return '-';
    const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
    if (diffSec < 60) return 'Baru saja';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin} menit yang lalu`;
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24) return `${diffHour} jam yang lalu`;
    const diffDay = Math.floor(diffHour / 24);
    if (diffDay < 7) return `${diffDay} hari yang lalu`;
    const diffWeek = Math.floor(diffDay / 7);
    if (diffWeek < 5) return `${diffWeek} minggu yang lalu`;
    const diffMonth = Math.floor(diffDay / 30);
    if (diffMonth < 12) return `${diffMonth} bulan yang lalu`;
    const diffYear = Math.floor(diffDay / 365);
    return `${diffYear} tahun yang lalu`;
}

function openAnnouncementDetailPopup(item) {
    let dOverlay = document.getElementById('announcement-detail-modal-overlay');
    if (dOverlay) dOverlay.remove();

    dOverlay = document.createElement('div');
    dOverlay.id = 'announcement-detail-modal-overlay';
    dOverlay.style.cssText = 'position:fixed;inset:0;z-index:1050;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(4,8,20,0.74);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);';

    const typeBadge = escapeSessionHtml(item.announcement_type || 'Informasi');
    const isWarn = ['peringatan', 'penting'].includes(String(item.announcement_type || '').toLowerCase());

    dOverlay.innerHTML = `
        <div style="width:100%;max-width:500px;border-radius:20px;overflow:hidden;background:#131826;border:1px solid rgba(148,163,184,0.24);box-shadow:0 28px 70px rgba(0,0,0,0.75);color:#f8fafc;">
            <div style="display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid rgba(148,163,184,0.14);">
                <div style="display:flex;align-items:center;gap:8px;">
                    <span style="font-size:11px;font-weight:700;padding:3px 9px;border-radius:999px;background:${isWarn ? 'rgba(245,158,11,0.18)' : 'rgba(99,102,241,0.18)'};color:${isWarn ? '#fbbf24' : '#a5b4fc'};">${typeBadge}</span>
                    <span style="font-size:12px;color:#94a3b8;">${escapeSessionHtml(formatSessionWibTime(item.created_at))}</span>
                </div>
                <button type="button" id="adm-close-btn" style="background:rgba(255,255,255,0.08);border:none;color:#cbd5e1;width:30px;height:30px;border-radius:9px;cursor:pointer;font-size:15px;">&times;</button>
            </div>
            <div style="padding:20px;">
                <div style="font-size:17px;font-weight:700;color:#f8fafc;margin-bottom:12px;">${escapeSessionHtml(item.title)}</div>
                <div style="font-size:13.5px;color:#cbd5e1;white-space:pre-line;line-height:1.65;background:rgba(15,23,42,0.45);border:1px solid rgba(148,163,184,0.14);border-radius:14px;padding:14px 16px;">${escapeSessionHtml(item.content)}</div>
            </div>
            <div style="padding:0 20px 18px;display:flex;justify-content:flex-end;">
                <button type="button" id="adm-ok-btn" style="padding:9px 18px;border:none;border-radius:11px;background:#6366f1;color:#fff;font-size:13px;font-weight:600;cursor:pointer;">Tutup</button>
            </div>
        </div>
    `;

    document.body.appendChild(dOverlay);
    const closeDetail = () => dOverlay.remove();
    dOverlay.addEventListener('click', (e) => { if (e.target === dOverlay) closeDetail(); });
    document.getElementById('adm-close-btn')?.addEventListener('click', closeDetail);
    document.getElementById('adm-ok-btn')?.addEventListener('click', closeDetail);
}

function closeAnnouncementDropdown() {
    const existing = document.getElementById('announcement-dropdown-popover');
    if (!existing) return;
    if (existing.dataset.closing === '1') return;
    existing.dataset.closing = '1';
    existing.classList.remove('open');
    if (typeof existing._cleanupListeners === 'function') {
        existing._cleanupListeners();
    }
    setTimeout(() => {
        if (existing.parentNode) existing.remove();
    }, 180);
}

async function toggleAnnouncementDropdown(anchorEl) {
    const existing = document.getElementById('announcement-dropdown-popover');
    if (existing) {
        closeAnnouncementDropdown();
        return;
    }

    // Tutup dropdown profil jika sedang terbuka
    const profDd = document.getElementById('header-profile-dropdown');
    if (profDd) profDd.classList.remove('open');

    if (!document.getElementById('ann-dropdown-style')) {
        const st = document.createElement('style');
        st.id = 'ann-dropdown-style';
        st.textContent = `
            #announcement-dropdown-popover {
                position: fixed;
                z-index: 1035;
                width: min(340px, calc(100vw - 24px));
                border-radius: 14px;
                overflow: hidden;
                background: #ffffff;
                border: 1px solid rgba(15, 23, 42, 0.10);
                box-shadow: 0 18px 42px rgba(15, 23, 42, 0.16);
                color: #0f172a;
                font-family: inherit;
                opacity: 0;
                transform: translateY(-8px) scale(0.97);
                transform-origin: top right;
                transition: opacity 0.18s cubic-bezier(0.16, 1, 0.3, 1), transform 0.18s cubic-bezier(0.16, 1, 0.3, 1);
            }
            #announcement-dropdown-popover.open {
                opacity: 1;
                transform: translateY(0) scale(1);
            }
            html[data-dark-mode="true"] #announcement-dropdown-popover {
                background: #13161f;
                border-color: rgba(255, 255, 255, 0.10);
                box-shadow: 0 20px 50px rgba(0, 0, 0, 0.68);
                color: #f8fafc;
            }
            .ann-dd-header {
                padding: 13px 16px;
                font-size: 14.5px;
                font-weight: 700;
                border-bottom: 1px solid rgba(15, 23, 42, 0.08);
            }
            html[data-dark-mode="true"] .ann-dd-header {
                border-bottom-color: rgba(255, 255, 255, 0.08);
            }
            .ann-dd-list {
                max-height: 360px;
                overflow-y: auto;
                overscroll-behavior: contain;
            }
            .ann-dd-list::-webkit-scrollbar { width: 5px; }
            .ann-dd-list::-webkit-scrollbar-track { background: transparent; }
            .ann-dd-list::-webkit-scrollbar-thumb { background: rgba(148, 163, 184, 0.25); border-radius: 999px; }
            .ann-dd-item {
                padding: 12px 16px;
                cursor: pointer;
                border-bottom: 1px solid rgba(15, 23, 42, 0.07);
                transition: background 0.14s ease;
                position: relative;
            }
            .ann-dd-item:last-child { border-bottom: none; }
            .ann-dd-item:hover { background: rgba(99, 102, 241, 0.06); }
            html[data-dark-mode="true"] .ann-dd-item {
                border-bottom-color: rgba(255, 255, 255, 0.07);
            }
            html[data-dark-mode="true"] .ann-dd-item:hover {
                background: rgba(255, 255, 255, 0.04);
            }
            .ann-dd-item-title-row {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                margin-bottom: 3px;
            }
            .ann-dd-item-title {
                font-size: 13.5px;
                font-weight: 700;
                line-height: 1.35;
                color: #0f172a;
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            html[data-dark-mode="true"] .ann-dd-item-title { color: #f8fafc; }
            .ann-dd-item.is-read .ann-dd-item-title {
                font-weight: 600;
                color: #475569;
            }
            html[data-dark-mode="true"] .ann-dd-item.is-read .ann-dd-item-title { color: #cbd5e1; }
            .ann-dd-unread-dot {
                width: 7px;
                height: 7px;
                border-radius: 999px;
                background: #6366f1;
                flex-shrink: 0;
            }
            .ann-dd-item-desc {
                font-size: 12.5px;
                line-height: 1.45;
                color: #475569;
                display: -webkit-box;
                -webkit-line-clamp: 2;
                -webkit-box-orient: vertical;
                overflow: hidden;
                margin-bottom: 5px;
            }
            html[data-dark-mode="true"] .ann-dd-item-desc { color: #9ca3af; }
            .ann-dd-item-time {
                font-size: 11.5px;
                color: #64748b;
            }
            html[data-dark-mode="true"] .ann-dd-item-time { color: #6b7280; }
            .ann-dd-footer {
                border-top: 1px solid rgba(15, 23, 42, 0.08);
                padding: 4px;
            }
            html[data-dark-mode="true"] .ann-dd-footer {
                border-top-color: rgba(255, 255, 255, 0.08);
            }
            .ann-dd-view-all {
                width: 100%;
                padding: 10px 12px;
                border: none;
                border-radius: 10px;
                background: transparent;
                color: #4f46e5;
                font-size: 13px;
                font-weight: 600;
                cursor: pointer;
                text-align: center;
                transition: background 0.14s ease, color 0.14s ease;
            }
            .ann-dd-view-all:hover { background: rgba(79, 70, 229, 0.08); }
            html[data-dark-mode="true"] .ann-dd-view-all { color: #818cf8; }
            html[data-dark-mode="true"] .ann-dd-view-all:hover {
                background: rgba(129, 140, 248, 0.10);
                color: #a5b4fc;
            }
        `;
        document.head.appendChild(st);
    }

    const popover = document.createElement('div');
    popover.id = 'announcement-dropdown-popover';
    popover.innerHTML = `
        <div class="ann-dd-header">Notifikasi</div>
        <div class="ann-dd-list" id="ann-dd-list">
            <div style="text-align:center;padding:24px 16px;font-size:12.5px;color:#94a3b8;">
                <i class="fas fa-spinner fa-spin" style="margin-right:6px;"></i>Memuat...
            </div>
        </div>
        <div class="ann-dd-footer">
            <button type="button" class="ann-dd-view-all" id="ann-dd-view-all-btn">Lihat semua notifikasi</button>
        </div>
    `;

    const positionPopover = () => {
        const vw = window.innerWidth;
        const popW = Math.min(340, vw - 24);
        if (anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
            const rect = anchorEl.getBoundingClientRect();
            const top = Math.min(window.innerHeight - 140, rect.bottom + 10);
            let left = rect.right - popW;
            if (left < 12) left = 12;
            if (left + popW > vw - 12) left = vw - popW - 12;
            popover.style.top = `${Math.max(12, top)}px`;
            popover.style.left = `${left}px`;
        } else {
            popover.style.top = '68px';
            popover.style.right = '16px';
        }
    };

    document.body.appendChild(popover);
    positionPopover();
    requestAnimationFrame(() => popover.classList.add('open'));

    const onDocClick = (e) => {
        if (popover.contains(e.target)) return;
        if (anchorEl && anchorEl.contains(e.target)) return;
        closeAnnouncementDropdown();
    };
    const onKeyDown = (e) => {
        if (e.key === 'Escape') closeAnnouncementDropdown();
    };
    const onResize = () => positionPopover();

    setTimeout(() => {
        document.addEventListener('click', onDocClick);
        document.addEventListener('keydown', onKeyDown);
        window.addEventListener('resize', onResize);
    }, 0);

    popover._cleanupListeners = () => {
        document.removeEventListener('click', onDocClick);
        document.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('resize', onResize);
    };

    document.getElementById('ann-dd-view-all-btn')?.addEventListener('click', () => {
        closeAnnouncementDropdown();
        openAnnouncementInboxModal();
    });

    const token = localStorage.getItem('jwt_token') || localStorage.getItem('token');
    const renderDropdownItems = (items) => {
        const listEl = document.getElementById('ann-dd-list');
        if (!listEl) return;
        if (!items || items.length === 0) {
            listEl.innerHTML = '<div style="text-align:center;padding:24px 16px;font-size:12.5px;color:#94a3b8;">Belum ada notifikasi.</div>';
            return;
        }
        const previewItems = items.slice(0, 5);
        listEl.innerHTML = previewItems.map((item, idx) => {
            const isRead = item.current_user_read === true;
            const cleanContent = String(item.content || '').replace(/\s+/g, ' ').trim();
            return `
                <div class="ann-dd-item ${isRead ? 'is-read' : ''}" data-idx="${idx}">
                    <div class="ann-dd-item-title-row">
                        <div class="ann-dd-item-title">${escapeSessionHtml(item.title)}</div>
                        ${isRead ? '' : '<span class="ann-dd-unread-dot" title="Belum dibaca"></span>'}
                    </div>
                    <div class="ann-dd-item-desc">${escapeSessionHtml(cleanContent)}</div>
                    <div class="ann-dd-item-time">${escapeSessionHtml(formatRelativeWibTime(item.created_at))}</div>
                </div>
            `;
        }).join('');

        listEl.querySelectorAll('.ann-dd-item').forEach((el) => {
            el.addEventListener('click', () => {
                const idx = Number(el.getAttribute('data-idx'));
                const item = previewItems[idx];
                if (!item) return;
                closeAnnouncementDropdown();
                openAnnouncementDetailPopup(item);
                if (!item.current_user_read && token) {
                    item.current_user_read = true;
                    fetch(`/api/announcements/${encodeURIComponent(item.id)}`, {
                        headers: { 'Authorization': `Bearer ${token}` }
                    }).then(() => window.dispatchEvent(new CustomEvent('announcement-updated'))).catch(() => {});
                }
            });
        });
    };

    if (Array.isArray(window.__cachedAnnouncements)) {
        renderDropdownItems(window.__cachedAnnouncements);
    }

    if (!token) return;
    try {
        const res = await fetch('/api/announcements', {
            cache: 'no-store',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await res.json();
        const items = Array.isArray(data.announcements) ? data.announcements : (Array.isArray(data) ? data : []);
        if (!res.ok) throw new Error(data.error || 'Gagal memuat notifikasi');
        window.__cachedAnnouncements = items;
        renderDropdownItems(items);
    } catch (err) {
        if (!Array.isArray(window.__cachedAnnouncements)) {
            const listEl = document.getElementById('ann-dd-list');
            if (listEl) {
                listEl.innerHTML = `<div style="text-align:center;padding:20px 16px;font-size:12.5px;color:#fca5a5;">${escapeSessionHtml(err.message)}</div>`;
            }
        }
    }
}

window.toggleAnnouncementDropdown = toggleAnnouncementDropdown;

async function openAnnouncementInboxModal() {
    let overlay = document.getElementById('announcement-inbox-modal-overlay');
    if (overlay) overlay.remove();

    overlay = document.createElement('div');
    overlay.id = 'announcement-inbox-modal-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:1040;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(4,8,20,0.78);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);';

    overlay.innerHTML = `
        <style>
            #aim-body {
                padding:16px 20px; overflow-y:auto; flex:1;
                overscroll-behavior:contain; -webkit-overflow-scrolling:touch;
                transform:translateZ(0);
            }
            #aim-body::-webkit-scrollbar { width:6px; }
            #aim-body::-webkit-scrollbar-track { background:transparent; }
            #aim-body::-webkit-scrollbar-thumb { background:rgba(148,163,184,0.28); border-radius:999px; }
            #aim-clear-all-btn {
                display:none; align-items:center; gap:6px;
                background:rgba(239,68,68,0.14); border:1px solid rgba(239,68,68,0.35);
                color:#fca5a5; padding:7px 12px; border-radius:10px;
                font-size:12px; font-weight:600; cursor:pointer; white-space:nowrap;
                transition:background 0.15s ease, border-color 0.15s ease;
            }
            #aim-clear-all-btn:hover { background:rgba(239,68,68,0.24); border-color:rgba(239,68,68,0.55); }
            .aim-item { contain:layout style; }
            .aim-delete-btn:hover { background:rgba(239,68,68,0.22) !important; color:#fca5a5 !important; border-color:rgba(239,68,68,0.4) !important; }
        </style>
        <div style="width:100%;max-width:560px;max-height:84vh;display:flex;flex-direction:column;border-radius:22px;overflow:hidden;background:#131826;border:1px solid rgba(148,163,184,0.22);box-shadow:0 24px 64px rgba(0,0,0,0.72);color:#f8fafc;font-family:inherit;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:18px 22px;border-bottom:1px solid rgba(148,163,184,0.14);">
                <div>
                    <div style="font-size:17px;font-weight:700;display:flex;align-items:center;gap:8px;">
                        <i class="fas fa-bell" style="color:#818cf8;"></i>
                        <span>Pengumuman</span>
                    </div>
                    <div style="font-size:12.5px;color:#94a3b8;margin-top:2px;">Klik pesan untuk membaca detail lengkap</div>
                </div>
                <div style="display:flex;align-items:center;gap:8px;">
                    <button type="button" id="aim-clear-all-btn">
                        <i class="fas fa-trash-alt"></i>
                        <span>Hapus Semua</span>
                    </button>
                    <button type="button" id="aim-close-btn" style="background:rgba(255,255,255,0.08);border:none;color:#cbd5e1;width:32px;height:32px;border-radius:10px;cursor:pointer;font-size:16px;">&times;</button>
                </div>
            </div>
            <div id="aim-body">
                <div style="text-align:center;padding:28px 0;color:#94a3b8;">
                    <i class="fas fa-spinner fa-spin" style="font-size:20px;margin-bottom:8px;"></i>
                    <div>Memuat pengumuman...</div>
                </div>
            </div>
        </div>
    `;

    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    document.getElementById('aim-close-btn')?.addEventListener('click', close);

    const token = localStorage.getItem('jwt_token') || localStorage.getItem('token');

    function renderAnnouncementItems(items) {
        const body = document.getElementById('aim-body');
        const clearAllBtn = document.getElementById('aim-clear-all-btn');
        if (!body) return;

        if (clearAllBtn) {
            clearAllBtn.style.display = items.length > 0 ? 'inline-flex' : 'none';
        }

        if (items.length === 0) {
            body.innerHTML = '<div style="text-align:center;padding:32px;color:#94a3b8;">Belum ada pengumuman untuk Anda.</div>';
            return;
        }

        body.innerHTML = items.map((item, idx) => {
            const isRead = item.current_user_read === true;
            const typeBadge = escapeSessionHtml(item.announcement_type || 'Informasi');
            const isWarn = ['peringatan', 'penting'].includes(String(item.announcement_type || '').toLowerCase());
            const firstLine = String(item.content || '').split(/\r?\n/).find(l => l.trim()) || '';
            const spoiler = firstLine.length > 90 ? firstLine.slice(0, 90) + '...' : firstLine;

            return `
                <div class="aim-item" data-idx="${idx}" data-id="${escapeSessionHtml(item.id)}" style="position:relative;padding:13px 15px;margin-bottom:10px;border-radius:14px;cursor:pointer;background:${isRead ? '#1a2033' : '#1e2542'};border:1px solid ${isRead ? 'rgba(148,163,184,0.14)' : 'rgba(129,140,248,0.48)'};border-left:3px solid ${isRead ? 'rgba(148,163,184,0.32)' : '#6366f1'};opacity:${isRead ? '0.84' : '1'};">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
                        <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                            <span style="font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:999px;background:${isWarn ? 'rgba(245,158,11,0.18)' : 'rgba(99,102,241,0.18)'};color:${isWarn ? '#fbbf24' : '#a5b4fc'};">${typeBadge}</span>
                            <span class="aim-read-badge" style="font-size:10.5px;font-weight:600;padding:2px 8px;border-radius:999px;background:${isRead ? 'rgba(148,163,184,0.14)' : 'rgba(59,130,246,0.22)'};color:${isRead ? '#94a3b8' : '#60a5fa'};">
                                ${isRead ? 'Sudah Dibaca' : '• Belum Dibaca'}
                            </span>
                        </div>
                        <div style="display:flex;align-items:center;gap:8px;flex-shrink:0;">
                            <span style="font-size:11px;color:#94a3b8;">${escapeSessionHtml(formatSessionWibTime(item.created_at))}</span>
                            <button type="button" class="aim-delete-btn" data-id="${escapeSessionHtml(item.id)}" title="Hapus pesan" style="background:rgba(255,255,255,0.06);border:1px solid rgba(148,163,184,0.18);color:#94a3b8;width:24px;height:24px;border-radius:7px;cursor:pointer;font-size:13px;line-height:1;display:inline-flex;align-items:center;justify-content:center;">&times;</button>
                        </div>
                    </div>
                    <div class="aim-title" style="font-weight:${isRead ? '500' : '700'};font-size:13.5px;color:${isRead ? '#cbd5e1' : '#f8fafc'};margin-bottom:3px;">${escapeSessionHtml(item.title)}</div>
                    <div style="font-size:12px;color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeSessionHtml(spoiler)}</div>
                </div>
            `;
        }).join('');

        body.querySelectorAll('.aim-item').forEach((el) => {
            el.addEventListener('click', () => {
                const idx = Number(el.getAttribute('data-idx'));
                const item = items[idx];
                if (!item) return;

                openAnnouncementDetailPopup(item);

                if (!item.current_user_read) {
                    item.current_user_read = true;
                    el.style.background = 'rgba(15,23,42,0.34)';
                    el.style.borderColor = 'rgba(148,163,184,0.12)';
                    el.style.borderLeftColor = 'rgba(148,163,184,0.28)';
                    el.style.opacity = '0.78';
                    const titleEl = el.querySelector('.aim-title');
                    if (titleEl) {
                        titleEl.style.fontWeight = '500';
                        titleEl.style.color = '#cbd5e1';
                    }
                    const badgeEl = el.querySelector('.aim-read-badge');
                    if (badgeEl) {
                        badgeEl.textContent = 'Sudah Dibaca';
                        badgeEl.style.background = 'rgba(148,163,184,0.14)';
                        badgeEl.style.color = '#94a3b8';
                    }
                    fetch(`/api/announcements/${encodeURIComponent(item.id)}`, {
                        headers: { 'Authorization': `Bearer ${token}` }
                    }).then(() => window.dispatchEvent(new CustomEvent('announcement-updated'))).catch(() => {});
                }
            });
        });

        body.querySelectorAll('.aim-delete-btn').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const id = btn.getAttribute('data-id');
                if (!id) return;
                const card = btn.closest('.aim-item');
                if (card) card.remove();
                const nextItems = (window.__cachedAnnouncements || items).filter(it => String(it.id) !== String(id));
                window.__cachedAnnouncements = nextItems;
                if (nextItems.length === 0) {
                    renderAnnouncementItems([]);
                } else if (clearAllBtn) {
                    clearAllBtn.style.display = 'inline-flex';
                }
                fetch(`/api/announcements/inbox/${encodeURIComponent(id)}`, {
                    method: 'DELETE',
                    headers: { 'Authorization': `Bearer ${token}` }
                }).then(() => window.dispatchEvent(new CustomEvent('announcement-updated'))).catch(() => {});
            });
        });
    }

    async function loadAnnouncements() {
        const body = document.getElementById('aim-body');
        if (!body || !token) return;

        if (Array.isArray(window.__cachedAnnouncements)) {
            renderAnnouncementItems(window.__cachedAnnouncements);
        }

        try {
            const res = await fetch('/api/announcements', {
                cache: 'no-store',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const data = await res.json();
            const items = Array.isArray(data.announcements) ? data.announcements : (Array.isArray(data) ? data : []);
            if (!res.ok) throw new Error(data.error || 'Gagal memuat pengumuman');
            window.__cachedAnnouncements = items;
            renderAnnouncementItems(items);
        } catch (err) {
            if (!Array.isArray(window.__cachedAnnouncements)) {
                body.innerHTML = `<div style="text-align:center;padding:24px;color:#fca5a5;">${escapeSessionHtml(err.message)}</div>`;
            }
        }
    }

    document.getElementById('aim-clear-all-btn')?.addEventListener('click', async () => {
        if (typeof Swal !== 'undefined') {
            const ok = await Swal.fire({
                icon: 'warning',
                title: 'Hapus semua pengumuman?',
                text: 'Semua pesan pengumuman di daftar Anda akan dihapus.',
                background: '#111827',
                color: '#f8fafc',
                showCancelButton: true,
                confirmButtonText: 'Ya, Hapus Semua',
                cancelButtonText: 'Batal',
                confirmButtonColor: '#ef4444',
                didOpen: () => {
                    const c = Swal.getContainer();
                    if (c) {
                        c.style.setProperty('z-index', '20000', 'important');
                        c.style.setProperty('background', 'rgba(4,8,20,0.72)', 'important');
                    }
                    const p = Swal.getPopup();
                    if (p) {
                        p.style.setProperty('background', '#131826', 'important');
                        p.style.setProperty('background-color', '#131826', 'important');
                        p.style.setProperty('backdrop-filter', 'none', 'important');
                        p.style.setProperty('border', '1px solid rgba(148,163,184,0.24)', 'important');
                        p.style.setProperty('border-radius', '20px', 'important');
                        p.style.setProperty('opacity', '1', 'important');
                    }
                }
            });
            if (!ok.isConfirmed) return;
        }
        window.__cachedAnnouncements = [];
        renderAnnouncementItems([]);
        fetch('/api/announcements/inbox', {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        }).then(() => window.dispatchEvent(new CustomEvent('announcement-updated'))).catch(() => {});
    });

    await loadAnnouncements();
}

window.openAnnouncementInboxModal = openAnnouncementInboxModal;
