/**
 * Dark Mode Initialization Script
 * This script handles dark mode CSS variables and initialization for all pages
 * Include this in the head of any page that needs dark mode support
 * Also include css/color-vars.css for complete color theming
 * 
 * Features:
 * - Smooth transitions between dark/light mode (1s)
 * - No flickering or jumping on page load
 * - Global CSS variables for consistent theming
 * - Prevents FOUC (Flash of Unstyled Content)
 * - Comprehensive color system for all components
 */

(function() {
    'use strict';

    // Synchronously mark no-sidebar-layout before first paint to prevent sidebar flash
    try {
        const rawUser = localStorage.getItem('user') || localStorage.getItem('user_info');
        if (rawUser) {
            const parsedUser = JSON.parse(rawUser);
            const r = String((parsedUser && parsedUser.role) || '').trim().toLowerCase();
            if (r === 'marketing' || r === 'admin_zona') {
                document.documentElement.classList.add('no-sidebar-layout');
            }
        }
    } catch (_) {}

    // Inject comprehensive smooth transition CSS at the very beginning
    const styleId = 'dark-mode-transitions-style';
    if (!document.getElementById(styleId)) {
        const style = document.createElement('style');
        style.id = styleId;
        style.textContent = `
            html.no-sidebar-layout #sidebar,
            body.no-sidebar-layout #sidebar {
                display: none !important;
            }
            html.no-sidebar-layout #unified-header,
            html.no-sidebar-layout #main-content,
            body.no-sidebar-layout #unified-header,
            body.no-sidebar-layout #main-content {
                margin-left: 0 !important;
                width: 100% !important;
            }
            /* ========================================
               EARLY PAGE LOAD BLUR - MUST BE FIRST
               ======================================== */
            #unified-header {
                filter: blur(8px) !important;
                transition: filter 0.5s ease-out !important;
            }

            /* ========================================
               DARK MODE SMOOTH TRANSITIONS
               ======================================== */
            
            /* Disable transitions on page load */
            html.no-transition,
            html.no-transition * {
                transition: none !important;
            }
            
            /* Enable smooth transitions with-transitions class */
            html.with-transitions,
            html.with-transitions body,
            html.with-transitions * {
                transition: background-color 0.15s ease, 
                           color 0.15s ease, 
                           border-color 0.15s ease,
                           box-shadow 0.15s ease,
                           fill 0.15s ease,
                           stroke 0.15s ease !important;
            }
            
            /* Prevent transition animations from blocking interactions */
            * {
                pointer-events: auto !important;
            }
            
            /* ========================================
               REFERENCE THEME (DEFAULT DARK - design.md)
               ======================================== */
            
            :root {
                --ds-canvas-gradient:
                    radial-gradient(ellipse 58% 48% at 12% 6%, rgba(147, 197, 253, 0.55) 0%, rgba(191, 219, 254, 0.28) 45%, transparent 76%),
                    radial-gradient(ellipse 60% 46% at 88% 8%, rgba(165, 180, 252, 0.45) 0%, rgba(199, 210, 254, 0.22) 45%, transparent 76%),
                    radial-gradient(ellipse 68% 52% at 54% 96%, rgba(125, 211, 252, 0.42) 0%, rgba(186, 230, 253, 0.20) 48%, transparent 78%),
                    linear-gradient(180deg, #f8fbff 0%, #eff6ff 48%, #e8f1fd 100%);
                --ds-surface-card: rgba(255, 255, 255, 0.62);
                --ds-surface-card-alt: rgba(255, 255, 255, 0.56);
                --ds-surface-pill: rgba(241, 245, 249, 0.72);
                --ds-border-subtle: rgba(15, 23, 42, 0.08);
                --ds-glass-blur: blur(18px) saturate(145%);
                --ds-glass-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.85), 0 8px 24px rgba(15, 23, 42, 0.06);
                --color-bg-primary: rgba(255, 255, 255, 0.62);
                --color-bg-secondary: rgba(255, 255, 255, 0.56);
                --color-bg-tertiary: rgba(241, 245, 249, 0.72);
                --color-text-primary: #0f172a;
                --color-text-secondary: #334155;
                --color-text-tertiary: #64748b;
                --color-border: rgba(15, 23, 42, 0.08);
                --color-border-dark: rgba(15, 23, 42, 0.14);
            }
            
            html {
                background: var(--ds-canvas-gradient) !important;
                background-attachment: fixed !important;
                min-height: 100%;
                height: auto !important;
                overflow-y: auto;
                font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            }
            
            body,
            body.bg-gray-50,
            html[data-dark-mode="true"] body {
                background: transparent !important;
                color: #f1f5f9;
                font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
                min-height: 0 !important;
                height: auto !important;
            }

            #app,
            #main-content {
                background: transparent !important;
            }
            
            /* ========================================
               DARK MODE (EXPLICIT)
               ======================================== */
            
            html[data-dark-mode="true"] {
                --ds-canvas-gradient:
                    radial-gradient(ellipse 55% 48% at 12% 6%, rgba(88, 80, 210, 0.52) 0%, rgba(56, 49, 138, 0.24) 45%, transparent 76%),
                    radial-gradient(ellipse 58% 46% at 88% 8%, rgba(139, 68, 198, 0.48) 0%, rgba(88, 44, 132, 0.22) 45%, transparent 76%),
                    radial-gradient(ellipse 68% 52% at 54% 96%, rgba(42, 108, 196, 0.50) 0%, rgba(25, 62, 118, 0.22) 48%, transparent 78%),
                    linear-gradient(180deg, #161733 0%, #0d101b 46%, #0b0f1c 100%);
                --ds-surface-card: rgba(20, 23, 34, 0.46);
                --ds-surface-card-alt: rgba(22, 26, 38, 0.48);
                --ds-surface-pill: rgba(30, 33, 46, 0.54);
                --ds-border-subtle: rgba(255, 255, 255, 0.09);
                --ds-glass-blur: blur(18px) saturate(145%);
                --ds-glass-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 8px 24px rgba(0, 0, 0, 0.22);
                background-color: #0b0e15;
                color: #f1f5f9;
                --color-bg-primary: rgba(20, 23, 34, 0.46);
                --color-bg-secondary: rgba(22, 26, 38, 0.48);
                --color-bg-tertiary: rgba(30, 33, 46, 0.54);
                --color-text-primary: #ffffff;
                --color-text-secondary: #f1f5f9;
                --color-text-tertiary: #9ca3af;
                --color-border: rgba(255, 255, 255, 0.08);
                --color-border-dark: rgba(255, 255, 255, 0.14);
            }
        `;
        document.head.insertBefore(style, document.head.firstChild);
    }

    // Function to apply CSS variables based on dark mode
    window.applyDarkModeInlineStyles = function(isDark) {
        // If isDark is not passed, determine from localStorage
        if (isDark === undefined) {
            isDark = localStorage.getItem('dark_mode_enabled') === 'true';
        }
        
        const root = document.documentElement;
        
        if (isDark) {
            // Dark mode variables (blue-black / indigo-violet glass)
            root.setAttribute('data-dark-mode', 'true');
            root.style.setProperty('--ds-canvas-gradient', 'radial-gradient(ellipse 55% 48% at 12% 6%, rgba(88, 80, 210, 0.52) 0%, rgba(56, 49, 138, 0.24) 45%, transparent 76%), radial-gradient(ellipse 58% 46% at 88% 8%, rgba(139, 68, 198, 0.48) 0%, rgba(88, 44, 132, 0.22) 45%, transparent 76%), radial-gradient(ellipse 68% 52% at 54% 96%, rgba(42, 108, 196, 0.50) 0%, rgba(25, 62, 118, 0.22) 48%, transparent 78%), linear-gradient(180deg, #161733 0%, #0d101b 46%, #0b0f1c 100%)');
            root.style.setProperty('--ds-surface-card', 'rgba(20, 23, 34, 0.46)');
            root.style.setProperty('--ds-surface-card-alt', 'rgba(22, 26, 38, 0.48)');
            root.style.setProperty('--ds-surface-pill', 'rgba(30, 33, 46, 0.54)');
            root.style.setProperty('--ds-border-subtle', 'rgba(255, 255, 255, 0.09)');
            root.style.setProperty('--ds-glass-shadow', 'inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 8px 24px rgba(0, 0, 0, 0.22)');
            root.style.setProperty('--color-bg-primary', 'rgba(20, 23, 34, 0.46)');
            root.style.setProperty('--color-bg-secondary', 'rgba(22, 26, 38, 0.48)');
            root.style.setProperty('--color-bg-tertiary', 'rgba(30, 33, 46, 0.54)');
            root.style.setProperty('--color-text-primary', '#ffffff');
            root.style.setProperty('--color-text-secondary', '#f1f5f9');
            root.style.setProperty('--color-text-tertiary', '#9ca3af');
            root.style.setProperty('--color-border', 'rgba(255, 255, 255, 0.08)');
            root.style.setProperty('--color-border-dark', 'rgba(255, 255, 255, 0.14)');
        } else {
            // Light mode variables (white-blue gradient + white glass)
            root.setAttribute('data-dark-mode', 'false');
            root.style.setProperty('--ds-canvas-gradient', 'radial-gradient(ellipse 58% 48% at 12% 6%, rgba(147, 197, 253, 0.55) 0%, rgba(191, 219, 254, 0.28) 45%, transparent 76%), radial-gradient(ellipse 60% 46% at 88% 8%, rgba(165, 180, 252, 0.45) 0%, rgba(199, 210, 254, 0.22) 45%, transparent 76%), radial-gradient(ellipse 68% 52% at 54% 96%, rgba(125, 211, 252, 0.42) 0%, rgba(186, 230, 253, 0.20) 48%, transparent 78%), linear-gradient(180deg, #f8fbff 0%, #eff6ff 48%, #e8f1fd 100%)');
            root.style.setProperty('--ds-surface-card', 'rgba(255, 255, 255, 0.62)');
            root.style.setProperty('--ds-surface-card-alt', 'rgba(255, 255, 255, 0.56)');
            root.style.setProperty('--ds-surface-pill', 'rgba(241, 245, 249, 0.72)');
            root.style.setProperty('--ds-border-subtle', 'rgba(15, 23, 42, 0.08)');
            root.style.setProperty('--ds-glass-shadow', 'inset 0 1px 0 rgba(255, 255, 255, 0.85), 0 8px 24px rgba(15, 23, 42, 0.06)');
            root.style.setProperty('--color-bg-primary', 'rgba(255, 255, 255, 0.62)');
            root.style.setProperty('--color-bg-secondary', 'rgba(255, 255, 255, 0.56)');
            root.style.setProperty('--color-bg-tertiary', 'rgba(241, 245, 249, 0.72)');
            root.style.setProperty('--color-text-primary', '#0f172a');
            root.style.setProperty('--color-text-secondary', '#334155');
            root.style.setProperty('--color-text-tertiary', '#64748b');
            root.style.setProperty('--color-border', 'rgba(15, 23, 42, 0.08)');
            root.style.setProperty('--color-border-dark', 'rgba(15, 23, 42, 0.14)');
        }
    };

    // Add no-transition class initially to prevent flashing on load
    document.documentElement.classList.add('no-transition');
    
    // Initialize reference dark theme by default (unless user explicitly chose light mode)
    if (localStorage.getItem('dark_mode_enabled') !== 'false') {
        document.documentElement.setAttribute('data-dark-mode', 'true');
        window.applyDarkModeInlineStyles(true);
    } else {
        window.applyDarkModeInlineStyles(false);
    }
    
    // Remove blur from header when page finishes loading
    const removeHeaderBlur = () => {
        const header = document.getElementById('unified-header');
        if (header) {
            // Remove blur filter - check multiple times to ensure it sticks
            header.style.filter = 'blur(0px) !important';
            header.style.removeProperty('filter');
        }
        // Enable transitions
        document.documentElement.classList.remove('no-transition');
        document.documentElement.classList.add('with-transitions');
    };
    
    // Wait for multiple indicators that page is truly loaded
    let loadCheckCount = 0;
    const checkPageLoaded = setInterval(() => {
        if (document.readyState === 'complete') {
            clearInterval(checkPageLoaded);
            // Delay a bit more to ensure all content is rendered
            setTimeout(removeHeaderBlur, 300);
        }
        loadCheckCount++;
        if (loadCheckCount > 50) {
            clearInterval(checkPageLoaded);
            removeHeaderBlur();
        }
    }, 100);
    
    if (document.readyState === 'complete') {
        // Page already loaded
        setTimeout(removeHeaderBlur, 300);
    } else {
        window.addEventListener('load', () => {
            setTimeout(removeHeaderBlur, 300);
        });
    }
})();
