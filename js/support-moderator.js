// ============================================
// Support Ticketing - Moderator Dashboard
// ============================================

// Only declare variables once
if (!window.__supportVarsInitialized) {
    window.__supportVarsInitialized = true;

    window.currentTab = 'active';
    window.currentPage = 1;
    window.currentLimit = 20;
    window.currentStatus = 'all';
    window.currentZona = '';
    window.currentSearch = '';
    window.totalPages = 1;
    window.zonasMap = {}; // Cache for zona lookup

    // Cache keys
    window.CACHE_TICKETS = 'support_moderator_tickets';
    window.CACHE_STATS = 'support_moderator_stats';
    window.CACHE_ZONAS = 'support_zonas';
    window.CACHE_TIMESTAMP = 'support_cache_timestamp';
    window.CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

} // End of variable initialization guard

// SPA-aware initialization
async function initSupportPage() {
    console.log('[Support] initSupportPage() called');
    console.log('[Support] Current page:', window.location.pathname);
    
    // Sidebar is now consistently 16rem across all pages via sidebar.js
    // No special width adjustments needed
    
    // Check if DOM is ready - wait for key elements
    const ticketsContainer = document.getElementById('ticketsContainer');
    if (!ticketsContainer) {
        await new Promise(resolve => setTimeout(resolve, 200));
    }
    
    // Initialize auth
    await initAuth();
    
    // Check if currentUser is loaded
    if (!currentUser) {
        document.body.innerHTML = '<div style="padding: 20px; color: red;">Error: Failed to authenticate</div>';
        return;
    }
    // Load zonas in background (non-blocking)
    loadZonas().catch(err => {});
    
    // Hormati tab dari URL (?tab=history / ?tab=active), mis. setelah
    // status tiket diubah dari halaman detail.
    const tabFromUrl = new URLSearchParams(window.location.search).get('tab');
    if (tabFromUrl === 'active' || tabFromUrl === 'history') {
        setActiveTab(tabFromUrl);
    }
    
    // Display cached data immediately
    const cachedTickets = getCache(window.CACHE_TICKETS);
    const cachedStats = getCache(window.CACHE_STATS);
    
    if (cachedTickets && cachedStats) {
        renderTickets(cachedTickets);
        updateCachedStats(cachedStats);
        updatePagination();
    }
    
    // Fetch fresh data in background
    const startTime = performance.now();
    Promise.all([
        loadStats(),
        loadTickets()
    ]).then(() => {
        const loadTime = (performance.now() - startTime).toFixed(0);
        console.log('[Support] Data loaded in', loadTime, 'ms');
    }).catch(err => {
        console.error('[Support] Error loading data:', err);
    });
    // Setup event listeners - filter langsung diterapkan (auto-load).
    // Pakai properti on* agar aman kalau initSupportPage terpanggil >1x
    // (listener tidak menumpuk).
    const searchInput = document.getElementById('searchInput');
    const filterStatus = document.getElementById('filterStatus');
    const filterZona = document.getElementById('filterZona');

    if (searchInput) {
        searchInput.oninput = debounce(() => {
            window.currentSearch = searchInput.value;
            window.currentPage = 1;
            loadTickets();
        }, 300);
    }

    if (filterStatus) {
        filterStatus.onchange = () => {
            const nilai = filterStatus.value;
            window.currentStatus = nilai;
            window.currentPage = 1;

            // Samakan tab dengan status yang dipilih supaya hasil tidak kosong
            // (tab "Tiket Aktif" hanya Open/Answered, "History" hanya Resolved/Closed).
            if (nilai === 'Resolved' || nilai === 'Closed') {
                setActiveTab('history');
            } else if (nilai === 'Open' || nilai === 'Answered') {
                setActiveTab('active');
            }

            loadTickets();
        };
    }

    if (filterZona) {
        filterZona.onchange = () => {
            window.currentZona = filterZona.value;
            window.currentPage = 1;
            loadTickets();
        };
    }
} // End of variable and function initialization guard

// Listen for both direct page load and SPA navigation
document.addEventListener('DOMContentLoaded', async () => {
    await initSupportPage();
});

// Also listen for SPA page load event - with timeout to ensure function exists
setTimeout(() => {
    if (typeof initSupportPage === 'function' && document.readyState === 'complete') {
        initSupportPage().catch(err => {});
    }
}, 100);

// Cache management functions
function setCache(key, value, duration = window.CACHE_DURATION) {
    try {
        const data = {
            value: value,
            timestamp: Date.now(),
            duration: duration
        };
        localStorage.setItem(key, JSON.stringify(data));
    } catch (err) {
    }
}

function getCache(key) {
    try {
        const item = localStorage.getItem(key);
        if (!item) return null;
        
        const data = JSON.parse(item);
        const isExpired = (Date.now() - data.timestamp) > data.duration;
        
        if (isExpired) {
            localStorage.removeItem(key);
            return null;
        }
        return data.value;
    } catch (err) {
        return null;
    }
}

function clearCache(key) {
    try {
        localStorage.removeItem(key);
    } catch (err) {
    }
}

function updateCachedStats(stats) {
    document.getElementById('statTotal').textContent = stats.total || 0;
    document.getElementById('statOpen').textContent = stats.open || 0;
    document.getElementById('statAnswered').textContent = stats.answered || 0;
    document.getElementById('statResolved').textContent = stats.resolved || 0;
    document.getElementById('statClosed').textContent = stats.closed || 0;
}

async function loadZonas() {
    try {
        const token = localStorage.getItem('jwt_token');
        const response = await fetch(`${CONFIG.API_URL}/api/zonas`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        
        if (response.ok) {
            const data = await response.json();
            const zonas = data.zonas || data.data || [];
            // Create map: zona_id (id) -> zona_name (nama)
            zonas.forEach(zona => {
                window.zonasMap[zona.id] = zona.nama;
            });
            // Populate filter dropdown AFTER we have the map
            await populateZonaFilter(zonas);
        }
    } catch (error) {
    }
}

async function populateZonaFilter(zonas) {
    const filterZona = document.getElementById('filterZona');
    if (!filterZona) return;
    
    // Load all tickets to get unique zonas
    try {
        const token = localStorage.getItem('jwt_token');
        const response = await fetch(`${CONFIG.API_URL}/api/support/tickets?limit=1000`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        
        if (response.ok) {
            const data = await response.json();
            const tickets = data.tickets || [];
            
            // Get unique zona_ids from tickets
            const uniqueZonaIds = [...new Set(tickets.map(t => t.zona_id))].sort((a, b) => a - b);
            // Clear existing options except first
            while (filterZona.options.length > 1) {
                filterZona.remove(1);
            }
            
            // Add options for zonas that have tickets
            uniqueZonaIds.forEach(zonaId => {
                const zonaName = window.zonasMap[zonaId] || `Zona ${zonaId}`;
                const option = document.createElement('option');
                option.value = zonaId;
                option.textContent = zonaName;
                filterZona.appendChild(option);
            });
        }
    } catch (error) {
    }
}

function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

function setActiveTab(tab) {
    window.currentTab = tab;
    document.querySelectorAll('.tab-btn').forEach(btn => {
        const onclick = btn.getAttribute('onclick') || '';
        btn.classList.toggle('active', onclick.includes(`'${tab}'`));
    });
}

function switchTab(event, tab) {
    window.currentPage = 1;
    setActiveTab(tab);

    // Filter status di server dinetralkan supaya tidak bentrok dengan tab.
    window.currentStatus = 'all';
    const filterStatus = document.getElementById('filterStatus');
    if (filterStatus) filterStatus.value = 'all';

    // Render instan dari cache agar perpindahan ke History Tiket / Tiket Aktif langsung muncul tanpa menunggu jaringan
    if (!window.currentSearch && !window.currentZona && typeof getCache === 'function') {
        const cached = getCache(CACHE_TICKETS);
        if (Array.isArray(cached) && cached.length > 0) {
            renderTickets(cached);
            updatePagination();
        }
    }

    loadTickets();
}

async function loadStats() {
    try {
        const token = localStorage.getItem('jwt_token');
        
        if (!token) {
            return;
        }

        const response = await fetch('/api/support/tickets/stats', {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!response.ok) {
            const error = await response.json().catch(() => ({}));
            throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();
        const stats = data.stats || {};

        // Cache stats
        setCache(window.CACHE_STATS, stats);
        
        // Update UI
        updateCachedStats(stats);
    } catch (error) {
        // Don't break on stats error, continue to load tickets
    }
}

async function loadTickets() {
    try {
        const token = localStorage.getItem('jwt_token');
        
        if (!token) {
            throw new Error('No JWT token found');
        }

        const params = new URLSearchParams({
            page: window.currentPage,
            limit: window.currentLimit,
            ...(window.currentStatus !== 'all' && { status: window.currentStatus }),
            ...(window.currentZona && { zona_id: window.currentZona }),
            ...(window.currentSearch && { search: window.currentSearch })
        });

        const url = `/api/support/tickets?${params}`;
        console.log('[Support] Fetching tickets from:', url);
        
        // Add timeout
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 10000);

        const response = await fetch(url, {
            headers: { 'Authorization': `Bearer ${token}` },
            signal: controller.signal
        });

        clearTimeout(timeoutId);
        console.log('[Support] Response status:', response.status);
        
        if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            throw new Error(`HTTP ${response.status}: ${errorData.error || 'Unknown'}`);
        }

        const data = await response.json();
        console.log('[Support] Response data:', data);
        
        const tickets = data.tickets || [];
        const pagination = data.pagination || {};

        console.log('[Support] Loaded', tickets.length, 'tickets');

        window.totalPages = pagination.pages || 1;
        
        // Cache tickets only if no filters applied (cache the main list)
        if (!window.currentSearch && !window.currentZona && window.currentStatus === 'all') {
            setCache(CACHE_TICKETS, tickets);
        }
        renderTickets(tickets);
        updatePagination();

    } catch (error) {
        console.error('[Support] loadTickets error:', error);
        const container = document.getElementById('ticketsContainer');
        if (!container) {
            return;
        }
        
        container.style.minHeight = '200px';
        container.style.display = 'flex';
        container.style.alignItems = 'center';
        container.style.justifyContent = 'center';
        container.innerHTML = `
            <tr>
                <td colspan="7" style="text-align: center; color: #ef4444; padding: 48px 16px;">
                    <div style="margin-bottom: 12px;">
                        <i class="fas fa-exclamation-triangle" style="font-size: 24px;"></i>
                    </div>
                    <div style="font-weight: 500;">${error.message}</div>
                    <div style="font-size: 12px; color: #6b7280; margin-top: 8px;">Check browser console for more details</div>
                </td>
            </tr>
        `;
    }
}

function renderTickets(tickets) {
    const container = document.getElementById('ticketsContainer');

    if (!container) {
        return;
    }

    // Check dark mode
    const isDarkMode = localStorage.getItem('dark_mode_enabled') === 'true';
    const textColor = isDarkMode ? '#f1f5f9' : '#1f2937';
    const secondaryTextColor = isDarkMode ? '#cbd5e1' : '#6b7280';
    const bgHover = isDarkMode ? '#334155' : '#f9fafb';
    const bgDefault = isDarkMode ? 'transparent' : 'white';
    const borderColor = isDarkMode ? '#475569' : '#e5e7eb';

    // Filter tickets based on current tab
    let filteredTickets = tickets;
    if (window.currentTab === 'active') {
        // Show only active statuses
        filteredTickets = tickets.filter(t => 
            ['Open', 'Answered'].includes(t.status)
        );
    } else if (window.currentTab === 'history') {
        // Show only history statuses
        filteredTickets = tickets.filter(t => 
            ['Resolved', 'Closed'].includes(t.status)
        );
    }

    if (filteredTickets.length === 0) {
        container.innerHTML = `
            <tr>
                <td colspan="7" style="padding: 48px 16px; text-align: center; background: ${bgDefault}; border-bottom: 1px solid ${borderColor};">
                    <div class="empty-state" style="padding: 0; color: ${secondaryTextColor};">
                        <div class="empty-state-icon">📭</div>
                        <div>Tidak ada tiket ditemukan</div>
                    </div>
                </td>
            </tr>
        `;
        return;
    }

    const html = filteredTickets.map(ticket => {
        const priorityClass = (ticket.priority || 'medium').toLowerCase();
        const statusClass = (ticket.status || 'open').toLowerCase().replace(/\s+/g, '-');
        
        // Get zona name - extract number from zona_name if available, else use zona_id
        let zonaDisplay = 'N/A';
        if (ticket.zona_name) {
            const match = ticket.zona_name.match(/(\d+)/);
            if (match) {
                zonaDisplay = 'Zona ' + (match[1].replace(/^0+/, '') || '0');
            } else {
                zonaDisplay = ticket.zona_name;
            }
        } else if (window.zonasMap[ticket.zona_id]) {
            const zonaName = window.zonasMap[ticket.zona_id];
            const match = zonaName.match(/(\d+)/);
            if (match) {
                zonaDisplay = 'Zona ' + (match[1].replace(/^0+/, '') || '0');
            } else {
                zonaDisplay = zonaName;
            }
        }
        
        // Get relative time from created_at
        const relativeTime = getRelativeTime(ticket.created_at);
        
        return `
            <tr style="border-bottom: 1px solid ${borderColor}; cursor: pointer; transition: background 0.2s; background: ${bgDefault};" onclick="openTicket('${ticket.id}')" onmouseover="this.style.background='${bgHover}'" onmouseout="this.style.background='${bgDefault}'">
                <td style="padding: 12px 16px; font-weight: 500; color: ${textColor};">${ticket.ticket_number || 'N/A'}</td>
                <td style="padding: 12px 16px; color: ${textColor}; max-width: 400px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${ticket.subject}">${ticket.subject || 'N/A'}</td>
                <td style="padding: 12px 16px; color: ${secondaryTextColor}; font-size: 14px;">${zonaDisplay}</td>
                <td style="padding: 12px 16px;">
                    <div style="display: flex; align-items: center; gap: 6px;">
                        <span style="width: 4px; height: 20px; border-radius: 2px; background: ${getPriorityColor(priorityClass)}; display: inline-block;"></span>
                        <span style="font-size: 13px; color: ${secondaryTextColor};">${ticket.priority || 'Medium'}</span>
                    </div>
                </td>
                <td style="padding: 12px 16px;">
                    <span style="display: inline-block; padding: 4px 10px; border-radius: 6px; font-size: 11px; font-weight: 600; text-transform: uppercase; background: ${getStatusBgDarkMode(statusClass, isDarkMode)}; color: ${getStatusColorDarkMode(statusClass, isDarkMode)};">
                        ${ticket.status || 'Open'}
                    </span>
                </td>
                <td style="padding: 12px 16px; font-size: 13px; color: ${secondaryTextColor};">${relativeTime}</td>
                <td style="padding: 12px 16px; text-align: center;">
                    <button class="btn btn-primary btn-sm" onclick="event.stopPropagation(); openTicket('${ticket.id}')">
                        <i class="fas fa-arrow-right"></i>
                    </button>
                </td>
            </tr>
        `;
    }).join('');
    
    container.innerHTML = html;
}

// Dark mode helper functions for status styling
function getStatusBgDarkMode(status, isDarkMode) {
    if (!isDarkMode) {
        const map = {
            'open': '#fee2e2',
            'answered': '#dbeafe',
            'in-progress': '#fef3c7',
            'resolved': '#dcfce7',
            'closed': '#f3f4f6'
        };
        return map[status] || '#dbeafe';
    } else {
        const map = {
            'open': '#7f1d1d',
            'answered': '#0c2d6b',
            'in-progress': '#78350f',
            'resolved': '#14532d',
            'closed': '#374151'
        };
        return map[status] || '#0c2d6b';
    }
}

function getStatusColorDarkMode(status, isDarkMode) {
    if (!isDarkMode) {
        const map = {
            'open': '#991b1b',
            'answered': '#1e40af',
            'in-progress': '#92400e',
            'resolved': '#166534',
            'closed': '#374151'
        };
        return map[status] || '#1e40af';
    } else {
        const map = {
            'open': '#fecaca',
            'answered': '#93c5fd',
            'in-progress': '#fcd34d',
            'resolved': '#86efac',
            'closed': '#d1d5db'
        };
        return map[status] || '#93c5fd';
    }
}

function getPriorityColor(priority) {
    const colors = {
        'low': '#3b82f6',
        'medium': '#f59e0b',
        'high': '#ef4444',
        'urgent': '#7c3aed'
    };
    return colors[priority] || colors['medium'];
}

function getStatusBg(status) {
    const colors = {
        'open': '#fee2e2',
        'in-progress': '#fef3c7',
        'answered': '#dbeafe',
        'resolved': '#dcfce7',
        'closed': '#f3f4f6'
    };
    return colors[status] || colors['open'];
}

function getStatusColor(status) {
    const colors = {
        'open': '#991b1b',
        'in-progress': '#92400e',
        'answered': '#1e40af',
        'resolved': '#166534',
        'closed': '#374151'
    };
    return colors[status] || colors['open'];
}

function updatePagination() {
    const info = `Halaman ${window.currentPage} dari ${window.totalPages}`;
    document.getElementById('paginationInfo').textContent = info;

    const prevBtn = document.getElementById('btnPrevPage');
    const nextBtn = document.getElementById('btnNextPage');
    
    if (prevBtn) prevBtn.disabled = window.currentPage <= 1;
    if (nextBtn) nextBtn.disabled = window.currentPage >= window.totalPages;
}

function nextPage() {
    if (window.currentPage < window.totalPages) {
        window.currentPage++;
        loadTickets();
        window.scrollTo(0, 0);
    }
}

function previousPage() {
    if (window.currentPage > 1) {
        window.currentPage--;
        loadTickets();
        window.scrollTo(0, 0);
    }
}

function openTicket(ticketId) {
    window.location.href = `/support-ticket-detail-moderator.html?id=${ticketId}`;
}

function formatUserId(userId) {
    if (!userId) return '-';
    return userId.substring(0, 8);
}

function getRelativeTime(dateString) {
    if (typeof formatRelativeId === 'function') {
        return formatRelativeId(dateString);
    }
    return '-';
}






// ========== APPLY FILTERS FUNCTION (Terapkan Button) ==========
/**
 * Apply all filters and load tickets
 * Called when user clicks "Terapkan" button
 */
function applyModeratorFilters() {
    // Get current filter values from inputs
    const searchInput = document.getElementById('searchInput');
    const filterStatus = document.getElementById('filterStatus');
    const filterZona = document.getElementById('filterZona');
    
    // Store values in window variables
    if (searchInput) {
        window.currentSearch = searchInput.value;
    }
    if (filterStatus) {
        window.currentStatus = filterStatus.value;
    }
    if (filterZona) {
        window.currentZona = filterZona.value;
    }
    
    // Reset to first page and load data
    window.currentPage = 1;
    loadTickets();
}

/**
 * Reset all filters to default
 */
function resetModeratorFilters() {
    const searchInput = document.getElementById('searchInput');
    const filterStatus = document.getElementById('filterStatus');
    const filterZona = document.getElementById('filterZona');
    
    if (searchInput) searchInput.value = '';
    if (filterStatus) filterStatus.value = 'all';
    if (filterZona) filterZona.value = '';
    
    window.currentSearch = '';
    window.currentStatus = 'all';
    window.currentZona = '';
    window.currentPage = 1;
    
    loadTickets();
}
