/**
 * Unified Header Component
 * Provides consistent top header across all pages
 * Features: Greeting, Date/Time, Search, Action buttons
 */

function createUnifiedHeader(options = {}) {
    const {
        showSearch = true,
        showRefresh = true,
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

                ${showMaintenance ? `
                <button class="header-btn maintenance-btn" id="header-maintenance-btn" title="Maintenance Mode" onclick="goToMaintenance()">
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

    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/css/unified-header.css';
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
        moderator: 'Moderator',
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

function updateDateRoleSubtitle(now = new Date()) {
    const el = document.getElementById('header-date-role');
    if (!el) return;
    const dateStr = now.toLocaleDateString('id-ID', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
    });
    const roleLabel = getCurrentUserRole();
    el.textContent = roleLabel ? `${dateStr} · ${roleLabel}` : dateStr;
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
    
    // Allow admin, super_admin, and moderator
    const allowedRoles = ['admin', 'super_admin', 'moderator'];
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
        if (app) app.style.setProperty('padding-top', '80px', 'important');
    }
});
