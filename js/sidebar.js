/**
 * Sidebar Component - Clean Implementation
 * Single source of truth for sidebar styling and structure
 * All menu items render with IDENTICAL height, padding, and font-size
 */

(function() {
    console.log('[SIDEBAR] Initializing clean sidebar...');

    // Hook untuk unit test (regresi highlight menu aktif)
    window.SidebarInternals = {
        applyItemActiveStyle: (item, isActive, colors, isChild) =>
            applyItemActiveStyle(item, isActive, colors, isChild),
        isMenuItemActive: (href, pathOverride) => isMenuItemActive(href, pathOverride)
    };

    // INJECT SIDEBAR CSS IMMEDIATELY (Global - all pages)
    (function injectGlobalSidebarCSS() {
        if (document.getElementById('sidebar-css-global')) return;

        // Inject logo-data.css if not already loaded
        if (!document.querySelector('link[href*="logo-data.css"]')) {
            const logoLink = document.createElement('link');
            logoLink.rel = 'stylesheet';
            logoLink.href = '/css/logo-data.css';
            document.head.appendChild(logoLink);
        }

        // Inject Cinzel font for sidebar brand text
        if (!document.querySelector('link[href*="Cinzel"]')) {
            const fontLink = document.createElement('link');
            fontLink.rel = 'stylesheet';
            fontLink.href = 'https://fonts.googleapis.com/css2?family=Cinzel:wght@400;600&display=swap';
            document.head.appendChild(fontLink);
        }
        
        const css = `
            /* SVG Icon Styling for Sidebar */
            .sidebar-menu-icon {
                width: 1.2rem;
                height: 1.2rem;
                display: inline-block;
                flex-shrink: 0;
            }

            /* Ensure active items have position relative */
            .sidebar-item.active,
            .sidebar-child-item.active {
                position: relative !important;
            }

            /* Light, crisp Inter weight matching reference sidebar */
            .sidebar-nav {
                -webkit-font-smoothing: antialiased;
                -moz-osx-font-smoothing: grayscale;
            }

            .sidebar-item > span:last-child,
            .sidebar-dropdown-btn > span:nth-child(2),
            .sidebar-child-item > span:last-child {
                font-weight: 400 !important;
                letter-spacing: -0.01em;
            }

            .sidebar-item.active > span:last-child,
            .sidebar-child-item.active > span:last-child {
                font-weight: 500 !important;
            }

            /* ANKA sidebar logo dark mode toggle */
            html[data-dark-mode="true"] .logo-anka-light { display: none !important; }
            html[data-dark-mode="true"] .logo-anka-dark  { display: block !important; }
            html:not([data-dark-mode="true"]) .logo-anka-light { display: block !important; }
            html:not([data-dark-mode="true"]) .logo-anka-dark  { display: none !important; }

            /* ANKA Logo styling for sidebar */
            .logo-anka-sidebar {
                background-image: url('data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22%3E%3Crect width=%22100%22 height=%22100%22 fill=%22%233D3C6B%22/%3E%3Ctext x=%2250%22 y=%2270%22 font-size=%2260%22 font-weight=%22bold%22 fill=%22white%22 text-anchor=%22middle%22 font-family=%22Arial%22%3EA%3C/text%3E%3C/svg%3E') !important;
                background-size: contain !important;
                background-repeat: no-repeat !important;
                background-position: center !important;
            }

            /* Dark mode logo */
            html[data-dark-mode="true"] .logo-anka-sidebar {
                background-image: url('data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 100 100%22%3E%3Crect width=%22100%22 height=%22100%22 fill=%22%2360a5fa%22/%3E%3Ctext x=%2250%22 y=%2270%22 font-size=%2260%22 font-weight=%22bold%22 fill=%22white%22 text-anchor=%22middle%22 font-family=%22Arial%22%3EA%3C/text%3E%3C/svg%3E') !important;
            }
        `;
        
        const style = document.createElement('style');
        style.id = 'sidebar-css-global';
        style.textContent = css;
        document.head.appendChild(style);
        console.log('[SIDEBAR CSS] Global heartbeat CSS injected');
    })();

    // MENU CONFIGURATION
    const menuConfig = [
        {
            id: 'dashboard',
            category: 'UTAMA',
            label: 'Dashboard',
            icon: '<svg class="sidebar-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h3.5v-6a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v6H18a1 1 0 0 0 1-1V9.5"/></svg>',
            href: '/dashboard',
            children: []
        },
        {
            id: 'whatsapp',
            category: 'UTAMA',
            label: 'WhatsApp Messages',
            icon: '<svg class="sidebar-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.5v1.5"/><path d="M13.5 4.2A6 6 0 0 0 6 10v4.5l-1.8 2a.8.8 0 0 0 .6 1.3h14.4a.8.8 0 0 0 .6-1.3L18 14.5V10.5"/><circle cx="18.2" cy="5.8" r="2" fill="currentColor" stroke="none"/><path d="M9.8 20a2.2 2.2 0 0 0 4.4 0" fill="currentColor" stroke="none"/></svg>',
            href: '/notifikasi',
            children: []
        },
        {
            id: 'upload',
            category: 'UTAMA',
            label: 'Upload File',
            icon: '<svg class="sidebar-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4.2l2 2.5H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/><path d="M12 16v-6"/><path d="M9 12.5l3-3 3 3"/></svg>',
            href: '#',
            isDropdown: true,
            children: [
                { label: 'Upload Excel', icon: '<i class="fas fa-file-excel"></i>', href: '/excel' },
                { label: 'Upload Invoice PDF', icon: '<i class="fas fa-file-pdf"></i>', href: '/invoice' },
                { label: 'Upload Bukti Bayar', icon: '<i class="fas fa-receipt"></i>', href: '/buktibayar' },
                { label: 'Upload Faktur Pajak', icon: '<i class="fas fa-file-invoice"></i>', href: '/fakturpajak' }
            ]
        },
        {
            id: 'tools',
            category: 'UTAMA',
            label: 'Tools',
            icon: '<svg class="sidebar-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="12" rx="2"/><path d="M8.5 8V6a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v2"/><path d="M3 13.5h18"/><path d="M7.5 12v3"/><path d="M16.5 12v3"/></svg>',
            href: '#',
            isDropdown: true,
            children: [
                { label: 'Rename Faktur', icon: '<svg class="sidebar-menu-icon" viewBox="0 0 20 20" xmlns="http://www.w3.org/2000/svg" fill="currentColor"><rect x="0" fill="none" width="20" height="20"></rect><g><path d="M4 5H2v13h10v-2H4V5zm13.9-1.6l-1.3-1.3c-.4-.4-1.1-.5-1.6-.1l-1 1H5v12h9V9l4-4c.4-.5.3-1.2-.1-1.6zm-5.7 6l-2.5.9.9-2.5L15 3.4 16.6 5l-4.4 4.4z"></path></g></svg>', href: '/renamefaktur' },
                { label: 'Rename Invoice', icon: '<svg class="sidebar-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M9 15h6"/><path d="M9 11h6"/></svg>', href: '/renameinvoice' },
                { label: 'Rename Hijau', icon: '<svg class="sidebar-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="m9 15 2 2 4-4"/></svg>', href: '/renamehijau' },
                { label: 'Mutasi ke Excel', icon: '<i class="fas fa-file-excel"></i>', href: '/mutasi-excel' },
                { label: 'ANKA Form', icon: '<svg class="sidebar-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8"/><path d="M8 12h8"/><path d="M8 16h5"/></svg>', href: '/ankaform', developerOnly: true }
            ]
        },
        {
            id: 'management',
            category: 'UTAMA',
            label: 'Management',
            icon: '<svg class="sidebar-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
            href: '#',
            isDropdown: true,
            children: [
                { label: 'Pengguna', icon: '<svg class="sidebar-menu-icon" viewBox="0 0 31.192 31.192" fill="currentColor"><g><path d="M25.876,19.223c-0.645-1.428-4.576-2.667-4.576-2.667c-2.096-0.738-2.11-1.477-2.11-1.477 c-4.122,8.125-7.253,0.022-7.253,0.022c-0.286,1.097-4.528,2.382-4.528,2.382c-1.236,0.477-1.762,1.194-1.762,1.194 c-1.835,2.716-2.05,8.767-2.05,8.767c0.026,1.382,0.622,1.526,0.622,1.526c4.215,1.883,10.829,2.215,10.829,2.215 c6.791,0.144,11.734-1.93,11.734-1.93c0.716-0.451,0.738-0.809,0.738-0.809C28.02,24.109,25.876,19.223,25.876,19.223z M18.589,26.881h-2.013v2.054h-1.749v-2.054h-2.038V25.13h2.039v-1.993h1.749v1.993h2.013L18.589,26.881L18.589,26.881z"></path><path d="M10.898,10.786c0.316,2.613,2.563,5.319,4.604,5.319c2.34,0,4.571-2.844,4.919-5.319c0.13-0.095,0.346-0.322,0.426-0.836 c0,0,0.501-1.792-0.163-1.602c0.231-0.688,0.998-3.379-0.487-5.052c0,0-0.696-0.948-2.386-1.451 c-0.058-0.051-0.119-0.1-0.188-0.147c0,0,0.039,0.043,0.092,0.119c-0.095-0.028-0.196-0.051-0.298-0.076 c-0.092-0.096-0.195-0.194-0.313-0.302c0,0,0.105,0.105,0.226,0.283C17.286,1.71,17.243,1.7,17.197,1.691 c-0.077-0.117-0.17-0.238-0.287-0.359c0,0,0.048,0.092,0.113,0.242c-0.31-0.228-0.935-0.76-0.935-1.35c0,0-0.393,0.184-0.623,0.517 c0.092-0.276,0.242-0.533,0.49-0.741c0,0-0.26,0.132-0.497,0.418c-0.182,0.104-0.606,0.392-0.749,0.903l-0.132-0.067 c0.067-0.147,0.159-0.298,0.284-0.454c0,0-0.183,0.163-0.342,0.425L14.246,1.09c0.081-0.152,0.188-0.307,0.331-0.461 c0,0-0.145,0.113-0.3,0.304c0.046-0.176,0.037-0.378-0.513,0.222c0,0-2.468,1.07-3.18,3.288c0,0-0.421,1,0.136,3.945 c-0.792-0.376-0.251,1.561-0.251,1.561C10.548,10.465,10.765,10.692,10.898,10.786z M10.85,9.736c0,0.003,0,0.003,0,0.003 S10.85,9.739,10.85,9.736z M15.384,0.517c-0.118,0.167-0.225,0.376-0.273,0.628l-0.086-0.034 C15.09,0.897,15.204,0.693,15.384,0.517z"></path></g></svg>', href: '/user' },
                { label: 'Token', icon: '<i class="fas fa-key"></i>', href: '/token-setup' },
                { label: 'Toko', icon: '<svg class="sidebar-menu-icon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="currentColor"><path fill="none" d="M0 0h24v24H0z"></path><path d="M21 13v7a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-7H2v-2l1-5h18l1 5v2h-1zM5 13v6h14v-6H5zm1 1h8v3H6v-3zM3 3h18v2H3V3z"></path></svg>', href: '/toko' },
                { label: 'Zona', icon: '<i class="fas fa-map-marker-alt"></i>', href: '/zona' },
                { label: 'Kendaraan', icon: '<svg class="sidebar-menu-icon" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg" fill="currentColor"><g><path d="M489.121,100h-248.4c-12.641,0-22.881,10.24-22.881,22.88v246.56h118.468l0.733,0.002v-0.002h0.24 c0-3.84,0.318-7.6,0.959-10.88c5.199-30,31.199-51.84,61.68-51.84c30.48,0,56.48,21.84,61.68,51.6 c0.641,3.52,0.961,7.28,0.961,11.12h30.879c10.24,0,18.56-8.32,18.56-18.64V122.88C512,110.24,501.76,100,489.121,100z M464,160v32 H272v-32H464z M272,224h192v32H272V224z"></path><path d="M39.359,152.56L0,265.44v104h39.992l0.248,0.002v-0.002h0.24c0-3.84,0.32-7.6,0.959-10.88 c5.281-30,31.201-51.84,61.682-51.84c30.478,0,56.478,21.84,61.68,51.6c0.639,3.36,0.959,6.96,0.959,11.12h33.041V138H61.039 C51.52,138,42.961,143.76,39.359,152.56z M169.121,245.2c0,5.6-4.48,10-10.082,10H50.721c-7.121,0-12-7.2-9.281-13.76L62.801,174 c1.52-3.76,5.199-6.24,9.279-6.24h86.959c5.602,0,10.082,4.48,10.082,10V245.2z"></path><path d="M103.121,326.72c-20.961,0-38.48,15.28-41.922,35.28c-0.478,2.32-0.719,4.88-0.719,7.44 c0,23.44,19.119,42.56,42.641,42.56c23.6,0,42.638-19.12,42.638-42.56c0-2.56-0.16-5.12-0.638-7.44 C141.68,342,124.16,326.72,103.121,326.72z"></path><path d="M399.92,326.72c-21.041,0-38.48,15.28-42,35.28c-0.4,2.32-0.639,4.88-0.639,7.44 c0,23.44,19.119,42.56,42.639,42.56c23.6,0,42.64-19.12,42.64-42.56c0-2.56-0.16-5.12-0.64-7.44 C438.4,342,420.961,326.72,399.92,326.72z"></path></g></svg>', href: '/kendaraan' }
            ]
        },
        {
            id: 'system',
            category: 'UTAMA',
            label: 'System',
            icon: '<svg class="sidebar-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="3.5" width="19" height="13.5" rx="2.5"/><circle cx="12" cy="14" r="1.1" fill="currentColor" stroke="none"/><path d="M9.5 17l-1 4"/><path d="M14.5 17l1 4"/><path d="M7 21h10"/></svg>',
            href: '#',
            isDropdown: true,
            children: [
                { label: 'Monitoring', icon: '<svg class="sidebar-menu-icon" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg" fill="currentColor"><path d="M23,28L23,28c-1.1,0-2.1-0.7-2.5-1.8c0-0.1,0-0.2-0.1-0.2h-8.9c0,0.1,0,0.2-0.1,0.2C11.1,27.3,10.1,28,9,28h0 c-0.6,0-1,0.4-1,1s0.4,1,1,1h14c0.6,0,1-0.4,1-1S23.6,28,23,28z"></path><g><path d="M11,13v-2c-1.7,0-3,1.3-3,3s1.3,3,3,3s3-1.3,3-3h-2C11.4,14,11,13.6,11,13z"></path><path d="M27,3H5C3.3,3,2,4.3,2,6v15c0,1.7,1.3,3,3,3h6.9h8.1H27c1.7,0,3-1.3,3-3V6C30,4.3,28.7,3,27,3z M16,14c0,2.8-2.2,5-5,5 s-5-2.2-5-5s2.2-5,5-5c0-0.6,0.4-1,1-1c2.8,0,5,2.2,5,5C17,13.6,16.6,14,16,14z M25,16h-2c-0.6,0-1-0.4-1-1s0.4-1,1-1h2 c0.6,0,1,0.4,1,1S25.6,16,25,16z M25,13h-5c-0.6,0-1-0.4-1-1s0.4-1,1-1h5c0.6,0,1,0.4,1,1S25.6,13,25,13z"></path></g></svg>', href: '/monitoring.html' },
                { label: 'Audit Logs', icon: '<svg class="sidebar-menu-icon" viewBox="0 0 399.997 399.997" fill="currentColor"><g><g><g><path d="M366.684,24.971H33.316C14.945,24.971,0,39.917,0,58.288V275.56c0,18.371,14.945,33.317,33.316,33.317h107.412 l-20.387,44.955c-2.105,4.643-1.709,10.037,1.053,14.321c2.762,4.285,7.51,6.873,12.607,6.873h131.996c0.006,0,0.014,0,0.02,0 c8.285,0,15-6.715,15-15c0-2.493-0.605-4.848-1.686-6.916l-20.062-44.233h107.412c18.371,0,33.316-14.946,33.316-33.317V58.288 C400,39.917,385.055,24.971,366.684,24.971z M370,275.561c0,1.829-1.488,3.316-3.316,3.316H235.998h-71.996H33.316 c-1.828,0-3.316-1.487-3.316-3.316V58.288c0-1.829,1.488-3.317,3.316-3.317h333.367c1.828,0,3.316,1.488,3.316,3.317L370,275.561 L370,275.561z"></path><path d="M320.624,69.329c-16.198,0-29.374,13.178-29.374,29.376c0,1.495,0.114,2.964,0.33,4.4l-68.61,40.032 c-5.35-5.575-12.864-9.057-21.184-9.057c-10.379,0-19.513,5.416-24.737,13.564l-68.428-26.781 c0.082-0.889,0.129-1.787,0.129-2.696c0-16.198-13.176-29.377-29.374-29.377S50,101.969,50,118.167 c0,16.198,13.178,29.375,29.376,29.375c8.132,0,15.501-3.324,20.827-8.681l72.457,28.359 c1.854,14.425,14.204,25.611,29.126,25.611c16.198,0,29.376-13.178,29.376-29.375c0-0.704-0.037-1.401-0.084-2.092l69.938-40.808 c5.203,4.674,12.076,7.525,19.606,7.525c16.198,0,29.376-13.178,29.376-29.376C349.999,82.507,336.822,69.329,320.624,69.329z M79.376,127.714c-5.265,0-9.547-4.283-9.547-9.547c0-5.265,4.282-9.548,9.547-9.548c5.262,0,9.546,4.283,9.546,9.548 C88.922,123.431,84.638,127.714,79.376,127.714z M201.786,173.002c-5.266,0-9.547-4.282-9.547-9.546 c0-5.265,4.281-9.547,9.547-9.547c5.266,0,9.547,4.283,9.547,9.547C211.333,168.72,207.052,173.002,201.786,173.002z M320.624,108.252c-5.263,0-9.548-4.283-9.548-9.547c0-5.264,4.285-9.548,9.548-9.548c5.264,0,9.547,4.284,9.547,9.548 C330.171,103.969,325.888,108.252,320.624,108.252z"></path><path d="M300.41,139.172l-58.462,34.111c-2.02,18.901-17.13,33.942-36.061,35.861v51.674h134.89V139.195 c-5.938,3.434-12.816,5.41-20.153,5.41C313.469,144.604,306.515,142.708,300.41,139.172z"></path><path d="M163.189,180.851l-60.974-23.864c-6.677,4.603-14.568,7.079-22.84,7.079c-7.338,0-14.217-1.976-20.153-5.408v102.16 h134.889V208.61C179.548,205.781,167.568,195.063,163.189,180.851z"></path></g></g></g></svg>', href: '/logs' },
                { label: 'Storage Handler', icon: '<i class="fas fa-database"></i>', href: '/penyimpanan' },
                { label: 'Backup Manager', icon: '<svg class="sidebar-menu-icon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="currentColor"><path d="M0 3C0 2.44772 0.447715 2 1 2H23C23.5523 2 24 2.44772 24 3V5C24 5.55228 23.5523 6 23 6H1C0.447715 6 0 5.55228 0 5V3Z"></path><path fill-rule="evenodd" clip-rule="evenodd" d="M2 9C2 8.44772 2.44772 8 3 8H21C21.5523 8 22 8.44772 22 9V19C22 20.6569 20.6569 22 19 22H5C3.34315 22 2 20.6569 2 19V9ZM10 11C9.44771 11 9 11.4477 9 12C9 12.5523 9.44771 13 10 13H14C14.5523 13 15 12.5523 15 12C15 11.4477 14.5523 11 14 11H10Z"></path></svg>', href: '/backup' },
                { label: 'Bot WA & Notifikasi', icon: '<i class="fas fa-robot"></i>', href: '/whatsapp-bot' },
                { label: 'Sesi & Perangkat', icon: '<i class="fas fa-laptop-house"></i>', href: '/developer/sessions', developerOnly: true }
            ]
        },
        {
            id: 'chat',
            category: 'KOMUNIKASI',
            label: 'Chat Internal',
            icon: '<svg class="sidebar-menu-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
            href: '/chat',
            children: []
        }
    ];

    // UNIFIED SIZING - ALL ITEMS IDENTICAL
    const STYLES = {
        // Menu item sizing (compact proportions matching reference)
        menuItemHeight: '2.2rem',           // ~35px
        submenuItemHeight: '1.75rem',       // 28px (rapat untuk submenu)
        menuItemPadding: '0.45rem 0.7rem',  // Compact padding
        submenuItemPadding: '0.25rem 0.7rem',
        menuItemGap: '0.65rem',             // Space between icon and text
        menuItemFontSize: '0.8125rem',      // 13px
        submenuItemFontSize: '0.75rem',     // 12px (smaller than parent)
        menuItemLineHeight: '1',            // No extra spacing
        
        // Icon sizing
        iconSize: '1rem',                   // 16px
        
        // Colors (Light Mode White-Blue Glass Default)
        isDark: false,
        bgColor: 'rgba(255, 255, 255, 0.62)',
        bgGradient: 'rgba(255, 255, 255, 0.62)',
        textColor: '#1e293b',
        textMutedColor: '#64748b',
        hoverBg: 'rgba(59, 130, 246, 0.12)',
        borderColor: 'rgba(15, 23, 42, 0.08)',
        activeTextColor: '#1d4ed8',
        indicatorColor: '#3b82f6',
        // Garis rail submenu (dropdown tree)
        railColor: 'rgba(15, 23, 42, 0.14)'
    };

    // INJECT SIDEBAR INTO DOM
    function getSidebarUserRole() {
        try {
            if (window.currentUser && window.currentUser.role) {
                return String(window.currentUser.role).trim().toLowerCase();
            }
            const raw = localStorage.getItem('user') || localStorage.getItem('user_info');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.role) return String(parsed.role).trim().toLowerCase();
            }
            const ssRole = sessionStorage.getItem('userRole');
            if (ssRole) return String(ssRole).trim().toLowerCase();
            const tok = localStorage.getItem('jwt_token') || localStorage.getItem('token');
            if (tok && tok.split('.').length === 3) {
                const payload = JSON.parse(atob(tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
                if (payload && payload.role) return String(payload.role).trim().toLowerCase();
            }
        } catch (_) {}
        return '';
    }

    function isDeveloperRole(role) {
        const r = String(role || '').trim().toLowerCase();
        return r === 'developer' || r === 'moderator';
    }

    function getFilteredMenuConfig(role) {
        if (role === 'marketing') return [];

        const isDev = isDeveloperRole(role);
        const baseConfig = menuConfig
            .filter((item) => !item.developerOnly || isDev)
            .map((item) => {
                if (!item.children || item.children.length === 0) return item;
                const children = item.children.filter((c) => !c.developerOnly || isDev);
                return { ...item, children };
            });

        if (role !== 'admin_anka') return baseConfig;

        const allowedManagement = ['/user', '/toko', '/zona', '/kendaraan'];
        const allowedSystem = ['/penyimpanan'];

        return baseConfig
            .map((item) => {
                if (item.id === 'management') {
                    const children = (item.children || []).filter((c) => allowedManagement.includes(c.href));
                    return { ...item, children };
                }
                if (item.id === 'system') {
                    const children = (item.children || []).filter((c) => allowedSystem.includes(c.href));
                    return { ...item, children };
                }
                return item;
            })
            .filter((item) => !item.isDropdown || (item.children && item.children.length > 0));
    }

    function renderSidebar() {
        console.log('[SIDEBAR] renderSidebar() called');
        
        const sidebar = document.getElementById('sidebar');
        if (!sidebar) {
            console.error('[SIDEBAR] ERROR: #sidebar element not found');
            return;
        }

        const userRole = getSidebarUserRole();
        if (userRole === 'marketing' || userRole === 'admin_zona') {
            sidebar.style.display = 'none';
            const mainEl = document.getElementById('main-content') || document.querySelector('main');
            if (mainEl) {
                mainEl.style.marginLeft = '0';
                mainEl.style.width = '100%';
            }
            return;
        }

        // Get dark mode state
        const isDarkMode = localStorage.getItem('dark_mode_enabled') === 'true';
        
        // Check if sidebar already rendered - if so, check if we need to re-render for dark mode or role change
        if (sidebar.getAttribute('data-rendered') === 'true') {
            const currentDarkMode = sidebar.getAttribute('data-dark-mode') === 'true';
            const currentRenderedRole = sidebar.getAttribute('data-role') || '';
            if (currentDarkMode === isDarkMode && currentRenderedRole === userRole) {
                // Dark mode & role haven't changed, just update active states
                console.log('[SIDEBAR] Sidebar already rendered, updating active states only');
                updateActiveMenuItem();
                return;
            } else {
                console.log('[SIDEBAR] Dark mode or role changed, re-rendering sidebar');
                sidebar.removeAttribute('data-rendered');
            }
        }

        const colors = isDarkMode ? {
            isDark: true,
            bgColor: 'rgba(17, 21, 30, 0.52)',
            bgGradient: 'rgba(17, 21, 30, 0.52)',
            textColor: '#f1f5f9',
            textMutedColor: '#9ca3af',
            hoverBg: 'rgba(99, 102, 241, 0.22)',
            borderColor: 'rgba(255, 255, 255, 0.09)',
            activeTextColor: '#ffffff',
            indicatorColor: '#a78bfa',
            // Garis rail submenu (dropdown tree) - dark
            railColor: 'rgba(255, 255, 255, 0.14)'
        } : STYLES;

        // Build menu HTML with category section headers
        const visibleMenu = getFilteredMenuConfig(userRole);
        let menuHTML = '';
        let lastCategory = null;
        for (const item of visibleMenu) {
            if (item.category && item.category !== lastCategory) {
                const isFirstCat = lastCategory === null;
                lastCategory = item.category;
                menuHTML += `
                    <div class="sidebar-category-label" style="
                        padding: ${isFirstCat ? '4px' : '14px'} 12px 4px;
                        font-size: 8.5px;
                        font-weight: 600;
                        letter-spacing: 0.09em;
                        text-transform: uppercase;
                        color: ${colors.textMutedColor};
                        opacity: 0.68;
                        user-select: none;
                    ">${item.category}</div>
                `;
            }
            if (item.isDropdown) {
                menuHTML += renderDropdown(item, colors);
            } else {
                menuHTML += renderMenuItem(item, colors);
            }
        }

        // Inject CSS into head
        injectSidebarCSS(colors);

        // Build complete sidebar HTML
        const sidebarHTML = `
            <div class="sidebar-container" style="
                position: fixed;
                top: 12px;
                left: 12px;
                width: 13.25rem;
                height: calc(100vh - 24px);
                background: ${colors.bgGradient || colors.bgColor};
                backdrop-filter: blur(18px) saturate(145%);
                -webkit-backdrop-filter: blur(18px) saturate(145%);
                border: 1px solid rgba(255, 255, 255, 0.09);
                border-radius: 18px;
                box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 14px 32px rgba(0, 0, 0, 0.35);
                display: flex;
                flex-direction: column;
                z-index: 1000;
                overflow: hidden;
                transition: background-color 0.3s ease, border-color 0.3s ease;
            ">
                <!-- Brand with ANKA Logo (transparent, no background box) -->
                <div style="
                    padding: 0.9rem 0.85rem 0.45rem;
                    border-bottom: none;
                    flex-shrink: 0;
                    height: 60px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                ">
                    <div class="logo-anka-light" style="width:128px;height:36px;background-size:contain;background-repeat:no-repeat;background-position:center;display:block;"></div>
                    <div class="logo-anka-dark" style="width:128px;height:36px;background-size:contain;background-repeat:no-repeat;background-position:center;display:none;"></div>
                </div>

                <!-- Navigation Menu -->
                <nav class="sidebar-nav" style="
                    flex: 1;
                    overflow-y: auto;
                    overflow-x: hidden;
                    padding: 0.55rem 0.55rem;
                    display: flex;
                    flex-direction: column;
                    gap: 0.25rem;
                ">
                    ${menuHTML}
                </nav>

                <!-- Footer Logout -->
                <div style="
                    padding: 0.65rem 0.65rem;
                    border-top: none;
                    flex-shrink: 0;
                    display: flex;
                    gap: 0.4rem;
                ">
                    <button type="button" onclick="logout()" title="Logout" style="
                        flex: 1;
                        min-height: 38px;
                        padding: 0.5rem 0.8rem;
                        background-color: transparent;
                        color: ${colors.isDark ? '#e2e8f0' : '#dc2626'};
                        border: 1px solid ${colors.isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(220, 38, 38, 0.22)'};
                        border-radius: 9999px;
                        cursor: pointer;
                        font-weight: 500;
                        font-size: 0.8125rem;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        gap: 0.5rem;
                        transition: background-color 0.2s ease, color 0.2s ease;
                    " onmouseover="this.style.backgroundColor='${colors.isDark ? 'rgba(239,68,68,0.16)' : 'rgba(239,68,68,0.10)'}';this.style.color='${colors.isDark ? '#fca5a5' : '#b91c1c'}';" onmouseout="this.style.backgroundColor='transparent';this.style.color='${colors.isDark ? '#e2e8f0' : '#dc2626'}';">
                        <i class="fas fa-sign-out-alt" aria-hidden="true"></i>
                        <span>Logout</span>
                    </button>
                    <button id="dark-mode-btn" onclick="toggleDarkMode()" title="Toggle Dark Mode" style="display:none;">
                        ${isDarkMode ? '☀️' : '🌙'}
                    </button>
                </div>
            </div>
        `;

        // Fade out, update, fade in for smooth transition
        sidebar.style.opacity = '0.9';
        sidebar.style.transition = 'opacity 0.15s ease';
        
        sidebar.innerHTML = sidebarHTML;
        sidebar.setAttribute('data-rendered', 'true');
        sidebar.setAttribute('data-role', userRole);
        sidebar.setAttribute('data-dark-mode', String(isDarkMode));

        // Log sidebar container width for verification
        const sidebarContainer = sidebar.querySelector('.sidebar-container');
        if (sidebarContainer) {
            console.log('[SIDEBAR] Sidebar container created:', {
                width: sidebarContainer.style.width,
                computedWidth: window.getComputedStyle(sidebarContainer).width
            });
        }

        // Fade back in
        setTimeout(() => {
            sidebar.style.opacity = '1';
        }, 50);

        // Adjust main content margin
        adjustMainContent();
        updateDropdownRailIndicators();
        refreshSidebarChatUnread();
        setupMobileSidebarDrawer(menuItems.length > 0);
    }

    function closeMobileSidebar() {
        document.body.classList.remove('mobile-sidebar-open');
    }

    function toggleMobileSidebar(force) {
        const next = typeof force === 'boolean'
            ? force
            : !document.body.classList.contains('mobile-sidebar-open');
        document.body.classList.toggle('mobile-sidebar-open', next);
    }

    window.closeMobileSidebar = closeMobileSidebar;
    window.toggleMobileSidebar = toggleMobileSidebar;

    function setupMobileSidebarDrawer(hasMenus) {
        const existingBtn = document.getElementById('mobileSidebarToggleBtn');
        const existingBackdrop = document.getElementById('mobileSidebarBackdrop');

        if (!hasMenus) {
            closeMobileSidebar();
            if (existingBtn) existingBtn.remove();
            if (existingBackdrop) existingBackdrop.remove();
            return;
        }

        if (!existingBackdrop) {
            const backdrop = document.createElement('div');
            backdrop.id = 'mobileSidebarBackdrop';
            backdrop.className = 'mobile-sidebar-backdrop';
            backdrop.addEventListener('click', closeMobileSidebar);
            document.body.appendChild(backdrop);
        }

        const headerContent = document.querySelector('#unified-header .unified-header-content');
        let btn = existingBtn;
        if (!btn) {
            btn = document.createElement('button');
            btn.type = 'button';
            btn.id = 'mobileSidebarToggleBtn';
            btn.className = 'mobile-sidebar-toggle-btn';
            btn.setAttribute('aria-label', 'Buka menu sidebar');
            btn.title = 'Menu';
            btn.innerHTML = '<i class="fas fa-bars"></i>';
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleMobileSidebar();
            });
        }

        if (headerContent) {
            btn.classList.remove('is-floating');
            if (btn.parentElement !== headerContent) {
                headerContent.insertBefore(btn, headerContent.firstChild);
            }
        } else {
            btn.classList.add('is-floating');
            if (btn.parentElement !== document.body) {
                document.body.appendChild(btn);
            }
        }

        const sidebarEl = document.getElementById('sidebar');
        if (sidebarEl && !sidebarEl.dataset.mobileDrawerBound) {
            sidebarEl.dataset.mobileDrawerBound = '1';
            sidebarEl.addEventListener('click', (e) => {
                if (window.innerWidth <= 768 && e.target.closest('a.sidebar-item, a.sidebar-child-item')) {
                    closeMobileSidebar();
                }
            });
        }

        if (!window.__mobileSidebarListenersBound) {
            window.__mobileSidebarListenersBound = true;
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') closeMobileSidebar();
            });
            window.addEventListener('resize', () => {
                if (window.innerWidth > 768) closeMobileSidebar();
            });
            document.addEventListener('spa:page-loaded', () => {
                closeMobileSidebar();
                const sb = document.getElementById('sidebar');
                if (sb && sb.getAttribute('data-rendered') === 'true') {
                    const hasAny = sb.querySelectorAll('.sidebar-item, .sidebar-dropdown-btn').length > 0;
                    setupMobileSidebarDrawer(hasAny);
                }
            });
        }
    }

    // STYLE ITEM AKTIF (SATU SUMBER KEBENARAN)
    // Dipakai oleh renderMenuItem, renderChildItem, DAN updateActiveMenuItem.
    // Dulu saat pindah menu (SPA) hanya class 'active' yang di-toggle, sedang
    // highlight (background/warna/border) berasal dari inline style saat render
    // awal -> item lama tetap terlihat aktif (2 highlight) walau class-nya
    // sudah dilepas.
    function applyItemActiveStyle(item, isActive, colors, isChild) {
        if (!item) return;
        const c = colors || (localStorage.getItem('dark_mode_enabled') === 'true'
            ? { hoverBg: 'rgba(99, 102, 241, 0.22)', activeTextColor: '#ffffff', textColor: '#f1f5f9', textMutedColor: '#9ca3af' }
            : STYLES);

        if (isActive) {
            item.classList.add('active');
        } else {
            item.classList.remove('active');
        }

        item.style.backgroundColor = isActive ? c.hoverBg : 'transparent';
        item.style.color = isActive ? c.activeTextColor : (isChild ? c.textMutedColor : c.textColor);
        item.style.fontWeight = isActive ? 600 : (isChild ? 400 : 500);
        item.style.borderLeft = isActive
            ? `3px solid ${c.hoverBg}`
            : '3px solid transparent';
    }

    // Update active menu item without full re-render
    /**
     * Path yang sedang aktif.
     *
     * Saat navigasi SPA berjalan, window.location.pathname masih berisi path
     * LAMA (URL baru berubah setelah konten tertukar). Kalau sidebar memakai
     * pathname itu, highlight akan sempat balik ke menu lama (glitch) setiap
     * kali halaman memanggil loadSidebar() di init-nya.
     *
     * Karena itu router menyimpan path tujuan di window.__spaTargetPath dan
     * path itulah yang jadi acuan SEMUA penentuan menu aktif.
     */
    function getActivePath(pathOverride) {
        if (pathOverride) return pathOverride;
        if (typeof window !== 'undefined' && window.__spaTargetPath) {
            return window.__spaTargetPath;
        }
        return window.location.pathname;
    }

    function updateActiveMenuItem(pathOverride) {
        const allItems = document.querySelectorAll('.sidebar-item, .sidebar-child-item');
        // pathOverride dipakai saat navigasi SPA: URL baru berubah setelah
        // konten tertukar, jadi highlight tidak bisa menunggu pathname.
        const currentPath = getActivePath(pathOverride);

        // Pastikan hanya SATU item aktif: kalau ada item yang cocok PERSIS
        // dengan path sekarang, item lain (yang hanya cocok lewat aturan
        // longgar) tidak ikut ditandai aktif.
        let exactItem = null;
        allItems.forEach(item => {
            const href = item.getAttribute('data-href');
            if (!href) return;
            const h = href.toLowerCase();
            const p = currentPath.toLowerCase();
            if (p === h || p === h + '.html') exactItem = item;
        });

        allItems.forEach(item => {
            const href = item.getAttribute('data-href');
            const isChild = item.classList.contains('sidebar-child-item');
            let isActive = false;
            if (href) {
                isActive = exactItem
                    ? (item === exactItem)
                    : isMenuItemActive(href, pathOverride);
            }
            applyItemActiveStyle(item, isActive, null, isChild);
        });

        updateDropdownRailIndicators();
    }

    const RAIL_POS_STORAGE_KEY = 'sidebar_rail_prev_pos';

    function readPrevRailPos() {
        try {
            if (typeof sessionStorage === 'undefined') return null;
            const raw = sessionStorage.getItem(RAIL_POS_STORAGE_KEY);
            return raw ? JSON.parse(raw) : null;
        } catch (e) {
            return null;
        }
    }

    function writePrevRailPos(dropdownId, topOffset) {
        try {
            if (typeof sessionStorage === 'undefined') return;
            sessionStorage.setItem(RAIL_POS_STORAGE_KEY, JSON.stringify({ dropdownId, topOffset }));
        } catch (e) {
            // ignore storage errors
        }
    }

    function updateDropdownRailIndicators() {
        if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
        const prevPos = readPrevRailPos();
        let activeSaved = false;

        document.querySelectorAll('.sidebar-dropdown-content').forEach((container) => {
            const indicator = container.querySelector('.sidebar-rail-indicator');
            if (!indicator) return;
            const activeChild = container.querySelector('.sidebar-child-item.active');
            if (activeChild) {
                const topOffset = activeChild.offsetTop + Math.max(0, (activeChild.offsetHeight - 15) / 2);
                const dropdownId = container.id || '';
                const shouldSlideFromPrev = prevPos
                    && prevPos.dropdownId === dropdownId
                    && typeof prevPos.topOffset === 'number'
                    && prevPos.topOffset !== topOffset;

                if (shouldSlideFromPrev && typeof requestAnimationFrame === 'function') {
                    indicator.style.transition = 'none';
                    indicator.style.transform = `translate3d(0, ${prevPos.topOffset}px, 0)`;
                    indicator.style.opacity = '1';
                    void indicator.offsetHeight;
                    indicator.style.transition = '';
                    requestAnimationFrame(() => {
                        requestAnimationFrame(() => {
                            indicator.style.transform = `translate3d(0, ${topOffset}px, 0)`;
                        });
                    });
                } else {
                    indicator.style.transform = `translate3d(0, ${topOffset}px, 0)`;
                    indicator.style.opacity = '1';
                }

                if (activeChild.offsetHeight > 0) {
                    writePrevRailPos(dropdownId, topOffset);
                    activeSaved = true;
                }
            } else {
                indicator.style.opacity = '0';
            }
        });

        if (!activeSaved && document.querySelector('.sidebar-item.active')) {
            try {
                if (typeof sessionStorage !== 'undefined') {
                    sessionStorage.removeItem(RAIL_POS_STORAGE_KEY);
                }
            } catch (e) {}
        }
    }

    // RENDER MENU ITEM (regular link)
    function renderMenuItem(item, colors) {
        const isActive = isMenuItemActive(item.href);
        
        return `
            <a href="${item.href}" 
                class="sidebar-item ${isActive ? 'active' : ''}"
                data-href="${item.href}"
                style="
                    display: flex;
                    align-items: center;
                    height: ${STYLES.menuItemHeight};
                    padding: ${STYLES.menuItemPadding};
                    gap: ${STYLES.menuItemGap};
                    background-color: ${isActive ? colors.hoverBg : 'transparent'};
                    color: ${isActive ? colors.activeTextColor : colors.textColor};
                    text-decoration: none;
                    font-size: ${STYLES.menuItemFontSize};
                    line-height: ${STYLES.menuItemLineHeight};
                    border-radius: 9999px;
                    cursor: pointer;
                    box-sizing: border-box;
                    font-family: inherit;
                    font-weight: ${isActive ? 600 : 500};
                    position: relative;
                    overflow: hidden;
                    border-left: ${isActive ? '3px solid ' + colors.hoverBg : '3px solid transparent'};
                    padding-left: calc(${STYLES.menuItemPadding.split(' ')[1]} - 3px);
                    flex-shrink: 0;
                "
            >
                <span style="
                    flex-shrink: 0;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    width: ${STYLES.iconSize};
                    height: ${STYLES.iconSize};
                    color: currentColor;
                ">
                    ${item.icon}
                </span>
                <span style="
                    flex: 1;
                    white-space: nowrap;
                    overflow: hidden;
                    text-overflow: ellipsis;
                ">
                    ${item.label}
                </span>
                ${item.id === 'chat' ? `<span id="sidebar-chat-unread-badge" style="display:none;min-width:19px;height:19px;padding:0 5px;border-radius:9999px;background:#ef4444;color:#ffffff;font-size:11px;font-weight:700;align-items:center;justify-content:center;line-height:1;flex-shrink:0;box-sizing:border-box;"></span>` : ''}
            </a>
        `;
    }

    // RENDER DROPDOWN (expandable menu)
    function renderDropdown(item, colors) {
        const isExpanded = isDropdownExpanded(item.id);
        
        let childrenHTML = '';
        for (const child of item.children) {
            const isActive = isMenuItemActive(child.href);
            childrenHTML += `
                <a href="${child.href}" 
                    class="sidebar-child-item ${isActive ? 'active' : ''}"
                    data-href="${child.href}"
                    style="
                        display: flex;
                        align-items: center;
                        height: ${STYLES.submenuItemHeight};
                        padding: ${STYLES.submenuItemPadding};
                        padding-left: calc(${STYLES.menuItemPadding.split(' ')[1]} + ${STYLES.iconSize} + ${STYLES.menuItemGap});
                        gap: ${STYLES.menuItemGap};
                        background-color: ${isActive ? colors.hoverBg : 'transparent'};
                        color: ${isActive ? colors.activeTextColor : colors.textMutedColor};
                        text-decoration: none;
                        font-size: ${STYLES.submenuItemFontSize};
                        line-height: ${STYLES.menuItemLineHeight};
                        border-radius: 9999px;
                        cursor: pointer;
                        box-sizing: border-box;
                        font-family: inherit;
                        font-weight: ${isActive ? 600 : 400};
                        position: relative;
                        overflow: hidden;
                        border-left: ${isActive ? '3px solid ' + colors.hoverBg : '3px solid transparent'};
                        padding-left: calc(${STYLES.menuItemPadding.split(' ')[1]} + ${STYLES.iconSize} + ${STYLES.menuItemGap} - 3px);
                    "
                >
                    <span style="
                        flex: 1;
                        white-space: nowrap;
                        overflow: hidden;
                        text-overflow: ellipsis;
                    ">
                        ${child.label}
                    </span>
                </a>
            `;
        }

        return `
            <div class="sidebar-dropdown" data-dropdown-id="${item.id}">
                <button 
                    type="button"
                    class="sidebar-dropdown-btn ${isExpanded ? 'expanded' : ''}" 
                    onclick="toggleSidebarDropdown('${item.id}')"
                    aria-expanded="${isExpanded ? 'true' : 'false'}"
                    aria-controls="dd-${item.id}"
                    style="
                        display: flex;
                        align-items: center;
                        height: ${STYLES.menuItemHeight};
                        width: 100%;
                        padding: ${STYLES.menuItemPadding};
                        gap: ${STYLES.menuItemGap};
                        background-color: transparent;
                        color: ${colors.textColor};
                        border: none;
                        text-decoration: none;
                        font-size: ${STYLES.menuItemFontSize};
                        line-height: ${STYLES.menuItemLineHeight};
                        border-radius: 9999px;
                        cursor: pointer;
                        box-sizing: border-box;
                        font-family: inherit;
                        font-weight: 500;
                        position: relative;
                        overflow: hidden;
                        border-left: 3px solid transparent;
                        padding-left: calc(${STYLES.menuItemPadding.split(' ')[1]} - 3px);
                        flex-shrink: 0;
                    "
                >
                    <span style="
                        flex-shrink: 0;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        width: ${STYLES.iconSize};
                        height: ${STYLES.iconSize};
                        color: currentColor;
                    ">
                        ${item.icon}
                    </span>
                    <span style="
                        flex: 1;
                        text-align: left;
                        white-space: nowrap;
                        overflow: hidden;
                        text-overflow: ellipsis;
                    ">
                        ${item.label}
                    </span>
                    <svg class="dropdown-arrow" width="16" height="16" viewBox="0 0 16 16" fill="none" style="
                        flex-shrink: 0;
                        opacity: 0.6;
                    ">
                        <path d="M4 6L8 10L12 6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
                    </svg>
                </button>

                <div class="sidebar-dropdown-content ${isExpanded ? 'active sidebar-preexpanded' : ''}" 
                    id="dd-${item.id}"
                    aria-hidden="${isExpanded ? 'false' : 'true'}"
                    style="
                        display: flex;
                        flex-direction: column;
                        gap: 0.1rem;
                        padding: 0.15rem 0;
                        --sidebar-rail-color: ${colors.railColor};
                        pointer-events: ${isExpanded ? 'auto' : 'none'};
                    ">
                    <span class="sidebar-rail-indicator" aria-hidden="true"></span>
                    ${childrenHTML}
                </div>
            </div>
        `;
    }

    // INJECT CSS INTO HEAD
    function injectSidebarCSS(colors) {
        const existingStyle = document.getElementById('sidebar-css');
        if (existingStyle) existingStyle.remove();

        const css = `
            /* CSS Variables for colors */
            :root {
                --sidebar-hover-bg: ${colors.hoverBg};
                --sidebar-active-color: ${colors.activeTextColor};
                --sidebar-text-color: ${colors.textColor};
                --sidebar-muted-color: ${colors.textMutedColor};
            }

            /* Sidebar CSS */
            #sidebar {
                padding: 0 !important;
                margin: 0 !important;
                border: none !important;
                background: transparent !important;
            }

            .sidebar-nav {
                scrollbar-width: thin;
                scrollbar-color: rgba(100, 100, 100, 0.5) transparent;
                display: flex;
                flex-direction: column;
                min-height: 0;
            }

            .sidebar-nav::-webkit-scrollbar {
                width: 6px;
            }

            .sidebar-nav::-webkit-scrollbar-thumb {
                background: rgba(100, 100, 100, 0.5);
                border-radius: 3px;
            }

            .sidebar-nav::-webkit-scrollbar-thumb:hover {
                background: rgba(100, 100, 100, 0.8);
            }

            .sidebar-item,
            .sidebar-dropdown-btn,
            .sidebar-child-item {
                box-sizing: border-box;
                flex-shrink: 0;
                transition:
                    background-color 180ms ease,
                    color 180ms ease,
                    border-color 180ms ease !important;
            }

            /* Animasi hover hanya pada isi item. Kotak/hitbox item tidak
               digeser supaya cursor tidak kehilangan hover (flicker). */
            .sidebar-item > span,
            .sidebar-dropdown-btn > span,
            .sidebar-child-item > span {
                transform: translate3d(0, 0, 0);
                backface-visibility: hidden;
                transition: transform 200ms cubic-bezier(0.22, 0.61, 0.36, 1) !important;
            }

            .sidebar-item > span:first-child,
            .sidebar-dropdown-btn > span:first-child,
            .sidebar-child-item > span:first-child {
                transform-origin: center;
            }

            .sidebar-item:focus-visible,
            .sidebar-dropdown-btn:focus-visible,
            .sidebar-child-item:focus-visible {
                outline: 2px solid var(--sidebar-active-color);
                outline-offset: 2px;
            }

            /* Active menu item (parent only) */

            .sidebar-item.active {
                position: relative;
                font-weight: 600;
                background: ${colors.isDark
                    ? 'linear-gradient(135deg, rgba(99, 102, 241, 0.28), rgba(59, 130, 246, 0.16))'
                    : 'linear-gradient(135deg, rgba(79, 70, 229, 0.15), rgba(59, 130, 246, 0.09))'} !important;
                box-shadow: ${colors.isDark
                    ? 'inset 0 0 0 1px rgba(129, 140, 248, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 4px 14px rgba(59, 130, 246, 0.16)'
                    : 'inset 0 0 0 1px rgba(79, 70, 229, 0.20), inset 0 1px 0 rgba(255, 255, 255, 0.65), 0 4px 12px rgba(59, 130, 246, 0.10)'} !important;
                color: var(--sidebar-active-color) !important;
                border-left-color: transparent !important;
            }

            /* Smooth hover animation - only for non-active items */
            .sidebar-item:hover:not(.active),
            .sidebar-dropdown-btn:hover {
                background: ${colors.isDark
                    ? 'rgba(255, 255, 255, 0.07)'
                    : 'rgba(59, 130, 246, 0.08)'} !important;
                box-shadow: ${colors.isDark
                    ? 'inset 0 0 0 1px rgba(255, 255, 255, 0.09)'
                    : 'inset 0 0 0 1px rgba(59, 130, 246, 0.14)'} !important;
                color: var(--sidebar-active-color) !important;
                border-left-color: transparent !important;
            }

            .sidebar-item:hover:not(.active) > span,
            .sidebar-dropdown-btn:hover:not(.expanded) > span,
            .sidebar-child-item:hover:not(.active) > span {
                transform: translate3d(4px, 0, 0);
            }

            .sidebar-item:hover:not(.active) > span:first-child,
            .sidebar-dropdown-btn:hover:not(.expanded) > span:first-child,
            .sidebar-child-item:hover:not(.active) > span:first-child {
                transform: translate3d(4px, 0, 0) scale(1.08);
            }

            /* Child item tidak boleh bergeser horizontal agar elbow submenu tetap presisi */
            .sidebar-child-item:hover:not(.active) {
                transform: translateX(0);
            }

            /* Dropdown button expanded state */
            .sidebar-dropdown-btn.expanded {
                background: ${colors.isDark
                    ? 'rgba(99, 102, 241, 0.18)'
                    : 'rgba(79, 70, 229, 0.10)'} !important;
                box-shadow: ${colors.isDark
                    ? 'inset 0 0 0 1px rgba(129, 140, 248, 0.22)'
                    : 'inset 0 0 0 1px rgba(79, 70, 229, 0.14)'} !important;
                color: var(--sidebar-active-color) !important;
                border-left-color: transparent !important;
            }

            .sidebar-dropdown-btn .dropdown-arrow {
                transform-origin: 50% 50%;
                transition: transform 280ms cubic-bezier(0.22, 0.61, 0.36, 1);
                will-change: transform;
            }

            .sidebar-dropdown-btn.expanded .dropdown-arrow {
                transform: rotate(180deg);
            }

            .sidebar-dropdown-content {
                display: flex;
                flex-direction: column;
                max-height: 0;
                opacity: 0;
                overflow: hidden;
                visibility: hidden;
                pointer-events: none;
                transform: translate3d(0, -4px, 0);
                will-change: opacity, transform;
                transition:
                    max-height 260ms cubic-bezier(0.22, 0.61, 0.36, 1),
                    opacity 240ms ease,
                    transform 260ms cubic-bezier(0.22, 0.61, 0.36, 1),
                    visibility 0s linear 260ms;
            }

            .sidebar-dropdown-content.active {
                max-height: 500px;
                opacity: 1;
                visibility: visible;
                transform: translate3d(0, 0, 0);
                transition:
                    max-height 300ms cubic-bezier(0.22, 0.61, 0.36, 1),
                    opacity 240ms ease,
                    transform 300ms cubic-bezier(0.22, 0.61, 0.36, 1),
                    visibility 0s linear 0s;
            }

            /* Item submenu masuk bergantian supaya buka/tutup terasa jelas */
            @keyframes sidebar-child-in {
                from {
                    opacity: 0;
                    transform: translateY(-8px);
                }
                to {
                    opacity: 1;
                    transform: translateY(0);
                }
            }

            .sidebar-dropdown-content.active .sidebar-child-item {
                animation: sidebar-child-in 280ms cubic-bezier(0.22, 0.61, 0.36, 1) backwards;
            }

            .sidebar-dropdown-content.active .sidebar-child-item:nth-child(2) {
                animation-delay: 35ms;
            }

            .sidebar-dropdown-content.active .sidebar-child-item:nth-child(3) {
                animation-delay: 70ms;
            }

            .sidebar-dropdown-content.active .sidebar-child-item:nth-child(4) {
                animation-delay: 105ms;
            }

            .sidebar-dropdown-content.active .sidebar-child-item:nth-child(5) {
                animation-delay: 140ms;
            }

            .sidebar-dropdown-content.sidebar-preexpanded .sidebar-child-item {
                animation: none !important;
            }

            /* ============================================================
               Gaya garis submenu (dropdown tree) - straight vertical rail
               - Rail vertikal lurus di posisi ikon induk.
               - Item aktif ditandai garis vertikal ungu (#a78bfa) di rail + teks putih.
               ============================================================ */
            .sidebar-dropdown-content {
                position: relative;
            }

            /* Rail vertikal (garis utama) - tinggi mengikuti isi dropdown */
            .sidebar-dropdown-content::before {
                content: '';
                position: absolute;
                left: 1.2rem;
                top: 6px;
                bottom: 6px;
                width: 1px;
                background-color: var(--sidebar-rail-color, rgba(255, 255, 255, 0.14));
                pointer-events: none;
            }

            /* Submenu items: transparan tanpa pill, hover halus */
            .sidebar-child-item.active {
                background: transparent !important;
                box-shadow: none !important;
                font-weight: 600;
                border-left-color: transparent !important;
                color: var(--sidebar-active-color, ${colors.activeTextColor}) !important;
            }

            .sidebar-child-item:hover:not(.active) {
                background: ${colors.isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(15, 23, 42, 0.04)'} !important;
                box-shadow: none !important;
                color: var(--sidebar-active-color, ${colors.activeTextColor}) !important;
            }

            /* Indikator aktif submenu: bar vertikal nempel di rail & meluncur halus atas-bawah */
            .sidebar-rail-indicator {
                position: absolute;
                left: calc(1.2rem - 1px);
                top: 0;
                width: 3px;
                height: 15px;
                border-radius: 9999px;
                background-color: ${colors.indicatorColor || '#3b82f6'};
                opacity: 0;
                transform: translate3d(0, 0, 0);
                transition: transform 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease;
                pointer-events: none;
                z-index: 2;
            }

            #main-content {
                margin-left: 14rem;
                width: calc(100% - 14rem);
                box-sizing: border-box;
                transition: all 0.3s ease;
            }

            .mobile-sidebar-toggle-btn {
                display: none;
                align-items: center;
                justify-content: center;
                width: 36px;
                height: 36px;
                border-radius: 10px;
                border: 1px solid rgba(148, 163, 184, 0.24);
                background: var(--ds-surface-card, rgba(20, 23, 34, 0.65));
                color: var(--color-text-primary, #f8fafc);
                backdrop-filter: blur(14px);
                -webkit-backdrop-filter: blur(14px);
                cursor: pointer;
                flex-shrink: 0;
                font-size: 15px;
                transition: transform 0.15s ease, background 0.15s ease;
            }

            html:not([data-dark-mode="true"]) .mobile-sidebar-toggle-btn {
                background: rgba(255, 255, 255, 0.86);
                color: #0f172a;
                border-color: rgba(15, 23, 42, 0.14);
            }

            .mobile-sidebar-toggle-btn.is-floating {
                position: fixed;
                top: max(12px, env(safe-area-inset-top, 12px));
                left: 12px;
                z-index: 1080;
                box-shadow: 0 8px 22px rgba(2, 6, 23, 0.28);
            }

            .mobile-sidebar-backdrop {
                display: none;
            }

            @media (max-width: 768px) {
                .mobile-sidebar-toggle-btn {
                    display: inline-flex;
                }

                .sidebar-container {
                    position: fixed !important;
                    top: 0 !important;
                    left: 0 !important;
                    bottom: 0 !important;
                    width: 15.5rem !important;
                    max-width: 82vw !important;
                    z-index: 1090 !important;
                    padding-top: env(safe-area-inset-top, 0px) !important;
                    transform: translateX(-108%) !important;
                    transition: transform 0.28s cubic-bezier(0.16, 1, 0.3, 1) !important;
                    box-shadow: 12px 0 40px rgba(0, 0, 0, 0.45) !important;
                    visibility: hidden;
                }

                body.mobile-sidebar-open .sidebar-container {
                    transform: translateX(0) !important;
                    visibility: visible;
                }

                .mobile-sidebar-backdrop {
                    display: block;
                    position: fixed;
                    inset: 0;
                    z-index: 1085;
                    background: rgba(2, 6, 23, 0.56);
                    backdrop-filter: blur(4px);
                    -webkit-backdrop-filter: blur(4px);
                    opacity: 0;
                    pointer-events: none;
                    transition: opacity 0.24s ease;
                }

                body.mobile-sidebar-open .mobile-sidebar-backdrop {
                    opacity: 1;
                    pointer-events: auto;
                }

                #main-content {
                    margin-left: 0 !important;
                    width: 100% !important;
                }
            }

            @media (prefers-reduced-motion: reduce) {
                .sidebar-item,
                .sidebar-dropdown-btn,
                .sidebar-child-item,
                .sidebar-dropdown-btn .dropdown-arrow,
                .sidebar-dropdown-content {
                    transition-duration: 0.01ms !important;
                    animation-duration: 0.01ms !important;
                }

                .sidebar-item.active::before,
                .sidebar-child-item.active::before {
                    animation: none !important;
                }
            }
        `;

        const style = document.createElement('style');
        style.id = 'sidebar-css';
        style.textContent = css;
        document.head.appendChild(style);
    }

    // HELPER FUNCTIONS
    function isMenuItemActive(href, pathOverride) {
        if (!href || href === '#') return false;
        
        // pathOverride: path tujuan navigasi (dipakai router SPA supaya
        // highlight bisa langsung pindah sebelum URL ikut berubah)
        const currentPath = String(getActivePath(pathOverride)).toLowerCase();
        const currentFile = currentPath.split('/').pop().replace('.html', '');
        
        // Extract filename/path from href
        const hrefFile = href.toLowerCase().split('/').pop().replace('.html', '');
        
        // Multiple comparison methods
        const isActive = 
            currentPath === href ||  // Exact match
            currentPath === href + '.html' ||  // With .html
            currentPath.includes('/' + hrefFile) ||  // Include as segment
            currentFile === hrefFile ||  // Same filename
            (href.includes('dashboard') && currentFile.includes('dashboard')) ||  // Any dashboard pages
            (href.includes('whatsapp') && currentFile.includes('whatsapp'));  // Any whatsapp pages
        
        if (isActive) {
            console.log('[SIDEBAR] Active menu:', href, 'Current:', currentPath, 'Match:', isActive);
        }
        
        return isActive;
    }

    function isDropdownExpanded(dropdownId) {
        const expanded = sessionStorage.getItem(`sidebar-dropdown-${dropdownId}`);
        if (expanded === null) {
            // Check if any children are active
            const dropdown = menuConfig.find(m => m.id === dropdownId);
            if (dropdown && dropdown.children) {
                return dropdown.children.some(child => isMenuItemActive(child.href));
            }
            return false;
        }
        return expanded === 'true';
    }

    function adjustMainContent() {
        const mainContent = document.getElementById('main-content');
        if (mainContent) {
            mainContent.style.marginLeft = '14rem';
            mainContent.style.width = 'calc(100% - 14rem)';
            mainContent.style.boxSizing = 'border-box';
            mainContent.style.transition = 'all 300ms ease';
            
            console.log('[SIDEBAR] adjustMainContent() - Set main-content:', {
                marginLeft: mainContent.style.marginLeft,
                width: mainContent.style.width,
                boxSizing: mainContent.style.boxSizing,
                computedWidth: window.getComputedStyle(mainContent).width,
                computedMarginLeft: window.getComputedStyle(mainContent).marginLeft
            });
        }
    }

    // GLOBAL FUNCTIONS (exposed for HTML event handlers)
    function setDropdownExpanded(dropdownContent, expanded) {
        if (!dropdownContent) return;

        const btn = dropdownContent.previousElementSibling;
        const dropdownId = dropdownContent.id.replace(/^dd-/, '');

        // Batalkan animasi penutupan sebelumnya kalau user membuka/menutup
        // dropdown lagi dengan cepat.
        if (dropdownContent._sidebarCloseAnimation) {
            dropdownContent._sidebarCloseAnimation.cancel();
            dropdownContent._sidebarCloseAnimation = null;
            dropdownContent.style.transition = '';
        }

        if (expanded) {
            // Add the state class first so CSS handles the arrow and colors.
            dropdownContent.classList.add('active');
            dropdownContent.style.maxHeight = `${dropdownContent.scrollHeight}px`;
            dropdownContent.style.opacity = '1';
            dropdownContent.style.visibility = 'visible';
            dropdownContent.style.pointerEvents = 'auto';
            dropdownContent.style.transition = '';
            dropdownContent.setAttribute('aria-hidden', 'false');

            if (btn) {
                btn.classList.add('expanded');
                btn.setAttribute('aria-expanded', 'true');
            }
            sessionStorage.setItem(`sidebar-dropdown-${dropdownId}`, 'true');
            return;
        }

        const currentHeight = dropdownContent.getBoundingClientRect().height;
        dropdownContent.classList.remove('active');
        dropdownContent.style.transition = 'none';
        dropdownContent.style.maxHeight = `${currentHeight}px`;
        dropdownContent.style.opacity = '1';
        dropdownContent.style.visibility = 'visible';
        dropdownContent.style.pointerEvents = 'none';
        dropdownContent.setAttribute('aria-hidden', 'true');

        if (btn) {
            btn.classList.remove('expanded');
            btn.setAttribute('aria-expanded', 'false');
        }
        sessionStorage.removeItem(`sidebar-dropdown-${dropdownId}`);

        let closeAnimation = null;

        const finishClose = () => {
            dropdownContent.style.maxHeight = '0px';
            dropdownContent.style.opacity = '0';
            dropdownContent.style.visibility = 'hidden';
            dropdownContent.style.transition = '';
            if (dropdownContent._sidebarCloseAnimation === closeAnimation) {
                dropdownContent._sidebarCloseAnimation = null;
            }
            if (closeAnimation) closeAnimation.cancel();
        };

        // Web Animations API: mulai dari tinggi yang benar-benar terlihat
        // dan tidak memerlukan forced reflow / rAF delay. Ini menghilangkan
        // lompatan kecil di awal animasi close.
        if (typeof dropdownContent.animate === 'function') {
            closeAnimation = dropdownContent.animate(
                [
                    { maxHeight: `${currentHeight}px`, opacity: 1, transform: 'translate3d(0, 0, 0)' },
                    { maxHeight: '0px', opacity: 0, transform: 'translate3d(0, -4px, 0)' }
                ],
                {
                    duration: 260,
                    easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)',
                    fill: 'forwards'
                }
            );
            dropdownContent._sidebarCloseAnimation = closeAnimation;
            closeAnimation.addEventListener('finish', finishClose);
            return;
        }

        // Fallback browser lama: pakai transisi CSS seperti sebelumnya.
        dropdownContent.style.transition = '';
        void dropdownContent.offsetHeight;
        dropdownContent.style.maxHeight = '0px';
        dropdownContent.style.opacity = '0';
        dropdownContent.style.visibility = 'hidden';
    }

    window.toggleSidebarDropdown = function(dropdownId) {
        const dropdownContent = document.getElementById(`dd-${dropdownId}`);
        if (!dropdownContent) return;

        const isCurrentlyExpanded = dropdownContent.classList.contains('active');

        // Accordion behavior: close other submenus with the same animation.
        document.querySelectorAll('.sidebar-dropdown-content.active').forEach(content => {
            if (content !== dropdownContent) setDropdownExpanded(content, false);
        });

        setDropdownExpanded(dropdownContent, !isCurrentlyExpanded);
    };

    window.toggleDarkMode = function() {
        const isDark = localStorage.getItem('dark_mode_enabled') === 'true';
        const newDarkState = !isDark;
        localStorage.setItem('dark_mode_enabled', String(newDarkState));
        document.documentElement.setAttribute('data-dark-mode', String(newDarkState));
        
        // Apply CSS variables immediately
        if (window.applyDarkModeInlineStyles) {
            window.applyDarkModeInlineStyles(newDarkState);
        }
        
        // Add transition class for smooth animation
        document.documentElement.classList.remove('no-transition');
        document.documentElement.classList.add('with-transitions');
        
        renderSidebar();
    };

    window.initSidebar = function() {
        console.log('[SIDEBAR] initSidebar() called');
        renderSidebar();
    };

    window.loadSidebar = function(page) {
        console.log('[SIDEBAR] loadSidebar() called for page:', page);
        renderSidebar();
    };

    // HOOK UNTUK SPA ROUTER
    // Saat navigasi SPA, sidebar TIDAK di-render ulang (supaya tidak
    // berkedip) - hanya item aktifnya yang diperbarui.
    window.updateSidebarActiveState = function (pathOverride) {
        try {
            const sidebar = document.getElementById('sidebar');
            if (!sidebar) return;
            if (sidebar.getAttribute('data-rendered') !== 'true') return;
            updateActiveMenuItem(pathOverride);
        } catch (e) {
            console.warn('[SIDEBAR] Gagal update item aktif:', e.message);
        }
    };

    // RESET CACHE PWA LAMA
    // Service worker versi lama memakai strategi cache-first sehingga
    // HTML/JS lama bisa terus dipakai walau server sudah diperbarui.
    // Bersihkan cache lama sekali, lepas service worker lama, lalu
    // reload supaya halaman memakai versi terbaru.
    (function resetLegacyPwaCache() {
        try {
            if (typeof navigator === 'undefined' || !navigator.serviceWorker) return;
            if (!window.caches) return;

            const LEGACY_CACHES = [
                'arsip-anka-v1',
                'arsip-anka-static-v1',
                'arsip-anka-dynamic-v1'
            ];
            const RESET_FLAG = 'arsip-legacy-sw-reset-v10';

            window.caches.keys().then((cacheNames) => {
                const legacyFound = cacheNames.filter((name) => LEGACY_CACHES.includes(name));
                if (!legacyFound.length) return;

                return Promise.all(legacyFound.map((name) => window.caches.delete(name)))
                    .then(() => navigator.serviceWorker.getRegistrations().catch(() => []))
                    .then((registrations) => Promise.all(
                        registrations.map((registration) => registration.unregister().catch(() => false))
                    ))
                    .then(() => {
                        if (window.sessionStorage.getItem(RESET_FLAG) === 'done') return;
                        window.sessionStorage.setItem(RESET_FLAG, 'done');
                        window.location.reload();
                    });
            }).catch(() => {});
        } catch (e) {
            // Cache API / sessionStorage tidak tersedia: abaikan.
        }
    })();

    // INITIALIZE ON DOM READY
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            console.log('[SIDEBAR] DOM loaded, rendering sidebar');
            renderSidebar();
        });
    } else {
        console.log('[SIDEBAR] DOM already loaded, rendering sidebar immediately');
        renderSidebar();
    }

    // Re-render on dark mode toggle from other sources
    window.addEventListener('storage', (e) => {
        if (e.key === 'dark_mode_enabled') {
            console.log('[SIDEBAR] Dark mode changed, re-rendering');
            renderSidebar();
        }
    });

    // Fallback logout handler for pages that include sidebar.js without auth.js
    if (typeof window.logout !== 'function') {
        window.logout = async function () {
            let confirmed = false;
            if (typeof window.showLogoutConfirmModal === 'function') {
                const res = await window.showLogoutConfirmModal();
                confirmed = !!(res && res.isConfirmed);
            } else {
                // Lightweight inline glassmorphism modal fallback
                confirmed = await new Promise((resolve) => {
                    const isDark = document.documentElement.getAttribute('data-dark-mode') === 'true' || document.body.classList.contains('dark-mode');
                    const overlay = document.createElement('div');
                    overlay.id = 'arka-logout-confirm-overlay';
                    overlay.style.cssText = `position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px;background:${isDark ? 'rgba(6,10,24,0.62)' : 'rgba(15,23,42,0.36)'};backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);`;
                    overlay.innerHTML = `
                        <div style="width:100%;max-width:370px;border-radius:20px;padding:26px 24px 22px;text-align:center;font-family:Inter,sans-serif;background:${isDark ? 'rgba(16,22,42,0.86)' : 'rgba(255,255,255,0.88)'};border:1px solid ${isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.10)'};box-shadow:${isDark ? '0 24px 60px rgba(0,0,0,0.55)' : '0 20px 50px rgba(15,23,42,0.16)'};backdrop-filter:blur(24px);-webkit-backdrop-filter:blur(24px);">
                            <div style="width:48px;height:48px;margin:0 auto 14px;border-radius:14px;display:flex;align-items:center;justify-content:center;background:rgba(239,68,68,0.14);border:1px solid rgba(248,113,113,0.30);color:${isDark ? '#f87171' : '#dc2626'};">
                                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>
                            </div>
                            <h3 style="margin:0 0 6px;font-size:18px;font-weight:700;color:${isDark ? '#f8fafc' : '#0f172a'};">Logout Akun?</h3>
                            <p style="margin:0 0 22px;font-size:13.5px;color:${isDark ? '#94a3b8' : '#475569'};">Apakah Anda yakin ingin keluar dari sistem?</p>
                            <div style="display:flex;gap:10px;">
                                <button type="button" id="arka-fb-cancel" style="flex:1;min-height:40px;padding:10px 16px;border-radius:12px;font-size:13px;font-weight:600;cursor:pointer;background:${isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.05)'};border:1px solid ${isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.12)'};color:${isDark ? '#e2e8f0' : '#334155'};">Batal</button>
                                <button type="button" id="arka-fb-ok" style="flex:1;min-height:40px;padding:10px 16px;border-radius:12px;font-size:13px;font-weight:600;cursor:pointer;background:linear-gradient(135deg,rgba(239,68,68,0.92),rgba(220,38,38,0.92));border:1px solid rgba(248,113,113,0.45);color:#fff;">Ya, Logout</button>
                            </div>
                        </div>`;
                    document.body.appendChild(overlay);
                    const done = (v) => { overlay.remove(); resolve(v); };
                    overlay.addEventListener('click', (ev) => { if (ev.target === overlay) done(false); });
                    document.getElementById('arka-fb-cancel').addEventListener('click', () => done(false));
                    document.getElementById('arka-fb-ok').addEventListener('click', () => done(true));
                });
            }
            if (!confirmed) return;
            window.__chatPresenceUnloading = true;
            if (window.__globalChatWs) {
                try { window.__globalChatWs.close(1000, 'Logout'); } catch (_) {}
                window.__globalChatWs = null;
            }
            try {
                const token = localStorage.getItem('jwt_token');
                if (token) {
                    const payload = JSON.parse(atob(token.split('.')[1]));
                    if (payload && payload.jti) {
                        fetch('/api/logout', {
                            method: 'POST',
                            keepalive: true,
                            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                            body: JSON.stringify({ session_id: payload.jti })
                        }).catch(() => {});
                    }
                }
            } catch (_) {}
            ['sessionToken', 'token', 'user', 'current_session_id', 'jwt_token', 'user_password'].forEach((k) => localStorage.removeItem(k));
            try { sessionStorage.removeItem('user_password'); } catch (_) {}
            window.location.href = '/login';
        };
    }

    // Fallback global presence for pages that load sidebar.js without auth.js (e.g., dashboard-moderator, monitoring)
    if (typeof window !== 'undefined' && !window.__globalChatPresenceInit) {
        const p = window.location.pathname || '';
        const token = localStorage.getItem('jwt_token') || localStorage.getItem('token') || '';
        if (token && p !== '/' && p !== '/login' && p !== '/index.html' && p !== '/forgot-password' && p !== '/reset-password') {
            window.__globalChatPresenceInit = true;
            const connectSidebarWs = () => {
                if (window.__chatPresenceUnloading) return;
                const t = localStorage.getItem('jwt_token') || localStorage.getItem('token') || '';
                if (!t) return;
                if (window.__globalChatWs && (window.__globalChatWs.readyState === WebSocket.OPEN || window.__globalChatWs.readyState === WebSocket.CONNECTING)) return;
                try {
                    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
                    const ws = new WebSocket(`${proto}//${window.location.host}/ws/chat?token=${encodeURIComponent(t)}`);
                    window.__globalChatWs = ws;
                    ws.onmessage = (evt) => {
                        try {
                            const data = JSON.parse(evt.data);
                            window.dispatchEvent(new CustomEvent('chat-ws-message', { detail: data }));
                        } catch (_) {}
                    };
                    ws.onclose = () => {
                        if (!window.__chatPresenceUnloading && (localStorage.getItem('jwt_token') || localStorage.getItem('token'))) {
                            setTimeout(connectSidebarWs, 3000);
                        }
                    };
                } catch (_) {}
            };
            const closeSidebarWs = () => {
                window.__chatPresenceUnloading = true;
                if (window.__globalChatWs) {
                    try { window.__globalChatWs.close(1000, 'Page closed'); } catch (_) {}
                }
            };
            window.addEventListener('pagehide', closeSidebarWs);
            window.addEventListener('beforeunload', closeSidebarWs);
            connectSidebarWs();
        }
    }

    let _chatUnreadFetching = false;
    let _chatUnreadQueued = false;
    async function refreshSidebarChatUnread() {
        const badge = document.getElementById('sidebar-chat-unread-badge');
        const token = localStorage.getItem('jwt_token') || localStorage.getItem('token') || '';
        if (!badge || !token) return;
        if (_chatUnreadFetching) {
            _chatUnreadQueued = true;
            return;
        }
        _chatUnreadFetching = true;
        try {
            const res = await fetch('/api/chat/conversations', {
                cache: 'no-store',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (!res.ok) return;
            const data = await res.json();
            const convs = Array.isArray(data && data.conversations) ? data.conversations : [];
            const unreadUsers = convs.filter((c) => Number(c && c.unread_count) > 0).length;
            const el = document.getElementById('sidebar-chat-unread-badge');
            if (!el) return;
            if (unreadUsers > 0) {
                el.textContent = unreadUsers > 99 ? '99+' : String(unreadUsers);
                el.style.display = 'inline-flex';
            } else {
                el.textContent = '';
                el.style.display = 'none';
            }
        } catch (_) {
        } finally {
            _chatUnreadFetching = false;
            if (_chatUnreadQueued) {
                _chatUnreadQueued = false;
                refreshSidebarChatUnread();
            }
        }
    }

    if (typeof window !== 'undefined' && !window.__sidebarChatUnreadBound) {
        window.__sidebarChatUnreadBound = true;
        window.addEventListener('chat-ws-message', (evt) => {
            const d = evt && evt.detail;
            if (!d) return;
            if (d.type === 'chat:message' || d.type === 'chat:read' || d.type === 'chat:group_created') {
                refreshSidebarChatUnread();
            }
        });
        window.addEventListener('chat-ws-status', (evt) => {
            if (evt && evt.detail && evt.detail.online) {
                refreshSidebarChatUnread();
            }
        });
    }

})();
