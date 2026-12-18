/**
 * Maintenance Mode Banner Component
 * Displays maintenance notification to all users
 * Handles real-time updates via WebSocket/polling
 */

class MaintenanceBanner {
    constructor(options = {}) {
        this.options = {
            pollInterval: 5000, // Check every 5 seconds for near-instant banner hide/show
            showBanner: true,
            autoHideAfterEnd: true,
            ...options
        };
        
        this.bannerElement = null;
        this.pollTimer = null;
        this.maintenanceActive = false;
        this.maintenanceData = null;
    }

    /**
     * Initialize banner
     */
    async init() {
        console.log('[MaintenanceBanner] Initializing...');
        
        // Check initial status
        await this.checkMaintenanceStatus();
        
        // Start polling
        this.startPolling();
        
        // Listen for WebSocket updates if available
        this.setupWebSocketListener();
    }

    /**
     * Check current maintenance status
     */
    async checkMaintenanceStatus() {
        try {
            const response = await fetch('/api/maintenance/status', {
                method: 'GET',
                cache: 'no-store',
                headers: {
                    'Content-Type': 'application/json'
                }
            });

            const data = await response.json();
            
            if (data.isActive) {
                this.showMaintenanceBanner(data);
            } else {
                this.hideMaintenanceBanner();
                const loginNotice = document.getElementById('maintenance-notice');
                if (loginNotice) {
                    loginNotice.style.display = 'none';
                    loginNotice.classList.add('hidden');
                }
            }

            this.maintenanceActive = data.isActive;
            this.maintenanceData = data;

        } catch (err) {
            console.error('[MaintenanceBanner] Status check error:', err.message);
        }
    }

    /**
     * Show maintenance banner
     */
    showMaintenanceBanner(data) {
        if (this.bannerElement) {
            return; // Already shown
        }

        console.log('[MaintenanceBanner] Showing banner');

        const startedAt = data.startedAt ? new Date(data.startedAt) : new Date();
        const elapsedText = this.formatElapsedTime(startedAt);
        const customDesc = (data.description && String(data.description).trim())
            || (data.reason && !/^system maintenance$/i.test(String(data.reason).trim()) ? String(data.reason).trim() : '');
        const subtitleText = customDesc || 'Layanan sementara dibatasi untuk peningkatan performa & keamanan.';

        const banner = document.createElement('div');
        banner.id = 'maintenance-banner';
        banner.className = 'maintenance-banner maintenance-banner-warning';
        banner.innerHTML = `
            <div class="maintenance-banner-container">
                <div class="maintenance-banner-heartbeat">
                    <div class="heartbeat-dot"></div>
                </div>
                <div class="maintenance-banner-content">
                    <div class="maintenance-banner-title">
                        Pemeliharaan Sistem Sedang Berlangsung
                    </div>
                    <div class="maintenance-banner-message">${this.escapeHtml(subtitleText)}</div>
                </div>
                <div class="maintenance-banner-timer">
                    <span class="maintenance-banner-timer-label">Berlangsung</span>
                    <div id="maintenance-countdown" class="maintenance-countdown">
                        ${elapsedText}
                    </div>
                </div>
            </div>
        `;

        document.body.insertBefore(banner, document.body.firstChild);
        this.bannerElement = banner;

        this.startElapsedTimer(startedAt);
    }

    escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    /**
     * Hide maintenance banner
     */
    hideMaintenanceBanner() {
        if (!this.bannerElement) {
            return;
        }

        console.log('[MaintenanceBanner] Hiding banner with slide-up animation');
        
        // Add slide-up animation class
        this.bannerElement.classList.add('maintenance-banner-fade-out');
        
        setTimeout(() => {
            if (this.bannerElement && this.bannerElement.parentNode) {
                this.bannerElement.parentNode.removeChild(this.bannerElement);
            }
            this.bannerElement = null;
            this.restorePagePadding();
        }, 400);
    }

    /**
     * Hide banner manually (user clicked close)
     */
    hideBannerManual() {
        this.hideMaintenanceBanner();
        // Don't stop polling - maintenance status might change
    }

    /**
     * Start polling for maintenance status
     */
    startPolling() {
        this.pollTimer = setInterval(() => {
            this.checkMaintenanceStatus();
        }, this.options.pollInterval);

        console.log(`[MaintenanceBanner] Polling started (${this.options.pollInterval}ms)`);
    }

    /**
     * Stop polling
     */
    stopPolling() {
        if (this.pollTimer) {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
            console.log('[MaintenanceBanner] Polling stopped');
        }
    }

    /**
     * Start elapsed count-up timer
     */
    startElapsedTimer(startedAt) {
        const updateElapsed = () => {
            if (!this.bannerElement) return;
            const countdownEl = document.getElementById('maintenance-countdown');
            if (countdownEl) {
                countdownEl.textContent = this.formatElapsedTime(startedAt);
            }
        };

        updateElapsed();
        const countdownInterval = setInterval(updateElapsed, 1000);
        if (this.bannerElement) {
            this.bannerElement._countdownInterval = countdownInterval;
        }
    }

    /**
     * Format elapsed maintenance duration
     */
    formatElapsedTime(startedAt) {
        const startMs = startedAt instanceof Date && !isNaN(startedAt.getTime()) ? startedAt.getTime() : Date.now();
        const elapsedMs = Math.max(0, Date.now() - startMs);
        const totalSeconds = Math.floor(elapsedMs / 1000);
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;

        const mm = String(minutes).padStart(2, '0');
        const ss = String(seconds).padStart(2, '0');
        if (hours > 0) {
            return `${hours}j ${mm}m ${ss}s`;
        }
        return `${mm}m ${ss}s`;
    }

    /**
     * Adjust page padding for banner
     */
    adjustPagePadding() {
        if (this.bannerElement) {
            const bannerHeight = this.bannerElement.offsetHeight;
            document.body.style.paddingTop = bannerHeight + 'px';
        }
    }

    /**
     * Restore page padding
     */
    restorePagePadding() {
        document.body.style.paddingTop = '0px';
    }

    /**
     * Setup WebSocket listener for real-time updates
     */
    setupWebSocketListener() {
        try {
            const token = localStorage.getItem('jwt_token') || localStorage.getItem('token');
            if (!token) {
                console.log('[MaintenanceBanner] No token available, skipping WebSocket connection');
                return;
            }

            // Build WebSocket URL
            const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            const wsUrl = `${protocol}//${window.location.host}/ws/maintenance?token=${token}`;

            console.log('[MaintenanceBanner] Connecting to WebSocket...');

            const ws = new WebSocket(wsUrl);

            ws.onopen = () => {
                console.log('[MaintenanceBanner] WebSocket connected');
                window.maintenanceWebSocket = ws;
                
                // Request current status
                ws.send(JSON.stringify({ type: 'request_status' }));
            };

            ws.onmessage = (event) => {
                try {
                    const message = JSON.parse(event.data);

                    if (message.type === 'maintenance_status') {
                        // Initial status on connection
                        console.log('[MaintenanceBanner] Received maintenance status via WebSocket');
                        if (message.data.isActive) {
                            this.showMaintenanceBanner(message.data);
                            this.maintenanceActive = true;
                        } else {
                            this.hideMaintenanceBanner();
                            this.maintenanceActive = false;
                        }
                    } else if (message.type === 'maintenance_status_changed') {
                        // Status changed
                        console.log('[MaintenanceBanner] Maintenance status changed via WebSocket');
                        if (message.data.isActive) {
                            this.showMaintenanceBanner(message.data);
                            this.maintenanceActive = true;
                        } else {
                            this.hideMaintenanceBanner();
                            this.maintenanceActive = false;
                        }
                    } else if (message.type === 'forced_logout') {
                        // User is being forced to logout
                        console.log('[MaintenanceBanner] Forced logout received via WebSocket');
                        this.handleForcedLogout(message.reason);
                    } else if (message.type === 'notification') {
                        // Generic notification
                        console.log('[MaintenanceBanner] Notification received:', message.title);
                        this.showNotification(message);
                    } else if (message.type === 'pong') {
                        // Heartbeat response
                        console.log('[MaintenanceBanner] Heartbeat pong received');
                    }
                } catch (err) {
                    console.error('[MaintenanceBanner] WebSocket message parse error:', err.message);
                }
            };

            ws.onerror = (error) => {
                console.error('[MaintenanceBanner] WebSocket error:', error);
            };

            ws.onclose = () => {
                console.log('[MaintenanceBanner] WebSocket closed, will retry polling');
                window.maintenanceWebSocket = null;
                // Polling will continue to keep banner up-to-date
            };

            // Send heartbeat every 30 seconds
            setInterval(() => {
                if (window.maintenanceWebSocket && window.maintenanceWebSocket.readyState === 1) {
                    window.maintenanceWebSocket.send(JSON.stringify({ type: 'ping' }));
                }
            }, 30000);

        } catch (err) {
            console.error('[MaintenanceBanner] WebSocket setup error:', err.message);
        }
    }

    /**
     * Handle forced logout message
     */
    handleForcedLogout(reason) {
        console.log('[MaintenanceBanner] Handling forced logout, reason:', reason);
        if (typeof window.showMaintenanceCountdownLogout === 'function') {
            window.showMaintenanceCountdownLogout(reason);
            return;
        }
        try {
            let role = String((window.currentUser && window.currentUser.role) || '').trim().toLowerCase();
            if (!role) {
                const raw = localStorage.getItem('user') || localStorage.getItem('user_info');
                if (raw) role = String(JSON.parse(raw).role || '').trim().toLowerCase();
            }
            if (role === 'developer' || role === 'moderator') return;
        } catch (_) {}

        localStorage.removeItem('token');
        localStorage.removeItem('jwt_token');
        localStorage.removeItem('userEmail');
        localStorage.removeItem('userRole');
        window.location.href = '/login';
    }

    /**
     * Show generic notification
     */
    showNotification(notification) {
        // Use browser notification if available
        if ('Notification' in window && Notification.permission === 'granted') {
            new Notification(notification.title, {
                body: notification.message,
                icon: '/img/logo.png'
            });
        }

        // Also log in console
        console.log(`[${notification.notificationType}] ${notification.title}: ${notification.message}`);
    }

    /**
     * Destroy banner and cleanup
     */
    destroy() {
        this.stopPolling();
        this.hideMaintenanceBanner();
        console.log('[MaintenanceBanner] Destroyed');
    }
}

// Global instance
let maintenanceBanner = null;

/**
 * Initialize maintenance banner on page load
 */
document.addEventListener('DOMContentLoaded', () => {
    maintenanceBanner = new MaintenanceBanner();
    maintenanceBanner.init();
});

// Cleanup on page unload
window.addEventListener('beforeunload', () => {
    if (maintenanceBanner) {
        maintenanceBanner.destroy();
    }
});
