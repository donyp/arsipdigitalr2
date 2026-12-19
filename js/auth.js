// Authentication Module — JWT Email/Password
// Replaces Google OAuth + Supabase Auth

let currentUser = null;

window.MODERATOR_EQUIVALENT_ROLES = ['moderator', 'developer', 'admin_anka', 'it_support', 'marketing'];
window.isModeratorRole = function (role) {
    return window.MODERATOR_EQUIVALENT_ROLES.includes(String(role || '').trim().toLowerCase());
};
window.isAdminOrModeratorRole = function (role) {
    const r = String(role || '').trim().toLowerCase();
    return r === 'super_admin' || window.MODERATOR_EQUIVALENT_ROLES.includes(r);
};
window.formatRoleDisplay = function (rawRole) {
    const map = {
        super_admin: 'Super Admin',
        moderator: 'Developer',
        developer: 'Developer',
        admin_anka: 'Admin ANKA',
        it_support: 'IT Support',
        marketing: 'Marketing',
        admin_zona: 'Admin Zona'
    };
    const key = String(rawRole || '').trim().toLowerCase();
    return map[key] || (key ? key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'User');
};

// Get current user (public function)
function getCurrentUser() {
    return currentUser;
}

// Initialize Auth (check JWT on page load)
async function initAuth(requiredRole = null) {
    const token = API.getToken();

    if (!token) {
        // Not logged in — redirect to login (unless already on login page)
        if (!window.location.pathname.endsWith('index.html') && !window.location.pathname.endsWith('/') && !window.location.pathname.endsWith('/index')) {
            // Unhide page so user can see redirect message
            document.documentElement.style.opacity = '1';
            document.documentElement.classList.remove('auth-loading');
            setTimeout(() => window.location.href = '/index', 1000);
        }
        return null;
    }

    try {
        // Verify token with backend
        const { user } = await API.get('/api/auth/me');

        if (!user || !user.is_active) {
            API.clearAuth();
            
            // Unhide page so user can see redirect message
            document.documentElement.style.opacity = '1';
            document.documentElement.classList.remove('auth-loading');
            
            setTimeout(() => window.location.href = '/index', 1000);
            return null;
        }

        // BYPASS CONSTRAINT CHECK: Elevate to moderator dynamically (jangan timpa role developer)
        if (String(user.role || '').toLowerCase() !== 'developer' && user.permissions && user.permissions.includes('IS_MODERATOR')) {
            user.role = 'moderator';
        }

        currentUser = user;
        window.currentUser = user;  // Expose globally for other pages
        try {
            const prev = JSON.parse(localStorage.getItem('user') || '{}');
            localStorage.setItem('user', JSON.stringify(Object.assign(prev, user)));
        } catch (_) {}
        updateUserUI();
        if (typeof window.loadSidebar === 'function') {
            try { window.loadSidebar(); } catch (_) {}
        }
        // Refresh greeting with real name now that user info is loaded
        if (typeof loadUserGreeting === 'function') {
            try { loadUserGreeting(); } catch (e) { console.warn('loadUserGreeting error:', e); }
        }

    } catch (err) {
        API.clearAuth();
        
        // Unhide page so user can see error/redirect message
        document.documentElement.style.opacity = '1';
        document.documentElement.classList.remove('auth-loading');
        
        // Show error before redirecting
        if (window.Toast) {
            Toast.error('Token tidak valid. Silakan login ulang.');
        }
        
        setTimeout(() => window.location.href = '/index', 1500);
        return null;
    }

    // Page-level guard for restricted roles (marketing, admin_anka)
    const userRoleLower = String(currentUser.role || '').trim().toLowerCase();
    const currentPath = (window.location.pathname || '/').toLowerCase().replace(/\/+$/, '') || '/';
    const loginPaths = ['/', '/index', '/index.html'];

    if (!loginPaths.includes(currentPath)) {
        if (userRoleLower === 'marketing') {
            if (currentPath !== '/dashboard' && currentPath !== '/dashboard.html') {
                document.documentElement.style.opacity = '1';
                const msg = 'Role Marketing hanya dapat mengakses Dashboard.';
                if (window.Toast) Toast.error(msg);
                setTimeout(() => window.location.href = '/dashboard', 800);
                return null;
            }
        } else if (userRoleLower === 'admin_anka') {
            const adminAnkaAllowed = [
                '/dashboard', '/dashboard.html',
                '/notifikasi', '/notifikasi.html',
                '/pengumuman', '/pengumuman.html',
                '/chat', '/chat-internal', '/chat-internal.html',
                '/excel', '/upload-excel', '/upload-excel.html',
                '/invoice', '/upload-invoice-pdf', '/upload-invoice-pdf.html',
                '/buktibayar', '/upload-bukti-bayar', '/upload-bukti-bayar.html',
                '/fakturpajak', '/upload-faktur-pajak', '/upload-faktur-pajak.html',
                '/renamefaktur', '/rename-faktur', '/rename-faktur.html',
                '/renameinvoice', '/rename-invoice', '/rename-invoice.html',
                '/renamehijau', '/rename-hijau', '/rename-hijau.html',
                '/ankaform', '/anka-form', '/anka-form.html',
                '/user', '/users', '/users.html',
                '/toko', '/tokos', '/tokos.html',
                '/zona', '/zonas', '/zonas.html',
                '/kendaraan', '/fleet', '/fleet.html',
                '/penyimpanan', '/storage-handler', '/storage-handler.html'
            ];
            if (!adminAnkaAllowed.includes(currentPath)) {
                document.documentElement.style.opacity = '1';
                const msg = 'Anda tidak memiliki akses ke halaman ini. Mengalihkan...';
                if (window.Toast) Toast.error(msg);
                setTimeout(() => window.location.href = '/dashboard', 1000);
                return null;
            }
        }
    }

    // Role guard
    if (requiredRole) {
        let isAllowed = false;
        const userIsMod = window.isModeratorRole(currentUser.role);
        if (Array.isArray(requiredRole)) {
            isAllowed = requiredRole.includes(currentUser.role)
                || (userIsMod && (requiredRole.includes('moderator') || requiredRole.includes('super_admin')));
        } else if (requiredRole === 'super_admin' && window.isAdminOrModeratorRole(currentUser.role)) {
            isAllowed = true;
        } else if (requiredRole === 'moderator' && userIsMod) {
            isAllowed = true;
        } else if (currentUser.role === requiredRole) {
            isAllowed = true;
        }

        if (!isAllowed) {
            // Remove cloak so user can see the error
            document.documentElement.style.opacity = '1';
            const msg = 'Anda tidak memiliki akses ke halaman ini. Mengalihkan...';
            if (window.Toast) Toast.error(msg);
            else alert(msg);

            setTimeout(() => window.location.href = '/dashboard', 2000);
            return null;
        }
    }

    updateUserUI();
    return currentUser;
}

// Login with Email & Password via Backend JWT
async function loginWithCredentials(email, password) {
    const response = await API.post('/api/auth/login', {
        email,
        password,
        session_id: API.getSessionId()
    });

    const { token, user, sessionId } = response;

    // Store JWT + user in localStorage
    API.setAuth(token, user);

    // Load greeting with new user info
    if (typeof loadUserGreeting === 'function') {
        loadUserGreeting();
    }

    // Store session ID for keep-alive
    if (sessionId) {
        if (typeof setSessionId === 'function') {
            setSessionId(sessionId);
            console.log('[Auth] Session ID stored and keep-alive initialized');
        } else {
            sessionStorage.setItem('current_session_id', sessionId);
            console.log('[Auth] Session ID stored to localStorage');
        }
    }

    // Initialize keep-alive pinging if available
    if (typeof initializeSessionKeepalive === 'function') {
        initializeSessionKeepalive();
        console.log('[Auth] Session keep-alive initialized');
    }

    // Initialize session status checker to detect forced logouts
    if (typeof initializeSessionStatusChecker === 'function') {
        console.log('[Auth] ✅ Calling initializeSessionStatusChecker()...');
        initializeSessionStatusChecker();
        console.log('[Auth] ✅ initializeSessionStatusChecker() completed');
    } else {
        console.error('[Auth] ❌ initializeSessionStatusChecker() NOT FOUND - session polling will NOT work!');
    }

    // Create session for device tracking
    try {
        const { sessionToken } = await API.post('/api/sessions/create', {
            userId: user.id
        });
        sessionStorage.setItem('sessionToken', sessionToken);
    } catch (err) {
        // Non-blocking - continue login even if session creation fails
    }

    // DON'T redirect here - let the caller handle it after showing notification
    // Return success so caller knows to show notification
    return { success: true, token, user };
}

// Glassmorphism Logout Confirm Modal (self-contained, no Swal dependency)
function showLogoutConfirmModal() {
    return new Promise((resolve) => {
        const existing = document.getElementById('arka-logout-confirm-overlay');
        if (existing) existing.remove();

        const isDark =
            document.documentElement.getAttribute('data-dark-mode') === 'true' ||
            document.body.classList.contains('dark-mode') ||
            localStorage.getItem('darkMode') === 'true';

        if (!document.getElementById('arka-logout-confirm-style')) {
            const style = document.createElement('style');
            style.id = 'arka-logout-confirm-style';
            style.textContent = `
                @keyframes arkaLogoutFadeIn {
                    from { opacity: 0; }
                    to { opacity: 1; }
                }
                @keyframes arkaLogoutScaleIn {
                    from { opacity: 0; transform: translateY(8px) scale(0.95); }
                    to { opacity: 1; transform: translateY(0) scale(1); }
                }
                #arka-logout-confirm-overlay {
                    position: fixed;
                    inset: 0;
                    z-index: 99999;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    padding: 16px;
                    animation: arkaLogoutFadeIn 0.16s ease-out forwards;
                }
                #arka-logout-confirm-overlay .arka-logout-card {
                    width: 100%;
                    max-width: 370px;
                    border-radius: 20px;
                    padding: 26px 24px 22px;
                    text-align: center;
                    font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
                    animation: arkaLogoutScaleIn 0.18s cubic-bezier(0.22, 1, 0.36, 1) forwards;
                }
                #arka-logout-confirm-overlay .arka-logout-btn {
                    flex: 1;
                    min-height: 40px;
                    padding: 10px 16px;
                    border-radius: 12px;
                    font-size: 13px;
                    font-weight: 600;
                    cursor: pointer;
                    transition: transform 0.15s ease, background-color 0.18s ease, box-shadow 0.18s ease, border-color 0.18s ease;
                    outline: none;
                }
                #arka-logout-confirm-overlay .arka-logout-btn:active {
                    transform: scale(0.98);
                }
            `;
            document.head.appendChild(style);
        }

        const overlay = document.createElement('div');
        overlay.id = 'arka-logout-confirm-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.style.background = isDark ? 'rgba(6, 10, 24, 0.62)' : 'rgba(15, 23, 42, 0.36)';
        overlay.style.backdropFilter = 'blur(8px)';
        overlay.style.webkitBackdropFilter = 'blur(8px)';

        const cardBg = isDark ? 'rgba(34, 36, 44, 0.86)' : 'rgba(243, 244, 247, 0.88)';
        const cardBorder = isDark ? '1px solid rgba(255, 255, 255, 0.12)' : '1px solid rgba(24, 24, 27, 0.10)';
        const cardShadow = isDark
            ? '0 24px 60px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.08)'
            : '0 20px 50px rgba(15, 23, 42, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.85)';
        const titleColor = isDark ? '#f8fafc' : '#0f172a';
        const descColor = isDark ? '#94a3b8' : '#475569';
        const iconBg = isDark ? 'rgba(239, 68, 68, 0.16)' : 'rgba(239, 68, 68, 0.12)';
        const iconBorder = isDark ? 'rgba(248, 113, 113, 0.30)' : 'rgba(220, 38, 38, 0.22)';
        const iconColor = isDark ? '#f87171' : '#dc2626';
        const cancelBg = isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(15, 23, 42, 0.05)';
        const cancelBorder = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.12)';
        const cancelColor = isDark ? '#e2e8f0' : '#334155';

        overlay.innerHTML = `
            <div class="arka-logout-card" style="
                background: ${cardBg};
                border: ${cardBorder};
                box-shadow: ${cardShadow};
                backdrop-filter: blur(24px) saturate(160%);
                -webkit-backdrop-filter: blur(24px) saturate(160%);
            ">
                <div style="
                    width: 48px;
                    height: 48px;
                    margin: 0 auto 14px;
                    border-radius: 14px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    background: ${iconBg};
                    border: 1px solid ${iconBorder};
                    color: ${iconColor};
                ">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
                        <polyline points="16 17 21 12 16 7"/>
                        <line x1="21" y1="12" x2="9" y2="12"/>
                    </svg>
                </div>
                <h3 style="margin: 0 0 6px; font-size: 18px; font-weight: 700; color: ${titleColor}; letter-spacing: -0.01em;">
                    Logout Akun?
                </h3>
                <p style="margin: 0 0 22px; font-size: 13.5px; line-height: 1.5; color: ${descColor};">
                    Apakah Anda yakin ingin keluar dari sistem?
                </p>
                <div style="display: flex; gap: 10px;">
                    <button type="button" id="arka-logout-cancel-btn" class="arka-logout-btn" style="
                        background: ${cancelBg};
                        border: 1px solid ${cancelBorder};
                        color: ${cancelColor};
                    ">Batal</button>
                    <button type="button" id="arka-logout-confirm-btn" class="arka-logout-btn" style="
                        background: linear-gradient(135deg, rgba(239, 68, 68, 0.92), rgba(220, 38, 38, 0.92));
                        border: 1px solid rgba(248, 113, 113, 0.45);
                        color: #ffffff;
                        box-shadow: 0 8px 20px rgba(220, 38, 38, 0.28);
                    ">Ya, Logout</button>
                </div>
            </div>
        `;

        document.body.appendChild(overlay);

        const cleanup = (confirmed) => {
            document.removeEventListener('keydown', onKeyDown);
            if (overlay.parentNode) overlay.remove();
            resolve({ isConfirmed: confirmed });
        };

        const onKeyDown = (e) => {
            if (e.key === 'Escape') cleanup(false);
        };

        document.addEventListener('keydown', onKeyDown);
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) cleanup(false);
        });
        document.getElementById('arka-logout-cancel-btn').addEventListener('click', () => cleanup(false));
        document.getElementById('arka-logout-confirm-btn').addEventListener('click', () => cleanup(true));
        document.getElementById('arka-logout-confirm-btn').focus();
    });
}
window.showLogoutConfirmModal = showLogoutConfirmModal;

// Logout
async function logout() {
    // Show confirmation dialog
    const result = await showLogoutConfirmModal();

    // If user confirmed logout
    if (result.isConfirmed) {
        // Immediately mark offline in realtime presence
        window.__chatPresenceUnloading = true;
        if (window.__globalChatWs) {
            try { window.__globalChatWs.close(1000, 'Logout'); } catch (_) {}
            window.__globalChatWs = null;
        }
        // Stop session keep-alive first
        if (typeof stopSessionKeepalive === 'function') {
            stopSessionKeepalive();
        }
        
        // Stop session status checker
        if (typeof stopSessionStatusChecker === 'function') {
            stopSessionStatusChecker();
        }
        
        if (typeof clearSessionId === 'function') {
            clearSessionId();
        }

        try {
            // Get JTI from token before clearing
            const token = localStorage.getItem('jwt_token');
            let jti = null;
            
            if (token) {
                try {
                    const payload = JSON.parse(atob(token.split('.')[1]));
                    jti = payload.jti;
                    console.log('[Logout] JTI from token:', jti);
                } catch (e) {
                    console.log('[Logout] Could not decode JWT:', e.message);
                }
            }
            
            // Fire-and-forget: Log logout for audit trail + invalidate session
            const sessionToken = localStorage.getItem('sessionToken');
            API.post('/api/auth/logout', { sessionToken: sessionToken }).catch(() => {
                // Silent fail - we're logging out anyway
            });
            
            // Invalidate session in active_sessions table
            if (jti) {
                fetch('/api/logout', {
                    method: 'POST',
                    keepalive: true,
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${token}`
                    },
                    body: JSON.stringify({ session_id: jti })
                }).catch(err => {
                    console.error('[Logout] Error invalidating session:', err);
                    // Continue anyway - don't block logout
                });
            }
        } catch (_) {
            // Ignore
        }
        
        // Clear auth immediately without waiting for API calls
        API.clearAuth();
        localStorage.removeItem('sessionToken');
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        localStorage.removeItem('current_session_id');
        localStorage.removeItem('jwt_token');
        localStorage.removeItem('user_password'); // Clear stored password on logout
        try { sessionStorage.removeItem('user_password'); } catch (e) {}
        currentUser = null;
        
        // Redirect immediately (session invalidation happens server-side)
        window.location.href = '/login';
    }
}

/**
 * Helper to get pretty role labels based on role ID or permissions
 */
function getRoleLabel(user) {
    if (!user) return 'User';
    if (user.permissions && user.permissions.includes('IS_MODERATOR') && user.role === 'super_admin') {
        return 'Developer';
    }
    return window.formatRoleDisplay(user.role);
}

/**
 * Updates all user info in the UI (current header, sidebar, profile modal)
 */
function updateUserUI() {
    if (!currentUser) return;

    const roleLabel = getRoleLabel(currentUser);

    // Update user name displays (use username from auth, fallback to name or email)
    document.querySelectorAll('[data-user-name]').forEach(el => {
        let displayName = 'User';
        if (currentUser.name && !/moderator|super_admin|admin/i.test(currentUser.name)) {
            displayName = currentUser.name;
        } else if (currentUser.username && !/moderator|super_admin|^admin/i.test(currentUser.username)) {
            displayName = currentUser.username;
        } else if (currentUser.email) {
            displayName = currentUser.email.split('@')[0];
        } else if (currentUser.name || currentUser.username) {
            displayName = currentUser.name || currentUser.username;
        }
        el.textContent = displayName;
    });

    // Update user name initials
    document.querySelectorAll('[data-user-name-initials]').forEach(el => {
        const name = currentUser.name || currentUser.username || 'User';
        const initials = name.split(' ').map(n => n[0]).join('').toUpperCase().substring(0, 2);
        el.textContent = initials;
    });

    // Update user email displays
    document.querySelectorAll('[data-user-email]').forEach(el => {
        el.textContent = currentUser.email;
    });

    // Update user username displays
    document.querySelectorAll('[data-user-username]').forEach(el => {
        el.textContent = `@${currentUser.username || (currentUser.email ? currentUser.email.split('@')[0] : 'user')}`;
    });

    // Update avatar (use stored avatar if available, fallback to generated)
    document.querySelectorAll('[data-user-avatar]').forEach(el => {
        const avatarUrl = currentUser.avatar && currentUser.avatar.trim() 
            ? currentUser.avatar
            : `https://ui-avatars.com/api/?name=${encodeURIComponent(currentUser.name || currentUser.username || 'User')}&background=6366f1&color=fff&size=200`;
        el.src = avatarUrl;
    });

    // Update role badge and label
    document.querySelectorAll('[data-user-role], [data-user-role-label]').forEach(el => {
        el.textContent = roleLabel;

        if (el.hasAttribute('data-user-role')) {
            // Apply different styles based on role
            let styles = 'text-[10px] px-2 py-0.5 rounded-full border ';
            if (roleLabel === 'Super Admin') {
                styles += 'bg-indigo-500/20 text-indigo-400 border-indigo-500/30';
            } else if (window.isModeratorRole(currentUser.role)) {
                styles += 'bg-purple-500/20 text-purple-400 border-purple-500/30';
            } else {
                styles += 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30';
            }
            el.className = styles;
        }
    });

    // Update zona display
    document.querySelectorAll('[data-user-zona]').forEach(el => {
        el.textContent = currentUser.zonas ? currentUser.zonas.nama : 'Semua Zona';
    });

    // Show/hide role-scoped elements. A guard may contain a comma-separated
    // list, e.g. data-role="super_admin,moderator".
    document.querySelectorAll('[data-role]').forEach(el => {
        const allowedRoles = el.getAttribute('data-role').split(',').map(role => role.trim());
        const userIsMod = window.isModeratorRole(currentUser.role);
        const isAllowed = allowedRoles.includes(currentUser.role)
            || (userIsMod && (allowedRoles.includes('moderator') || allowedRoles.includes('super_admin')));
        
        // Debug logging for dashboard
        if (el.textContent.includes('Dashboard')) {
        }
        
        if (!isAllowed) {
            if (el.tagName === 'OPTION') el.remove();
            else el.style.display = 'none';
        } else {
            el.style.display = '';
        }
    });

    // Handle Granular Permissions
    document.querySelectorAll('[data-permission]').forEach(el => {
        const requiredPerm = el.getAttribute('data-permission');
        const hasPerm = hasPermission(requiredPerm);
        if (!hasPerm) {
            if (el.tagName === 'OPTION') el.remove();
            else el.style.display = 'none';
        } else {
            el.style.display = '';
        }
    });

    // Hide elements only for admin zona
    document.querySelectorAll('[data-role="admin_zona"]').forEach(el => {
        const isAllowed = currentUser.role === 'admin_zona';
        if (!isAllowed) {
            if (el.tagName === 'OPTION') el.remove();
            else el.style.display = 'none';
        } else {
            el.style.display = '';
        }
    });

    // Sidebar & Layout Logic
    const sidebar = document.getElementById('sidebar');
    const mainContent = document.querySelector('main');
    const headerLogout = document.getElementById('header-logout-btn');
    const headerRequest = document.getElementById('header-request-btn');

    if (currentUser.role === 'admin_zona' || currentUser.role === 'marketing') {
        // Admin Zona & Marketing: Full-width, no sidebar
        document.body.classList.add('no-sidebar-layout');
        if (sidebar) {
            sidebar.classList.add('hidden');
            sidebar.style.display = 'none';
        }
        const mainTarget = mainContent || document.getElementById('main-content');
        if (mainTarget) {
            mainTarget.classList.remove('ml-64');
            mainTarget.style.marginLeft = '0';
            mainTarget.style.width = '100%';
        }
        if (headerLogout && currentUser.role === 'admin_zona') headerLogout.classList.replace('hidden', 'flex');
        if (headerRequest && currentUser.role === 'admin_zona') headerRequest.classList.replace('hidden', 'flex');
    } else {
        // Super Admin / Moderator: Show sidebar, use offset
        if (sidebar) {
            sidebar.classList.remove('hidden');
            sidebar.style.display = 'flex';
        }
        if (mainContent) {
            mainContent.classList.add('ml-64');
            mainContent.style.marginLeft = '';
        }
    }

    // RELEASE CLOAK
    // Use transition for premium feel
    document.documentElement.style.transition = 'opacity 0.5s ease-in-out';
    document.documentElement.style.opacity = '1';
    document.documentElement.classList.remove('auth-loading');
}

/**
 * Toggles the user profile dropdown menu
 */
function toggleUserMenu() {
    const menu = document.getElementById('user-menu');
    if (!menu) return;

    if (menu.classList.contains('invisible')) {
        menu.classList.remove('invisible', 'opacity-0', 'translate-y-2');
        menu.classList.add('opacity-100', 'translate-y-0');
    } else {
        menu.classList.add('invisible', 'opacity-0', 'translate-y-2');
        menu.classList.remove('opacity-100', 'translate-y-0');
    }
}

/**
 * Handles clicks outside the user menu to close it
 */
document.addEventListener('click', (e) => {
    const dropdown = document.getElementById('user-profile-dropdown');
    const menu = document.getElementById('user-menu');
    if (dropdown && !dropdown.contains(e.target)) {
        if (menu && !menu.classList.contains('invisible')) {
            menu.classList.add('invisible', 'opacity-0', 'translate-y-2');
            menu.classList.remove('opacity-100', 'translate-y-0');
        }
    }
});

/**
 * Opens the profile detail modal
 */
function openProfileDetail() {
    const modal = document.getElementById('profile-detail-modal');
    if (!modal) return;

    // Close dropdown first
    toggleUserMenu();

    // Populate modal data (Refresh from currentUser first)
    updateUserUI();

    // Show modal
    modal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
}

/**
 * Closes the profile detail modal
 */
function closeProfileDetail() {
    const modal = document.getElementById('profile-detail-modal');
    if (!modal) return;
    modal.classList.add('hidden');
    document.body.style.overflow = '';
}

// Check if current user is Super Admin
function isSuperAdmin() {
    return window.isAdminOrModeratorRole(currentUser?.role);
}

function hasPermission(perm) {
    if (!currentUser) return false;
    if (window.isModeratorRole(currentUser.role)) return true;
    if (currentUser.role === 'super_admin' && perm !== 'manage_users') return true;
    return currentUser.permissions && currentUser.permissions.includes(perm);
}

// Helper: Get zone label from currentUser or zona list
function getZoneLabel(zonaId) {
    if (window._zonaCache) {
        const z = window._zonaCache.find(z => z.id === zonaId);
        if (z) return z.nama;
    }
    return `Zona ${zonaId}`;
}

// Global Realtime Presence WebSocket (/ws/chat)
// Keeps every logged-in user marked "Online" (green dot) across all pages in real-time
(function initGlobalChatPresence() {
    if (typeof window === 'undefined' || window.__globalChatPresenceInit) return;
    const p = window.location.pathname || '';
    if (p === '/' || p === '/login' || p === '/index.html' || p === '/forgot-password' || p === '/reset-password') return;

    const getJwt = () => localStorage.getItem('jwt_token') || localStorage.getItem('token') || '';
    if (!getJwt()) return;

    window.__globalChatPresenceInit = true;
    window.__chatOnlineUserIds = window.__chatOnlineUserIds || [];

    function closePresenceWs() {
        window.__chatPresenceUnloading = true;
        if (window.__globalChatWs) {
            try {
                if (window.__globalChatWs.readyState === WebSocket.OPEN || window.__globalChatWs.readyState === WebSocket.CONNECTING) {
                    window.__globalChatWs.close(1000, 'Page closed');
                }
            } catch (_) {}
        }
    }

    window.addEventListener('pagehide', closePresenceWs);
    window.addEventListener('beforeunload', closePresenceWs);

    function connect() {
        if (window.__chatPresenceUnloading) return;
        const token = getJwt();
        if (!token) return;
        const existing = window.__globalChatWs;
        if (existing && (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)) {
            return;
        }
        try {
            const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            const ws = new WebSocket(`${proto}//${window.location.host}/ws/chat?token=${encodeURIComponent(token)}`);
            window.__globalChatWs = ws;

            ws.onopen = () => {
                window.dispatchEvent(new CustomEvent('chat-ws-status', { detail: { online: true } }));
            };

            ws.onmessage = (evt) => {
                try {
                    const data = JSON.parse(evt.data);
                    if (data && data.type === 'maintenance_force_logout') {
                        if (typeof window.showMaintenanceCountdownLogout === 'function') {
                            window.showMaintenanceCountdownLogout(data.reason);
                        }
                        return;
                    }
                    if (data && data.type === 'session_taken_over') {
                        const mySid = localStorage.getItem('current_session_id');
                        if (!data.newSessionId || mySid !== data.newSessionId) {
                            ['jwt_token', 'token', 'sessionToken', 'user', 'current_session_id', 'user_password'].forEach((k) => {
                                try { localStorage.removeItem(k); } catch (_) {}
                            });
                            window.location.href = '/login';
                            return;
                        }
                    }
                    if (data && data.type === 'security_announcement') {
                        window.dispatchEvent(new CustomEvent('announcement-updated', { detail: data }));
                        showSecurityLoginToast(data);
                        return;
                    }
                    if (data && data.type === 'presence' && Array.isArray(data.userIds)) {
                        window.__chatOnlineUserIds = data.userIds.map(String);
                    }
                    window.dispatchEvent(new CustomEvent('chat-ws-message', { detail: data }));
                } catch (_) {}
            };

            ws.onclose = () => {
                window.dispatchEvent(new CustomEvent('chat-ws-status', { detail: { online: false } }));
                if (!window.__chatPresenceUnloading && getJwt()) {
                    setTimeout(connect, 3000);
                }
            };
        } catch (_) {}
    }

    function showSecurityLoginToast(data) {
        const old = document.getElementById('security-login-toast');
        if (old) old.remove();

        const esc = (v) => String(v || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const toast = document.createElement('div');
        toast.id = 'security-login-toast';
        toast.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:25000;width:360px;max-width:calc(100vw - 32px);border-radius:16px;padding:14px 16px 17px;overflow:hidden;background:#151b2e;border:1px solid rgba(245,158,11,0.38);box-shadow:0 20px 50px rgba(0,0,0,0.55);color:#f8fafc;font-family:Inter,"Segoe UI",sans-serif;display:flex;align-items:flex-start;gap:12px;will-change:opacity,transform;';

        toast.innerHTML = `
            <div style="width:38px;height:38px;border-radius:11px;background:rgba(245,158,11,0.16);border:1px solid rgba(245,158,11,0.32);color:#fbbf24;display:flex;align-items:center;justify-content:center;font-size:16px;flex-shrink:0;">
                <i class="fas fa-shield-alt"></i>
            </div>
            <div style="flex:1;min-width:0;">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
                    <span style="font-size:13.5px;font-weight:700;color:#f8fafc;">${esc(data.title || 'Percobaan Login Terdeteksi')}</span>
                    <button type="button" id="slt-close-btn" style="background:transparent;border:none;color:#94a3b8;cursor:pointer;font-size:15px;line-height:1;padding:2px;">&times;</button>
                </div>
                <div style="font-size:12px;color:#cbd5e1;line-height:1.5;">
                    <div><i class="fas fa-map-marker-alt" style="color:#818cf8;width:14px;"></i> ${esc(data.attemptLocation || 'Lokasi tidak diketahui')}</div>
                    <div><i class="fas fa-clock" style="color:#818cf8;width:14px;"></i> ${esc(data.attemptTimeWib || '')}</div>
                </div>
                <button type="button" id="slt-open-ann-btn" style="margin-top:8px;padding:5px 10px;border-radius:8px;border:1px solid rgba(129,140,248,0.35);background:rgba(99,102,241,0.16);color:#c7d2fe;font-size:11.5px;font-weight:600;cursor:pointer;">
                    Lihat Pengumuman
                </button>
            </div>
            <div style="position:absolute;left:0;right:0;bottom:0;height:3px;background:rgba(148,163,184,0.14);">
                <div id="slt-progress-bar" style="height:100%;width:100%;background:linear-gradient(90deg,#f59e0b,#fbbf24);transform-origin:left center;will-change:transform;"></div>
            </div>
        `;

        document.body.appendChild(toast);
        if (typeof toast.animate === 'function') {
            toast.animate(
                [
                    { opacity: 0, transform: 'translate3d(72px, 0, 0)' },
                    { opacity: 1, transform: 'translate3d(0, 0, 0)' }
                ],
                { duration: 300, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'forwards' }
            );
        }

        let dismissed = false;
        const dismiss = () => {
            if (dismissed) return;
            dismissed = true;
            if (typeof toast.animate === 'function') {
                const anim = toast.animate(
                    [
                        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
                        { opacity: 0, transform: 'translate3d(72px, 0, 0)' }
                    ],
                    { duration: 240, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' }
                );
                anim.onfinish = () => toast.remove();
            } else {
                toast.remove();
            }
        };

        const bar = document.getElementById('slt-progress-bar');
        let barAnim = null;
        if (bar && typeof bar.animate === 'function') {
            barAnim = bar.animate(
                [{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }],
                { duration: 7000, easing: 'linear', fill: 'forwards' }
            );
            barAnim.onfinish = () => dismiss();
            toast.addEventListener('mouseenter', () => { try { barAnim.pause(); } catch (_) {} });
            toast.addEventListener('mouseleave', () => { try { barAnim.play(); } catch (_) {} });
        } else {
            setTimeout(dismiss, 7000);
        }

        document.getElementById('slt-close-btn')?.addEventListener('click', dismiss);
        document.getElementById('slt-open-ann-btn')?.addEventListener('click', () => {
            dismiss();
            if (typeof window.openAnnouncementInboxModal === 'function') {
                window.openAnnouncementInboxModal();
            }
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', connect);
    } else {
        connect();
    }

    // Popup countdown 30 detik sebelum auto-logout saat mode maintenance aktif (kecuali developer/moderator)
    window.showMaintenanceCountdownLogout = function () {
        try {
            let role = String((window.currentUser && window.currentUser.role) || '').trim().toLowerCase();
            if (!role) {
                const raw = localStorage.getItem('user') || localStorage.getItem('user_info');
                if (raw) role = String(JSON.parse(raw).role || '').trim().toLowerCase();
            }
            if (!role) {
                const tok = localStorage.getItem('jwt_token') || localStorage.getItem('token');
                if (tok && tok.split('.').length === 3) {
                    const payload = JSON.parse(atob(tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
                    if (payload && payload.role) role = String(payload.role).trim().toLowerCase();
                }
            }
            if (role === 'developer' || role === 'moderator') return;
        } catch (_) {}

        if (window.__maintenanceCountdownActive) return;
        window.__maintenanceCountdownActive = true;

        if (typeof window.stopSessionStatusChecker === 'function') {
            try { window.stopSessionStatusChecker(); } catch (_) {}
        }

        function doFinalLogout() {
            ['jwt_token', 'token', 'sessionToken', 'user', 'current_session_id', 'user_password'].forEach((k) => {
                try { localStorage.removeItem(k); } catch (_) {}
            });
            window.location.href = '/login';
        }

        const existing = document.getElementById('maintenance-countdown-overlay');
        if (existing) existing.remove();

        const overlay = document.createElement('div');
        overlay.id = 'maintenance-countdown-overlay';
        overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(4,8,20,0.72);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);font-family:Inter,"Segoe UI",sans-serif;';

        overlay.innerHTML = `
            <style>
                @keyframes mcCardIn { from { opacity:0; transform:translateY(10px) scale(0.97); } to { opacity:1; transform:translateY(0) scale(1); } }
                #mc-card {
                    width:100%; max-width:420px; border-radius:24px; padding:30px 26px 24px;
                    background:rgba(18,22,36,0.96);
                    border:1px solid rgba(148,163,184,0.16);
                    box-shadow:0 24px 64px rgba(0,0,0,0.6), inset 0 1px 0 rgba(255,255,255,0.06);
                    color:#f8fafc; text-align:center; animation:mcCardIn 0.22s ease-out;
                }
                #mc-icon-wrap {
                    width:58px; height:58px; margin:0 auto 18px; border-radius:18px;
                    display:flex; align-items:center; justify-content:center; font-size:23px;
                    color:#a5b4fc; background:rgba(99,102,241,0.14);
                    border:1px solid rgba(129,140,248,0.24);
                }
                #mc-progress-track {
                    width:100%; height:4px; border-radius:999px; background:rgba(148,163,184,0.14);
                    overflow:hidden; margin:22px 0 20px;
                }
                #mc-progress-bar {
                    height:100%; width:100%; border-radius:999px;
                    background:linear-gradient(90deg, #6366f1, #818cf8);
                    transform-origin:left center;
                    will-change:transform;
                }
                #mc-ok-btn {
                    width:100%; padding:12px 18px; border:none; border-radius:14px;
                    background:#6366f1;
                    color:#fff; font-size:14px; font-weight:600; cursor:pointer;
                    box-shadow:0 8px 20px rgba(99,102,241,0.28);
                    transition:transform 0.15s ease, background 0.15s ease;
                }
                #mc-ok-btn:hover { transform:translateY(-1px); background:#4f46e5; }
            </style>
            <div id="mc-card">
                <div id="mc-icon-wrap"><i class="fas fa-tools"></i></div>
                <div style="font-size:19px;font-weight:700;letter-spacing:-0.01em;margin-bottom:8px;">System Maintenance</div>
                <div style="font-size:13.5px;line-height:1.6;color:#94a3b8;">
                    Anda akan dikeluarkan sementara karena sistem sedang dalam pemeliharaan. Silakan login kembali setelah selesai.
                </div>
                <div id="mc-progress-track"><div id="mc-progress-bar"></div></div>
                <button type="button" id="mc-ok-btn">Baik</button>
            </div>
        `;

        document.body.appendChild(overlay);

        const DURATION_MS = 30 * 1000;
        const startTs = performance.now();
        const barEl = document.getElementById('mc-progress-bar');
        const okBtn = document.getElementById('mc-ok-btn');
        let rafId = null;
        let done = false;

        function tick(now) {
            if (done) return;
            const elapsed = now - startTs;
            const ratio = Math.max(0, 1 - elapsed / DURATION_MS);
            if (barEl) barEl.style.transform = `scaleX(${ratio})`;
            if (elapsed >= DURATION_MS) {
                done = true;
                doFinalLogout();
                return;
            }
            rafId = requestAnimationFrame(tick);
        }
        rafId = requestAnimationFrame(tick);

        if (okBtn) {
            okBtn.addEventListener('click', () => {
                done = true;
                if (rafId) cancelAnimationFrame(rafId);
                doFinalLogout();
            });
        }
    };

    // Watchdog sesi per-device (fallback jika halaman tidak memuat session-status-checker.js)
    if (!window.__authSessionWatchdogStarted) {
        window.__authSessionWatchdogStarted = true;
        let checking = false;
        async function verifyActiveSession() {
            if (checking || window.__maintenanceCountdownActive || typeof window.initializeSessionStatusChecker === 'function') return;
            const tok = getJwt();
            if (!tok) return;
            checking = true;
            try {
                const res = await fetch('/api/auth/me', {
                    headers: { 'Authorization': `Bearer ${tok}` }
                });
                const curRole = String((window.currentUser && window.currentUser.role) || '').trim().toLowerCase();
                if (curRole === 'developer' || curRole === 'moderator') return;
                if (res.status === 503) {
                    const body = await res.json().catch(() => ({}));
                    window.showMaintenanceCountdownLogout(body.message || body.error);
                    return;
                }
                if (res.status === 401 || res.status === 403) {
                    ['jwt_token', 'token', 'sessionToken', 'user', 'current_session_id', 'user_password'].forEach((k) => {
                        try { localStorage.removeItem(k); } catch (_) {}
                    });
                    window.location.href = '/login';
                }
            } catch (_) {
            } finally {
                checking = false;
            }
        }
        setInterval(verifyActiveSession, 20000);
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) verifyActiveSession();
        });
        window.addEventListener('focus', verifyActiveSession);
        window.addEventListener('pagehide', () => {
            const tok = getJwt();
            if (!tok || typeof navigator.sendBeacon !== 'function') return;
            try {
                navigator.sendBeacon(
                    '/api/sessions/tab-close',
                    new Blob([JSON.stringify({ token: tok })], { type: 'application/json' })
                );
            } catch (_) {}
        });
    }
})();
