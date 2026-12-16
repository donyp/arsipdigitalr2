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

    // Inject comprehensive smooth transition CSS at the very beginning
    const styleId = 'dark-mode-transitions-style';
    if (!document.getElementById(styleId)) {
        const style = document.createElement('style');
        style.id = styleId;
        style.textContent = `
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
                    radial-gradient(ellipse 55% 48% at 12% 6%, rgba(88, 80, 210, 0.52) 0%, rgba(56, 49, 138, 0.24) 45%, transparent 76%),
                    radial-gradient(ellipse 58% 46% at 88% 8%, rgba(139, 68, 198, 0.48) 0%, rgba(88, 44, 132, 0.22) 45%, transparent 76%),
                    radial-gradient(ellipse 68% 52% at 54% 96%, rgba(42, 108, 196, 0.50) 0%, rgba(25, 62, 118, 0.22) 48%, transparent 78%),
                    linear-gradient(180deg, #161733 0%, #0d101b 46%, #0b0f1c 100%);
                --color-bg-primary: rgba(20, 23, 34, 0.46);
                --color-bg-secondary: rgba(22, 26, 38, 0.48);
                --color-bg-tertiary: rgba(30, 33, 46, 0.54);
                --color-text-primary: #ffffff;
                --color-text-secondary: #f1f5f9;
                --color-text-tertiary: #9ca3af;
                --color-border: rgba(255, 255, 255, 0.08);
                --color-border-dark: rgba(255, 255, 255, 0.14);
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
                background-color: #0b0e15;
                color: #f1f5f9;
                --color-bg-primary: #181c25;
                --color-bg-secondary: #1b2026;
                --color-bg-tertiary: #23232f;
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
            // Dark mode variables (design.md reference)
            root.setAttribute('data-dark-mode', 'true');
            root.style.setProperty('--color-bg-primary', 'rgba(20, 23, 34, 0.46)');
            root.style.setProperty('--color-bg-secondary', 'rgba(22, 26, 38, 0.48)');
            root.style.setProperty('--color-bg-tertiary', 'rgba(30, 33, 46, 0.54)');
            root.style.setProperty('--color-text-primary', '#ffffff');
            root.style.setProperty('--color-text-secondary', '#f1f5f9');
            root.style.setProperty('--color-text-tertiary', '#9ca3af');
            root.style.setProperty('--color-border', 'rgba(255, 255, 255, 0.08)');
            root.style.setProperty('--color-border-dark', 'rgba(255, 255, 255, 0.14)');
        } else {
            // Light mode variables (improved contrast)
            root.setAttribute('data-dark-mode', 'false');
            root.style.setProperty('--color-bg-primary', '#ffffff');
            root.style.setProperty('--color-bg-secondary', '#f8f9fa');
            root.style.setProperty('--color-bg-tertiary', '#f0f2f5');
            root.style.setProperty('--color-text-primary', '#0a0e27');
            root.style.setProperty('--color-text-secondary', '#4a5568');
            root.style.setProperty('--color-text-tertiary', '#718096');
            root.style.setProperty('--color-border', '#d2d6dc');
            root.style.setProperty('--color-border-dark', '#bcc1cc');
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
