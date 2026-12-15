# Design System Spec — Pusat Arsip Anka (Measured from Reference)

Diekstrak dari 2 screenshot referensi UI (`1024×443` preview): tampilan **Dashboard** dan **Pusat Kolaborasi**.
Dokumen ini menjadi sumber arah desain (*Redesign Route*) untuk seluruh halaman menu Pusat Arsip Anka.

---

## 1. `:root` CSS Custom Properties (Measured Tokens)

```css
:root {
  /* Canvas & Ambient Surfaces */
  --ds-bg-canvas: #0b0e15;
  --ds-bg-canvas-top: #121327;
  --ds-bg-ambient-accent: #34244b;
  --ds-bg-sidebar-top: #1c1d40;
  --ds-bg-sidebar-base: #11151b;

  /* Elevated Surfaces (Cards, Pills, Inputs) */
  --ds-surface-card: #181c25;
  --ds-surface-card-alt: #1b2026;
  --ds-surface-pill: #23232f;
  --ds-surface-active: #2e2f40;

  /* Borders */
  --ds-border-subtle: rgba(255, 255, 255, 0.08);
  --ds-border-control: rgba(255, 255, 255, 0.12);
  --ds-border-focus: #60a5fa;

  /* Typography */
  --ds-text-primary: #ffffff;
  --ds-text-body: #f1f5f9;
  --ds-text-muted: #9ca3af;
  --ds-text-subtle: #64748b;

  /* Radii */
  --ds-radius-sidebar: 20px;
  --ds-radius-card: 16px;
  --ds-radius-stat: 12px;
  --ds-radius-pill: 9999px;

  /* Elevation */
  --ds-shadow-sidebar: 0 14px 32px rgba(0, 0, 0, 0.35);
  --ds-shadow-card: 0 4px 16px rgba(0, 0, 0, 0.25);

  /* Font */
  --ds-font-sans: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}
```

---

## 2. Tipografi & Skala

| Elemen | Ukuran | Weight | Warna |
| :--- | :--- | :--- | :--- |
| Page Title / Greeting (`Selamat sore, Doni`, `Pusat Kolaborasi`) | `24px – 28px` | `700` | `#ffffff` |
| Page Subtitle (`Selasa, 15 Desember 2026`) | `13px` | `400` | `#9ca3af` |
| Section Label (`UTAMA`, `APLIKASI & KOMUNIKASI`) | `11px` | `600` (`uppercase`, `0.08em`) | `#9ca3af` |
| Card Title (`Riwayat pesanan terbaru`) | `14px` | `600` | `#f1f5f9` |
| Card Subtitle / Empty State | `12px – 13px` | `400` | `#9ca3af` |
| Stat Label | `11px – 12px` | `500` | `#9ca3af` |
| Stat Number | `20px` | `700` | `#ffffff` |

---

## 3. Pola Komponen Utama

1. **Page Shell & Background**:
   - Latar utama `#0b0e15` dengan radial ambient top-right lembut (`radial-gradient(circle at 88% 8%, rgba(58, 36, 85, 0.45), transparent 42%)`).
   - Sidebar kiri floating/rounded `#1c1d40` → `#11151b`, active pill `#2e2f40` (sudah diterapkan di `js/sidebar.js`).
2. **Top Header Bar**:
   - Judul & tanggal/role di kiri; grup kontrol di kanan:
     - Search pill (`#23232f`, `border-radius: 9999px`, `1px solid rgba(255,255,255,0.12)`) dengan badge shortcut `Ctrl K`.
     - Icon button bulat (pesan, notifikasi).
     - User profile pill (avatar + nama + role).
3. **Segmented Tab Switch (`Tugas | Papan Pesanan`, `Kanban | Daftar`)**:
   - Container pill `#181c25` dengan border `rgba(255,255,255,0.08)`, tab aktif `#2e2f40` teks putih, tab non-aktif `#9ca3af`.
4. **Compact Stat Cards**:
   - Grid horizontal kompak (`border-radius: 12px`, `#181c25`, `1px solid rgba(255,255,255,0.08)`), padding `12px 16px`, label kecil di atas, angka tebal di bawah.
5. **Unified Pill Filter Bar**:
   - Satu baris pill penuh (`border-radius: 9999px`, `#181c25`, `1px solid rgba(255,255,255,0.12)`) yang menggabungkan pemilih bulan/tanggal, dropdown status, dan input pencarian inline.
6. **Content & Empty-State Cards**:
   - Container `#181c25` / `#1b2026`, `border-radius: 16px`, `1px solid rgba(255,255,255,0.08)`, header ringkas di kiri atas dan empty state terpusat di tengah.
