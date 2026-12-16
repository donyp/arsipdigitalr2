/**
 * Onboarding Tour — Guided Walkthrough (Driver.js)
 * Target: Dashboard Admin Zona (fase 1)
 *
 * Auto-start untuk first-time user (localStorage flag).
 * Replay manual via window.startOnboardingTour().
 */
(function () {
    'use strict';

    const TOUR_VERSION = 1;
    const STORAGE_KEY = 'onboarding_completed_v' + TOUR_VERSION;

    function isCompleted() {
        try { return localStorage.getItem(STORAGE_KEY) === 'true'; } catch (e) { return false; }
    }
    function markCompleted() {
        try { localStorage.setItem(STORAGE_KEY, 'true'); } catch (e) {}
    }
    function resetTour() {
        try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
    }

    function waitForElement(selector, timeout = 5000) {
        return new Promise((resolve) => {
            const start = Date.now();
            const check = () => {
                const el = document.querySelector(selector);
                if (el) return resolve(el);
                if (Date.now() - start > timeout) return resolve(null);
                setTimeout(check, 100);
            };
            check();
        });
    }

    function isDarkMode() {
        return document.documentElement.getAttribute('data-dark-mode') === 'true' ||
            document.body.classList.contains('dark-mode') ||
            localStorage.getItem('dark_mode_enabled') === 'true';
    }

    function getSteps() {
        const rawSteps = [
            {
                popover: {
                    title: 'Selamat Datang di Dashboard Zona',
                    description: 'Kenali fitur-fitur utama untuk mengelola arsip invoice zona Anda dalam beberapa langkah singkat.',
                    side: 'bottom',
                    align: 'center'
                }
            },
            {
                element: '.stats-grid',
                popover: {
                    title: 'Ringkasan Statistik Zona',
                    description: 'Pantau total invoice, status lunas, belum lunas, total pengambilan, dan nilai harga secara otomatis.',
                    side: 'bottom',
                    align: 'start'
                }
            },
            {
                element: '.filter-section',
                popover: {
                    title: 'Pencarian & Filter Cepat',
                    description: 'Cari invoice berdasarkan nomor, toko, supplier, keterangan (PPN/NON PPN), tahun, atau bulan.',
                    side: 'bottom',
                    align: 'start'
                }
            },
            {
                element: '.table-container',
                popover: {
                    title: 'Daftar & Aksi Invoice',
                    description: 'Lihat kelengkapan dokumen tiap invoice. Klik baris untuk detail atau gunakan tombol aksi untuk download.',
                    side: 'top',
                    align: 'start'
                }
            },
            {
                element: '#themeToggle',
                popover: {
                    title: 'Mode Gelap & Terang',
                    description: 'Ubah tampilan tema sesuai kenyamanan Anda. Preferensi tema disimpan otomatis.',
                    side: 'bottom',
                    align: 'end'
                }
            },
            {
                element: '#announcementNotifBtn',
                popover: {
                    title: 'Notifikasi Pengumuman',
                    description: 'Cek pengumuman terbaru dari admin. Badge merah menandakan pengumuman yang belum dibaca.',
                    side: 'bottom',
                    align: 'end'
                }
            },
            {
                element: '#profileBtn',
                popover: {
                    title: 'Profil & Pengaturan',
                    description: 'Kelola informasi akun Anda atau ubah pengaturan kapan saja dari menu ini.',
                    side: 'bottom',
                    align: 'end'
                }
            },
            {
                popover: {
                    title: 'Semua Siap!',
                    description: 'Anda sudah mengenal area kerja Dashboard Zona. Anda bisa mengulang panduan ini kapan saja melalui tombol Tour di header.',
                    side: 'bottom',
                    align: 'center'
                }
            }
        ];
        return rawSteps.filter((step) => !step.element || document.querySelector(step.element));
    }

    function startTour() {
        if (!window.driver || !window.driver.js) {
            console.warn('[Onboarding] Driver.js not loaded');
            return;
        }
        const dark = isDarkMode();
        const driver = window.driver.js.driver;
        const d = driver({
            showProgress: true,
            allowClose: true,
            animate: true,
            smoothScroll: true,
            overlayColor: dark ? 'rgba(4, 8, 20, 0.72)' : 'rgba(15, 23, 42, 0.45)',
            stagePadding: 10,
            stageRadius: 14,
            popoverClass: 'onboarding-popover',
            nextBtnText: 'Lanjut →',
            prevBtnText: '← Kembali',
            doneBtnText: 'Selesai',
            progressText: '{{current}} / {{total}}',
            steps: getSteps(),
            onDestroyed: () => markCompleted()
        });
        d.drive();
    }

    function showWelcomeModal() {
        const existing = document.getElementById('arka-tour-welcome-overlay');
        if (existing) existing.remove();

        const dark = isDarkMode();
        if (!document.getElementById('arka-tour-welcome-style')) {
            const style = document.createElement('style');
            style.id = 'arka-tour-welcome-style';
            style.textContent = `
                @keyframes arkaTourFadeIn { from { opacity: 0; } to { opacity: 1; } }
                @keyframes arkaTourPopIn {
                    from { opacity: 0; transform: translateY(10px) scale(0.96); }
                    to { opacity: 1; transform: translateY(0) scale(1); }
                }
                #arka-tour-welcome-overlay {
                    position: fixed; inset: 0; z-index: 99998;
                    display: flex; align-items: center; justify-content: center; padding: 16px;
                    animation: arkaTourFadeIn 0.18s ease-out forwards;
                }
                #arka-tour-welcome-overlay .arka-tour-card {
                    width: 100%; max-width: 410px; border-radius: 22px; padding: 28px 26px 24px;
                    text-align: center; font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
                    animation: arkaTourPopIn 0.22s cubic-bezier(0.22, 1, 0.36, 1) forwards;
                }
                #arka-tour-welcome-overlay .arka-tour-btn {
                    flex: 1; min-height: 42px; padding: 10px 16px; border-radius: 12px;
                    font-size: 13.5px; font-weight: 600; cursor: pointer;
                    transition: transform 0.15s ease, filter 0.18s ease, background-color 0.18s ease;
                    outline: none;
                }
                #arka-tour-welcome-overlay .arka-tour-btn:active { transform: scale(0.98); }
            `;
            document.head.appendChild(style);
        }

        const overlay = document.createElement('div');
        overlay.id = 'arka-tour-welcome-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.style.background = dark ? 'rgba(4, 8, 20, 0.68)' : 'rgba(15, 23, 42, 0.38)';
        overlay.style.backdropFilter = 'blur(8px)';
        overlay.style.webkitBackdropFilter = 'blur(8px)';

        const cardBg = dark ? 'rgba(15, 23, 42, 0.86)' : 'rgba(255, 255, 255, 0.88)';
        const cardBorder = dark ? '1px solid rgba(255, 255, 255, 0.14)' : '1px solid rgba(15, 23, 42, 0.10)';
        const cardShadow = dark
            ? '0 24px 60px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.08)'
            : '0 22px 54px rgba(15, 23, 42, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.9)';
        const titleColor = dark ? '#f8fafc' : '#0f172a';
        const descColor = dark ? '#94a3b8' : '#475569';
        const chipBg = dark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(15, 23, 42, 0.04)';
        const chipBorder = dark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(15, 23, 42, 0.08)';
        const skipBg = dark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(15, 23, 42, 0.05)';
        const skipBorder = dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.12)';
        const skipColor = dark ? '#e2e8f0' : '#334155';

        overlay.innerHTML = `
            <div class="arka-tour-card" style="
                background: ${cardBg}; border: ${cardBorder}; box-shadow: ${cardShadow};
                backdrop-filter: blur(24px) saturate(160%); -webkit-backdrop-filter: blur(24px) saturate(160%);
            ">
                <div style="
                    width: 52px; height: 52px; margin: 0 auto 14px; border-radius: 15px;
                    display: flex; align-items: center; justify-content: center;
                    background: rgba(59, 130, 246, 0.16); border: 1px solid rgba(96, 165, 250, 0.32);
                    color: ${dark ? '#60a5fa' : '#2563eb'};
                ">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <circle cx="12" cy="12" r="10"/>
                        <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>
                    </svg>
                </div>
                <h3 style="margin: 0 0 8px; font-size: 19px; font-weight: 700; color: ${titleColor}; letter-spacing: -0.015em;">
                    Selamat Datang di Dashboard Zona
                </h3>
                <p style="margin: 0 0 18px; font-size: 13.5px; line-height: 1.55; color: ${descColor};">
                    Ingin melihat panduan singkat fitur-fitur utama untuk mengelola arsip invoice zona Anda?
                </p>
                <div style="display: flex; justify-content: center; gap: 8px; flex-wrap: wrap; margin-bottom: 22px;">
                    <span style="padding: 5px 10px; border-radius: 9999px; font-size: 11px; font-weight: 600; background: ${chipBg}; border: 1px solid ${chipBorder}; color: ${descColor};">Statistik</span>
                    <span style="padding: 5px 10px; border-radius: 9999px; font-size: 11px; font-weight: 600; background: ${chipBg}; border: 1px solid ${chipBorder}; color: ${descColor};">Filter Cepat</span>
                    <span style="padding: 5px 10px; border-radius: 9999px; font-size: 11px; font-weight: 600; background: ${chipBg}; border: 1px solid ${chipBorder}; color: ${descColor};">Tabel Invoice</span>
                </div>
                <div style="display: flex; gap: 10px;">
                    <button type="button" id="arka-tour-skip-btn" class="arka-tour-btn" style="
                        background: ${skipBg}; border: 1px solid ${skipBorder}; color: ${skipColor};
                    ">Lewati</button>
                    <button type="button" id="arka-tour-start-btn" class="arka-tour-btn" style="
                        background: linear-gradient(135deg, #2563eb 0%, #4f46e5 100%);
                        border: 1px solid rgba(255, 255, 255, 0.20); color: #ffffff;
                        box-shadow: 0 8px 22px rgba(37, 99, 235, 0.32);
                    ">Mulai Tour</button>
                </div>
            </div>
        `;

        document.body.appendChild(overlay);

        const cleanup = (shouldStart) => {
            document.removeEventListener('keydown', onKeyDown);
            if (overlay.parentNode) overlay.remove();
            if (shouldStart) {
                startTour();
            } else {
                markCompleted();
            }
        };

        const onKeyDown = (e) => {
            if (e.key === 'Escape') cleanup(false);
        };

        document.addEventListener('keydown', onKeyDown);
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) cleanup(false);
        });
        document.getElementById('arka-tour-skip-btn').addEventListener('click', () => cleanup(false));
        document.getElementById('arka-tour-start-btn').addEventListener('click', () => cleanup(true));
        document.getElementById('arka-tour-start-btn').focus();
    }

    async function init() {
        if (isCompleted()) return;
        // Tunggu elemen utama siap
        const el = await waitForElement('.stats-grid', 8000);
        if (!el) return;  // halaman belum siap, skip
        // Delay kecil agar UI stabil
        setTimeout(() => {
            if (document.querySelector('.stats-grid')) showWelcomeModal();
        }, 800);
    }

    // Expose untuk replay manual
    window.startOnboardingTour = function () {
        resetTour();
        startTour();
    };
    window.resetOnboardingTour = resetTour;

    // Auto-init setelah auth siap (full page load)
    // Gunakan event 'spa-page-loaded' atau timeout sederhana, TANPA polling berat
    function tryInit() {
        // Jika sudah completed, skip (cepat)
        if (isCompleted()) return;
        // Tunggu elemen utama siap dengan timeout tunggal
        setTimeout(() => {
            if (isCompleted()) return;
            if (document.querySelector('.stats-grid')) init();
        }, 1500);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', tryInit);
    } else {
        tryInit();
    }
})();