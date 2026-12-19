// ANKA Form Builder & Responses Controller
(function () {
    'use strict';

    var THEMES = [
        { name: 'Indigo', color: '#6366f1' },
        { name: 'Emerald', color: '#10b981' },
        { name: 'Rose', color: '#f43f5e' },
        { name: 'Amber', color: '#f59e0b' },
        { name: 'Cyan', color: '#06b6d4' },
        { name: 'Slate', color: '#475569' }
    ];

    var FIELD_TYPES = [
        { value: 'short_text', label: 'Jawaban Singkat', icon: 'fa-grip-lines' },
        { value: 'paragraph', label: 'Paragraf', icon: 'fa-align-left' },
        { value: 'multiple_choice', label: 'Pilihan Ganda', icon: 'fa-circle-dot' },
        { value: 'checkboxes', label: 'Kotak Centang', icon: 'fa-square-check' },
        { value: 'dropdown', label: 'Drop-down', icon: 'fa-caret-square-down' },
        { value: 'linear_scale', label: 'Skala Linier', icon: 'fa-sliders' },
        { value: 'date', label: 'Tanggal', icon: 'fa-calendar-days' },
        { value: 'time', label: 'Waktu', icon: 'fa-clock' },
        { value: 'section', label: 'Bagian / Pemisah', icon: 'fa-grip-horizontal' }
    ];

    var TEMPLATES = {
        blank: {
            title: 'Formulir Tanpa Judul',
            description: '',
            theme_color: '#6366f1',
            fields: [
                {
                    id: 'q_1',
                    type: 'multiple_choice',
                    label: 'Pertanyaan Tanpa Judul',
                    description: '',
                    required: false,
                    options: ['Opsi 1'],
                    otherOption: false,
                    scaleMin: 1,
                    scaleMax: 5,
                    scaleMinLabel: '',
                    scaleMaxLabel: ''
                }
            ]
        },
        feedback: {
            title: 'Survei Kepuasan Layanan ANKA',
            description: 'Mohon luangkan waktu sejenak untuk menilai layanan kami.',
            theme_color: '#10b981',
            fields: [
                { id: 'q_fb_1', type: 'short_text', label: 'Nama Toko / Zona', description: '', required: true, options: ['Opsi 1'], otherOption: false, scaleMin: 1, scaleMax: 5, scaleMinLabel: '', scaleMaxLabel: '' },
                { id: 'q_fb_2', type: 'linear_scale', label: 'Seberapa puas Anda dengan layanan pengiriman?', description: '', required: true, options: [], otherOption: false, scaleMin: 1, scaleMax: 5, scaleMinLabel: 'Sangat Kurang', scaleMaxLabel: 'Sangat Puas' },
                { id: 'q_fb_3', type: 'multiple_choice', label: 'Apakah dokumen invoice & surat jalan lengkap?', description: '', required: true, options: ['Lengkap', 'Kurang Lengkap', 'Tidak Ada'], otherOption: false, scaleMin: 1, scaleMax: 5, scaleMinLabel: '', scaleMaxLabel: '' },
                { id: 'q_fb_4', type: 'paragraph', label: 'Saran atau masukan tambahan', description: '', required: false, options: [], otherOption: false, scaleMin: 1, scaleMax: 5, scaleMinLabel: '', scaleMaxLabel: '' }
            ]
        },
        report: {
            title: 'Laporan Operasional Harian',
            description: 'Form pelaporan kendala atau kebutuhan operasional.',
            theme_color: '#06b6d4',
            fields: [
                { id: 'q_rp_1', type: 'short_text', label: 'Nama Pelapor', description: '', required: true, options: [], otherOption: false, scaleMin: 1, scaleMax: 5, scaleMinLabel: '', scaleMaxLabel: '' },
                { id: 'q_rp_2', type: 'dropdown', label: 'Kategori Laporan', description: '', required: true, options: ['Pengiriman', 'Dokumen Invoice', 'Kendaraan', 'Lain-lain'], otherOption: false, scaleMin: 1, scaleMax: 5, scaleMinLabel: '', scaleMaxLabel: '' },
                { id: 'q_rp_3', type: 'date', label: 'Tanggal Kejadian', description: '', required: true, options: [], otherOption: false, scaleMin: 1, scaleMax: 5, scaleMinLabel: '', scaleMaxLabel: '' },
                { id: 'q_rp_4', type: 'paragraph', label: 'Detail Laporan', description: '', required: true, options: [], otherOption: false, scaleMin: 1, scaleMax: 5, scaleMinLabel: '', scaleMaxLabel: '' }
            ]
        }
    };

    var state = {
        view: 'list',
        tab: 'questions',
        respTab: 'summary',
        respIndex: 0,
        forms: [],
        currentForm: null,
        activeFieldId: null,
        responses: [],
        dirty: false,
        saving: false,
        saveVersion: 0,
        saveTimer: null,
        search: '',
        sse: null,
        pendingTemplate: null
    };

    function $(id) { return document.getElementById(id); }

    function esc(s) {
        return String(s === null || s === undefined ? '' : s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function genId(prefix) {
        return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    }

    function apiBase() {
        return window.location.hostname === 'localhost' ? 'http://localhost:5000' : 'https://arsipdigitalanka.cloud';
    }

    async function apiFetch(path, opts) {
        var token = (window.API && typeof window.API.getToken === 'function')
            ? window.API.getToken()
            : localStorage.getItem('jwt_token');
        var headers = Object.assign({ 'Content-Type': 'application/json' }, (opts && opts.headers) || {});
        if (token) headers.Authorization = 'Bearer ' + token;
        var res = await fetch(apiBase() + path, Object.assign({}, opts || {}, { headers: headers }));
        var data = await res.json().catch(function () { return {}; });
        if (!res.ok) throw new Error(data.error || ('Request gagal (' + res.status + ')'));
        return data;
    }

    function toast(msg, type) {
        if (window.Toast && typeof window.Toast[type || 'info'] === 'function') {
            window.Toast[type || 'info'](msg);
            return;
        }
        var el = $('afToast');
        if (!el) return;
        el.className = 'af-toast show ' + (type || 'info');
        el.textContent = msg;
        clearTimeout(toast._t);
        toast._t = setTimeout(function () { el.classList.remove('show'); }, 3200);
    }

    function formPublicUrl(slug) {
        if (window.location.hostname === 'localhost') {
            return window.location.origin + '/form/' + encodeURIComponent(slug);
        }
        return 'https://ankaform.my.id/' + encodeURIComponent(slug);
    }

    function copyText(text) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () {
                toast('Link formulir disalin', 'success');
            }).catch(function () { fallbackCopy(text); });
        } else {
            fallbackCopy(text);
        }
    }

    function fallbackCopy(text) {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); toast('Link formulir disalin', 'success'); } catch (e) { /* ignore */ }
        document.body.removeChild(ta);
    }

    function setSaveStatus(text) {
        var el = $('afSaveStatus');
        if (el) el.textContent = text;
    }

    function scheduleAutoSave() {
        state.dirty = true;
        state.saveVersion++;
        setSaveStatus('Menyimpan…');
        clearTimeout(state.saveTimer);
        state.saveTimer = setTimeout(function () {
            saveCurrentForm(true);
        }, 700);
    }

    async function saveCurrentForm(silent) {
        if (!state.currentForm || state.saving) return;
        state.saving = true;
        var ver = state.saveVersion;
        try {
            var f = state.currentForm;
            var bodyPayload = {
                title: f.title,
                description: f.description,
                theme_color: f.theme_color,
                is_published: f.is_published,
                close_at: f.close_at || null,
                max_responses: Number(f.max_responses) > 0 ? Math.floor(Number(f.max_responses)) : null,
                require_login: f.require_login,
                collect_name: f.collect_name,
                confirmation_message: f.confirmation_message,
                fields: f.fields
            };
            var res = await apiFetch('/api/anka-forms/' + encodeURIComponent(f.id), {
                method: 'PUT',
                body: JSON.stringify(bodyPayload)
            });
            if (res && res.form && state.currentForm && state.currentForm.id === res.form.id) {
                state.currentForm.updated_at = res.form.updated_at || state.currentForm.updated_at;
            }
            if (state.saveVersion === ver) {
                state.dirty = false;
                setSaveStatus('Semua perubahan tersimpan');
            }
            if (!silent) toast('Formulir disimpan', 'success');
        } catch (err) {
            setSaveStatus('Gagal menyimpan');
            toast(err.message || 'Gagal menyimpan formulir', 'error');
        } finally {
            state.saving = false;
            if (state.saveVersion !== ver && state.currentForm) {
                scheduleAutoSave();
            }
        }
    }

    // Load & render list view
    async function loadFormsList() {
        var grid = $('afFormsGrid');
        if (grid) grid.innerHTML = '<div class="af-loading">Memuat formulir…</div>';
        try {
            var data = await apiFetch('/api/anka-forms');
            state.forms = data.forms || [];
            renderFormsList();
        } catch (err) {
            if (grid) grid.innerHTML = '<div class="af-empty">' + esc(err.message) + '</div>';
        }
    }

    function renderFormsList() {
        var grid = $('afFormsGrid');
        if (!grid) return;
        var q = state.search.trim().toLowerCase();
        var list = state.forms.filter(function (f) {
            if (!q) return true;
            return (f.title || '').toLowerCase().includes(q) || (f.description || '').toLowerCase().includes(q);
        });

        if (!list.length) {
            grid.innerHTML = '<div class="af-empty"><i class="fas fa-clipboard-list"></i><div>' +
                (q ? 'Tidak ada formulir yang cocok.' : 'Belum ada formulir. Pilih template di atas untuk membuat formulir pertama.') +
                '</div></div>';
            return;
        }

        grid.innerHTML = list.map(function (f) {
            var countQ = Array.isArray(f.fields) ? f.fields.filter(function (x) { return x.type !== 'section'; }).length : 0;
            var countR = Number(f.response_count || 0);
            var updated = f.updated_at ? new Date(f.updated_at).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) : '-';
            var badge = f.is_published
                ? '<span class="af-badge af-badge-open">Aktif</span>'
                : '<span class="af-badge af-badge-closed">Ditutup</span>';

            return '<div class="af-form-card" data-form-id="' + esc(f.id) + '">' +
                '<div class="af-form-accent" style="background:' + esc(f.theme_color || '#6366f1') + '"></div>' +
                '<div class="af-form-card-body">' +
                    '<div class="af-form-card-top">' +
                        '<h3 class="af-form-card-title" data-act="open-form">' + esc(f.title || 'Formulir Tanpa Judul') + '</h3>' +
                        badge +
                    '</div>' +
                    '<p class="af-form-card-desc">' + esc(f.description || 'Tidak ada deskripsi') + '</p>' +
                    '<div class="af-form-card-meta">' +
                        '<span><i class="fas fa-list-check"></i> ' + countQ + ' pertanyaan</span>' +
                        '<span><i class="fas fa-inbox"></i> ' + countR + ' tanggapan</span>' +
                        '<span><i class="fas fa-clock"></i> ' + esc(updated) + '</span>' +
                    '</div>' +
                    '<div class="af-form-card-actions">' +
                        '<button type="button" class="af-btn af-btn-sm af-btn-primary" data-act="open-form"><i class="fas fa-pen"></i> Edit</button>' +
                        '<button type="button" class="af-btn af-btn-sm" data-act="open-responses"><i class="fas fa-chart-pie"></i> Tanggapan</button>' +
                        '<button type="button" class="af-btn af-btn-sm" data-act="toggle-publish" title="' + (f.is_published ? 'Nonaktifkan formulir' : 'Aktifkan formulir') + '"><i class="fas fa-power-off"></i> ' + (f.is_published ? 'Nonaktifkan' : 'Aktifkan') + '</button>' +
                        '<button type="button" class="af-btn af-btn-sm" data-act="copy-link" title="Salin link formulir"><i class="fas fa-link"></i></button>' +
                        '<button type="button" class="af-btn af-btn-sm" data-act="preview-form" title="Buka formulir"><i class="fas fa-arrow-up-right-from-square"></i></button>' +
                        '<button type="button" class="af-btn af-btn-sm" data-act="dup-form" title="Duplikat"><i class="fas fa-copy"></i></button>' +
                        '<button type="button" class="af-btn af-btn-sm af-btn-danger-ghost" data-act="del-form" title="Hapus"><i class="fas fa-trash"></i></button>' +
                    '</div>' +
                '</div>' +
            '</div>';
        }).join('');
    }

    function toSlug(text) {
        return String(text || '')
            .toLowerCase()
            .replace(/\s+/g, '')
            .replace(/[^a-z0-9-]/g, '')
            .replace(/-+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 60);
    }

    function openCreateModal(key) {
        var tpl = TEMPLATES[key] || TEMPLATES.blank;
        state.pendingTemplate = key;
        var modal = $('afCreateModal');
        var titleIn = $('afNewTitle');
        var slugIn = $('afNewSlug');
        var previewEl = $('afNewUrlPreview');
        var initialTitle = key === 'blank' ? '' : tpl.title;
        var initialSlug = toSlug(initialTitle);
        titleIn.value = initialTitle;
        slugIn.value = initialSlug;
        slugIn.setAttribute('data-manual', '0');
        previewEl.textContent = formPublicUrl(initialSlug || 'judul-form');
        modal.style.display = 'flex';
        setTimeout(function () { titleIn.focus(); }, 30);
    }

    function closeCreateModal() {
        var modal = $('afCreateModal');
        if (modal) modal.style.display = 'none';
        state.pendingTemplate = null;
    }

    async function submitCreateModal() {
        var key = state.pendingTemplate || 'blank';
        var tpl = TEMPLATES[key] || TEMPLATES.blank;
        var title = ($('afNewTitle').value || '').trim() || tpl.title;
        var slug = toSlug($('afNewSlug').value || '') || toSlug(title) || 'formulir';
        var btn = $('afCreateSubmitBtn');
        btn.disabled = true;
        btn.textContent = 'Membuat…';
        try {
            var fields = tpl.fields.map(function (f) {
                return Object.assign({}, f, { id: genId('q') });
            });
            var res = await apiFetch('/api/anka-forms', {
                method: 'POST',
                body: JSON.stringify({
                    title: title,
                    slug: slug,
                    description: tpl.description,
                    theme_color: tpl.theme_color,
                    fields: fields
                })
            });
            closeCreateModal();
            toast('Formulir dibuat', 'success');
            openEditor(res.form.id, 'questions');
        } catch (err) {
            toast(err.message || 'Gagal membuat formulir', 'error');
        } finally {
            btn.disabled = false;
            btn.textContent = 'Buat Formulir';
        }
    }

    async function openEditor(formId, initialTab) {
        try {
            var data = await apiFetch('/api/anka-forms/' + encodeURIComponent(formId));
            state.currentForm = data.form;
            if (!Array.isArray(state.currentForm.fields)) state.currentForm.fields = [];
            state.activeFieldId = state.currentForm.fields[0] ? state.currentForm.fields[0].id : null;
            state.view = 'editor';
            state.tab = initialTab || 'questions';
            state.dirty = false;
            setSaveStatus('Semua perubahan tersimpan');
            renderView();
            if (state.tab === 'responses') await loadResponses();
        } catch (err) {
            toast(err.message || 'Gagal membuka formulir', 'error');
        }
    }

    function backToList() {
        clearTimeout(state.saveTimer);
        if (state.dirty && state.currentForm) {
            saveCurrentForm(true);
        }
        state.view = 'list';
        state.currentForm = null;
        renderView();
        loadFormsList();
    }

    function renderView() {
        var listEl = $('afListView');
        var edEl = $('afEditorView');
        if (listEl) listEl.style.display = state.view === 'list' ? 'block' : 'none';
        if (edEl) edEl.style.display = state.view === 'editor' ? 'block' : 'none';
        if (state.view === 'editor') {
            renderEditorHeader();
            renderEditorTabs();
        }
    }

    function renderEditorHeader() {
        var f = state.currentForm;
        if (!f) return;
        var titleInput = $('afTopTitle');
        if (titleInput && titleInput.value !== f.title) titleInput.value = f.title || '';
        var respBadge = $('afRespCountBadge');
        if (respBadge) respBadge.textContent = String(f.response_count || 0);
        var pubBtn = $('afTogglePublishBtn');
        if (pubBtn) {
            var pubSpan = pubBtn.querySelector('span');
            if (pubSpan) pubSpan.textContent = f.is_published ? 'Aktif' : 'Nonaktif';
            pubBtn.classList.toggle('af-btn-success', Boolean(f.is_published));
            pubBtn.classList.toggle('af-btn-danger-ghost', !f.is_published);
            pubBtn.title = f.is_published ? 'Klik untuk nonaktifkan formulir' : 'Klik untuk aktifkan formulir';
        }
        document.documentElement.style.setProperty('--af-accent', f.theme_color || '#6366f1');
    }

    function renderEditorTabs() {
        document.querySelectorAll('.af-ed-tab').forEach(function (b) {
            b.classList.toggle('active', b.getAttribute('data-tab') === state.tab);
        });
        $('afTabQuestions').style.display = state.tab === 'questions' ? 'block' : 'none';
        $('afTabResponses').style.display = state.tab === 'responses' ? 'block' : 'none';
        $('afTabSettings').style.display = state.tab === 'settings' ? 'block' : 'none';

        if (state.tab === 'questions') renderQuestionsTab();
        if (state.tab === 'responses') renderResponsesTab();
        if (state.tab === 'settings') renderSettingsTab();
    }

    function renderQuestionsTab() {
        var f = state.currentForm;
        if (!f) return;
        var host = $('afQuestionsHost');
        if (!host) return;

        var accent = f.theme_color || '#6366f1';
        var html = '<div class="af-q-header-card">' +
            '<div class="af-q-accent-bar" style="background:' + esc(accent) + '"></div>' +
            '<input id="afFormTitleInput" class="af-title-input" value="' + esc(f.title || '') + '" placeholder="Judul Formulir">' +
            '<textarea id="afFormDescInput" class="af-desc-input" rows="2" placeholder="Deskripsi formulir (opsional)">' + esc(f.description || '') + '</textarea>' +
        '</div>';

        f.fields.forEach(function (q, idx) {
            var isActive = q.id === state.activeFieldId;
            var isSection = q.type === 'section';
            var typeOpts = FIELD_TYPES.map(function (t) {
                return '<option value="' + t.value + '"' + (t.value === q.type ? ' selected' : '') + '>' + esc(t.label) + '</option>';
            }).join('');

            var bodyHtml = '';
            if (q.type === 'short_text') {
                bodyHtml = '<div class="af-preview-line">Teks jawaban singkat</div>';
            } else if (q.type === 'paragraph') {
                bodyHtml = '<div class="af-preview-line af-preview-long">Teks jawaban panjang (paragraf)</div>';
            } else if (q.type === 'date') {
                bodyHtml = '<div class="af-preview-line"><i class="fas fa-calendar-days"></i> Tanggal (hh/bb/tttt)</div>';
            } else if (q.type === 'time') {
                bodyHtml = '<div class="af-preview-line"><i class="fas fa-clock"></i> Waktu (jj:mm)</div>';
            } else if (q.type === 'linear_scale') {
                bodyHtml = '<div class="af-scale-editor">' +
                    '<div class="af-scale-row">' +
                        '<label>Dari <select class="af-mini-select" data-qact="scale-min">' +
                            '<option value="0"' + (q.scaleMin === 0 ? ' selected' : '') + '>0</option>' +
                            '<option value="1"' + (q.scaleMin !== 0 ? ' selected' : '') + '>1</option>' +
                        '</select></label>' +
                        '<span>sampai</span>' +
                        '<select class="af-mini-select" data-qact="scale-max">' +
                            [2, 3, 4, 5, 6, 7, 8, 9, 10].map(function (n) {
                                return '<option value="' + n + '"' + (q.scaleMax === n ? ' selected' : '') + '>' + n + '</option>';
                            }).join('') +
                        '</select>' +
                    '</div>' +
                    '<div class="af-scale-labels">' +
                        '<input class="af-line-input" data-qact="scale-min-lbl" value="' + esc(q.scaleMinLabel || '') + '" placeholder="Label batas bawah (opsional)">' +
                        '<input class="af-line-input" data-qact="scale-max-lbl" value="' + esc(q.scaleMaxLabel || '') + '" placeholder="Label batas atas (opsional)">' +
                    '</div>' +
                '</div>';
            } else if (q.type === 'multiple_choice' || q.type === 'checkboxes' || q.type === 'dropdown') {
                var bulletIcon = q.type === 'multiple_choice'
                    ? '<i class="far fa-circle af-opt-ico"></i>'
                    : (q.type === 'checkboxes' ? '<i class="far fa-square af-opt-ico"></i>' : '');
                var opts = Array.isArray(q.options) && q.options.length ? q.options : ['Opsi 1'];
                bodyHtml = '<div class="af-options-list">' +
                    opts.map(function (opt, oIdx) {
                        return '<div class="af-option-row">' +
                            (q.type === 'dropdown' ? '<span class="af-opt-num">' + (oIdx + 1) + '.</span>' : bulletIcon) +
                            '<input class="af-opt-input" data-qact="opt-edit" data-oidx="' + oIdx + '" value="' + esc(opt) + '" placeholder="Opsi ' + (oIdx + 1) + '">' +
                            (opts.length > 1 ? '<button type="button" class="af-icon-btn" data-qact="opt-del" data-oidx="' + oIdx + '" title="Hapus opsi"><i class="fas fa-xmark"></i></button>' : '') +
                        '</div>';
                    }).join('') +
                    (q.otherOption ? '<div class="af-option-row af-opt-other">' + bulletIcon + '<span>Lainnya...</span><button type="button" class="af-icon-btn" data-qact="toggle-other" title="Hapus Lainnya"><i class="fas fa-xmark"></i></button></div>' : '') +
                    '<div class="af-option-add">' +
                        '<button type="button" class="af-link-btn" data-qact="opt-add"><i class="fas fa-plus"></i> Tambah opsi</button>' +
                        ((q.type === 'multiple_choice' || q.type === 'checkboxes') && !q.otherOption
                            ? ' <span class="af-muted">atau</span> <button type="button" class="af-link-btn" data-qact="toggle-other">Tambahkan "Lainnya"</button>'
                            : '') +
                    '</div>' +
                '</div>';
            }

            html += '<div class="af-q-card' + (isActive ? ' active' : '') + (isSection ? ' is-section' : '') + '" data-qid="' + esc(q.id) + '">' +
                '<div class="af-q-top">' +
                    '<input class="af-q-label" data-qact="label" value="' + esc(q.label || '') + '" placeholder="' + (isSection ? 'Judul Bagian' : 'Pertanyaan') + '">' +
                    '<select class="af-type-select" data-qact="type">' + typeOpts + '</select>' +
                '</div>' +
                '<input class="af-q-desc" data-qact="desc" value="' + esc(q.description || '') + '" placeholder="Deskripsi (opsional)">' +
                bodyHtml +
                '<div class="af-q-footer">' +
                    '<div class="af-q-footer-left">' +
                        (idx > 0 ? '<button type="button" class="af-icon-btn" data-qact="move-up" title="Geser naik"><i class="fas fa-arrow-up"></i></button>' : '') +
                        (idx < f.fields.length - 1 ? '<button type="button" class="af-icon-btn" data-qact="move-down" title="Geser turun"><i class="fas fa-arrow-down"></i></button>' : '') +
                    '</div>' +
                    '<div class="af-q-footer-right">' +
                        '<button type="button" class="af-icon-btn" data-qact="dup" title="Duplikat"><i class="fas fa-copy"></i></button>' +
                        '<button type="button" class="af-icon-btn af-icon-danger" data-qact="del" title="Hapus"><i class="fas fa-trash"></i></button>' +
                        (!isSection
                            ? '<label class="af-switch-wrap"><span>Wajib diisi</span><input type="checkbox" data-qact="required"' + (q.required ? ' checked' : '') + '></label>'
                            : '') +
                    '</div>' +
                '</div>' +
            '</div>';
        });

        host.innerHTML = html;
    }

    function addField(type) {
        var f = state.currentForm;
        if (!f) return;
        var field = {
            id: genId('q'),
            type: type || 'multiple_choice',
            label: type === 'section' ? 'Bagian Tanpa Judul' : 'Pertanyaan Tanpa Judul',
            description: '',
            required: false,
            options: ['Opsi 1'],
            otherOption: false,
            scaleMin: 1,
            scaleMax: 5,
            scaleMinLabel: '',
            scaleMaxLabel: ''
        };
        var activeIdx = f.fields.findIndex(function (x) { return x.id === state.activeFieldId; });
        var insertAt = activeIdx >= 0 ? activeIdx + 1 : f.fields.length;
        f.fields.splice(insertAt, 0, field);
        state.activeFieldId = field.id;
        renderQuestionsTab();
        scheduleAutoSave();
    }

    // Responses Tab
    async function loadResponses() {
        if (!state.currentForm) return;
        var host = $('afResponsesHost');
        if (host) host.innerHTML = '<div class="af-loading">Memuat tanggapan…</div>';
        try {
            var data = await apiFetch('/api/anka-forms/' + encodeURIComponent(state.currentForm.id) + '/responses');
            state.responses = data.responses || [];
            state.currentForm.response_count = state.responses.length;
            renderEditorHeader();
            renderResponsesTab();
        } catch (err) {
            if (host) host.innerHTML = '<div class="af-empty">' + esc(err.message) + '</div>';
        }
    }

    function renderResponsesTab() {
        var f = state.currentForm;
        var host = $('afResponsesHost');
        if (!f || !host) return;
        var resps = state.responses || [];

        var headerCard = '<div class="af-resp-header">' +
            '<div class="af-resp-header-top">' +
                '<div>' +
                    '<h2>' + resps.length + ' tanggapan <span class="af-live-pill"><span class="af-live-dot"></span>Live</span></h2>' +
                    '<div class="af-subtabs">' +
                        '<button type="button" class="af-subtab' + (state.respTab === 'summary' ? ' active' : '') + '" data-rtab="summary">Ringkasan</button>' +
                        '<button type="button" class="af-subtab' + (state.respTab === 'individual' ? ' active' : '') + '" data-rtab="individual">Individual</button>' +
                    '</div>' +
                '</div>' +
                '<div class="af-resp-controls">' +
                    '<label class="af-switch-wrap"><span>Menerima tanggapan</span><input id="afAcceptToggle" type="checkbox"' + (f.is_published ? ' checked' : '') + '></label>' +
                    '<button type="button" class="af-btn af-btn-sm af-btn-success" id="afExportXlsxBtn"' + (resps.length === 0 ? ' disabled' : '') + '><i class="fas fa-file-excel"></i> Export Excel</button>' +
                    '<button type="button" class="af-btn af-btn-sm" id="afExportCsvBtn"' + (resps.length === 0 ? ' disabled' : '') + '><i class="fas fa-file-csv"></i> CSV</button>' +
                '</div>' +
            '</div>' +
        '</div>';

        if (!resps.length) {
            host.innerHTML = headerCard + '<div class="af-empty"><i class="fas fa-inbox"></i><div>Belum ada tanggapan yang masuk.</div></div>';
            return;
        }

        if (state.respTab === 'individual') {
            if (state.respIndex >= resps.length) state.respIndex = resps.length - 1;
            if (state.respIndex < 0) state.respIndex = 0;
            var r = resps[state.respIndex];
            var questions = (f.fields || []).filter(function (x) { return x.type !== 'section'; });
            var submitted = r.submitted_at ? new Date(r.submitted_at).toLocaleString('id-ID') : '-';

            var nav = '<div class="af-ind-nav">' +
                '<div class="af-ind-pager">' +
                    '<button type="button" class="af-icon-btn" id="afIndPrev"' + (state.respIndex <= 0 ? ' disabled' : '') + '><i class="fas fa-chevron-left"></i></button>' +
                    '<span>' + (state.respIndex + 1) + ' dari ' + resps.length + '</span>' +
                    '<button type="button" class="af-icon-btn" id="afIndNext"' + (state.respIndex >= resps.length - 1 ? ' disabled' : '') + '><i class="fas fa-chevron-right"></i></button>' +
                '</div>' +
                '<div class="af-ind-meta">' +
                    '<span><strong>' + esc(r.respondent_name || 'Anonim') + '</strong> · ' + esc(submitted) + '</span>' +
                    '<button type="button" class="af-icon-btn af-icon-danger" id="afIndDelete" data-rid="' + esc(r.id) + '" title="Hapus tanggapan"><i class="fas fa-trash"></i></button>' +
                '</div>' +
            '</div>';

            var cards = questions.map(function (q) {
                var val = (r.answers || {})[q.id];
                var display = Array.isArray(val) ? (val.length ? val.join(', ') : '-') : (val || '-');
                return '<div class="af-resp-q-card">' +
                    '<div class="af-resp-q-title">' + esc(q.label) + '</div>' +
                    '<div class="af-resp-q-val">' + esc(display) + '</div>' +
                '</div>';
            }).join('');

            host.innerHTML = headerCard + nav + cards;
            return;
        }

        // Summary view
        var qCards = (f.fields || []).filter(function (x) { return x.type !== 'section'; }).map(function (q) {
            var vals = resps.map(function (r) { return (r.answers || {})[q.id]; }).filter(function (v) {
                return Array.isArray(v) ? v.length > 0 : (v !== undefined && v !== null && String(v).trim() !== '');
            });

            var body = '';
            if (q.type === 'multiple_choice' || q.type === 'checkboxes' || q.type === 'dropdown' || q.type === 'linear_scale') {
                var counts = {};
                vals.forEach(function (v) {
                    if (Array.isArray(v)) {
                        v.forEach(function (item) { counts[item] = (counts[item] || 0) + 1; });
                    } else {
                        counts[v] = (counts[v] || 0) + 1;
                    }
                });
                var keys = Object.keys(counts);
                var totalBase = vals.length || 1;
                body = keys.length
                    ? '<div class="af-bars">' + keys.map(function (k) {
                        var pct = Math.round((counts[k] / totalBase) * 100);
                        return '<div class="af-bar-item">' +
                            '<div class="af-bar-head"><span>' + esc(k) + '</span><span>' + counts[k] + ' (' + pct + '%)</span></div>' +
                            '<div class="af-bar-track"><div class="af-bar-fill" style="width:' + pct + '%;background:' + esc(f.theme_color || '#6366f1') + '"></div></div>' +
                        '</div>';
                    }).join('') + '</div>'
                    : '<div class="af-muted">Belum ada jawaban</div>';
            } else {
                body = vals.length
                    ? '<div class="af-text-ans-list">' + vals.slice(0, 15).map(function (v) {
                        return '<div class="af-text-ans-item">' + esc(v) + '</div>';
                    }).join('') + '</div>'
                    : '<div class="af-muted">Belum ada jawaban</div>';
            }

            return '<div class="af-resp-q-card">' +
                '<div class="af-resp-q-title">' + esc(q.label) + '</div>' +
                '<div class="af-resp-q-sub">' + vals.length + ' jawaban</div>' +
                body +
            '</div>';
        }).join('');

        host.innerHTML = headerCard + qCards;
    }

    function renderSettingsTab() {
        var f = state.currentForm;
        var host = $('afSettingsHost');
        if (!f || !host) return;
        var pubUrl = formPublicUrl(f.slug);

        var swatches = THEMES.map(function (t) {
            var active = (f.theme_color || '#6366f1').toLowerCase() === t.color.toLowerCase();
            return '<button type="button" class="af-swatch' + (active ? ' active' : '') + '" data-color="' + t.color + '" style="background:' + t.color + '" title="' + esc(t.name) + '"></button>';
        }).join('');

        var closeLocalVal = '';
        if (f.close_at) {
            var cd = new Date(f.close_at);
            if (!isNaN(cd.getTime())) {
                var pad = function (n) { return (n < 10 ? '0' : '') + n; };
                closeLocalVal = cd.getFullYear() + '-' + pad(cd.getMonth() + 1) + '-' + pad(cd.getDate()) + 'T' + pad(cd.getHours()) + ':' + pad(cd.getMinutes());
            }
        }

        host.innerHTML = '<div class="af-settings-card">' +
            '<h3>Tampilan &amp; Tema</h3>' +
            '<div class="af-setting-row">' +
                '<div><div class="af-setting-lbl">Warna Tema</div><div class="af-setting-sub">Warna aksen pada header formulir dan grafik ringkasan</div></div>' +
                '<div class="af-swatches">' + swatches + '</div>' +
            '</div>' +
        '</div>' +
        '<div class="af-settings-card">' +
            '<h3>Akses &amp; Responden</h3>' +
            '<div class="af-setting-row">' +
                '<div><div class="af-setting-lbl">Akses Publik Tanpa Login</div><div class="af-setting-sub">Siapa saja yang memiliki link dapat langsung mengisi tanpa perlu login akun ANKA maupun Google</div></div>' +
                '<span class="af-badge af-badge-open">Aktif</span>' +
            '</div>' +
            '<div class="af-setting-row">' +
                '<div><div class="af-setting-lbl">Tanyakan Nama Responden</div><div class="af-setting-sub">Menampilkan kolom Nama Lengkap di bagian atas formulir</div></div>' +
                '<label class="af-switch-wrap"><input id="afSetCollectName" type="checkbox"' + (f.collect_name !== false ? ' checked' : '') + '></label>' +
            '</div>' +
            '<div class="af-setting-row">' +
                '<div><div class="af-setting-lbl">Pesan Konfirmasi</div><div class="af-setting-sub">Ditampilkan setelah responden mengirim tanggapan</div></div>' +
                '<input id="afSetConfirmMsg" class="af-setting-input" value="' + esc(f.confirmation_message || '') + '">' +
            '</div>' +
        '</div>' +
        '<div class="af-settings-card">' +
            '<h3>Batas Waktu &amp; Kuota Responden</h3>' +
            '<div class="af-setting-row">' +
                '<div><div class="af-setting-lbl">Batas Waktu Tutup Otomatis</div><div class="af-setting-sub">Formulir otomatis berhenti menerima tanggapan setelah tanggal &amp; jam ini</div></div>' +
                '<div class="af-link-box">' +
                    '<input id="afSetCloseAt" type="datetime-local" class="af-setting-input" style="min-width:210px" value="' + esc(closeLocalVal) + '">' +
                    (closeLocalVal ? '<button type="button" class="af-btn af-btn-sm" id="afClearCloseAtBtn">Reset</button>' : '') +
                '</div>' +
            '</div>' +
            '<div class="af-setting-row">' +
                '<div><div class="af-setting-lbl">Kuota Maksimal Tanggapan</div><div class="af-setting-sub">Kosongkan untuk tanpa batas responden</div></div>' +
                '<input id="afSetMaxResp" type="number" min="1" class="af-setting-input" style="max-width:160px;min-width:120px" placeholder="Tanpa batas" value="' + esc(f.max_responses || '') + '">' +
            '</div>' +
        '</div>' +
        '<div class="af-settings-card">' +
            '<h3>Link Formulir <span class="af-badge af-badge-locked"><i class="fas fa-lock"></i> Permanen</span></h3>' +
            '<div class="af-setting-sub" style="margin-bottom:10px">URL formulir bersifat permanen dan tidak dapat diubah setelah formulir dibuat.</div>' +
            '<div class="af-link-box">' +
                '<input id="afSetFullUrl" class="af-setting-input" readonly value="' + esc(pubUrl) + '">' +
                '<button type="button" class="af-btn af-btn-primary" id="afSetCopyLink"><i class="fas fa-copy"></i> Salin Link</button>' +
                '<a id="afSetOpenLink" class="af-btn" href="' + esc(pubUrl) + '" target="_blank" rel="noopener"><i class="fas fa-arrow-up-right-from-square"></i> Buka</a>' +
            '</div>' +
        '</div>';
    }

    function downloadExport(kind) {
        if (!state.currentForm) return;
        var token = (window.API && typeof window.API.getToken === 'function')
            ? window.API.getToken()
            : localStorage.getItem('jwt_token');
        var isXlsx = kind === 'xlsx';
        var endpoint = isXlsx ? '/export-xlsx' : '/export';
        var ext = isXlsx ? '.xlsx' : '.csv';
        fetch(apiBase() + '/api/anka-forms/' + encodeURIComponent(state.currentForm.id) + endpoint, {
            headers: token ? { Authorization: 'Bearer ' + token } : {}
        }).then(function (r) {
            if (!r.ok) throw new Error('Gagal export ' + ext.toUpperCase());
            return r.blob();
        }).then(function (blob) {
            var url = URL.createObjectURL(blob);
            var a = document.createElement('a');
            a.href = url;
            a.download = (state.currentForm.slug || 'anka-form') + '-tanggapan' + ext;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
        }).catch(function (err) {
            toast(err.message || 'Gagal export', 'error');
        });
    }

    function connectRealtimeStream() {
        if (state.sse) {
            try { state.sse.close(); } catch (e) { /* ignore */ }
            state.sse = null;
        }
        var token = (window.API && typeof window.API.getToken === 'function')
            ? window.API.getToken()
            : localStorage.getItem('jwt_token');
        if (!token || typeof window.EventSource !== 'function') return;

        var es = new window.EventSource(apiBase() + '/api/anka-forms/stream?token=' + encodeURIComponent(token));
        state.sse = es;

        es.addEventListener('response_added', function (ev) {
            var payload;
            try { payload = JSON.parse(ev.data); } catch (e) { return; }
            if (!payload || !payload.formId || !payload.response) return;

            var listForm = state.forms.find(function (x) { return x.id === payload.formId; });
            if (listForm) {
                listForm.response_count = Number(listForm.response_count || 0) + 1;
                if (state.view === 'list') renderFormsList();
            }

            if (state.currentForm && state.currentForm.id === payload.formId) {
                var exists = state.responses.some(function (r) { return r.id === payload.response.id; });
                if (!exists) {
                    state.responses.unshift(payload.response);
                    state.currentForm.response_count = state.responses.length;
                    renderEditorHeader();
                    if (state.view === 'editor' && state.tab === 'responses') {
                        renderResponsesTab();
                    }
                    toast('Tanggapan baru dari ' + (payload.response.respondent_name || 'Anonim'), 'info');
                }
            }
        });

        es.addEventListener('response_deleted', function (ev) {
            var payload;
            try { payload = JSON.parse(ev.data); } catch (e) { return; }
            if (!payload || !payload.formId) return;

            var listForm = state.forms.find(function (x) { return x.id === payload.formId; });
            if (listForm && Number(listForm.response_count || 0) > 0) {
                listForm.response_count = Number(listForm.response_count) - 1;
                if (state.view === 'list') renderFormsList();
            }

            if (state.currentForm && state.currentForm.id === payload.formId) {
                state.responses = state.responses.filter(function (r) { return r.id !== payload.responseId; });
                state.currentForm.response_count = state.responses.length;
                renderEditorHeader();
                if (state.view === 'editor' && state.tab === 'responses') {
                    renderResponsesTab();
                }
            }
        });
    }

    function bindEvents() {
        document.querySelectorAll('[data-template]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                openCreateModal(btn.getAttribute('data-template'));
            });
        });

        $('afCreateCancelBtn').addEventListener('click', closeCreateModal);
        $('afCreateModal').addEventListener('click', function (e) {
            if (e.target.id === 'afCreateModal') closeCreateModal();
        });
        $('afNewTitle').addEventListener('input', function (e) {
            var slugIn = $('afNewSlug');
            if (slugIn.getAttribute('data-manual') !== '1') {
                var s = toSlug(e.target.value);
                slugIn.value = s;
                $('afNewUrlPreview').textContent = formPublicUrl(s || 'judul-form');
            }
        });
        $('afNewSlug').addEventListener('input', function (e) {
            e.target.setAttribute('data-manual', '1');
            var s = e.target.value.toLowerCase().replace(/\s+/g, '').replace(/[^a-z0-9-]/g, '');
            e.target.value = s;
            $('afNewUrlPreview').textContent = formPublicUrl(s.replace(/^-|-$/g, '') || 'judulform');
        });
        $('afCreateForm').addEventListener('submit', function (e) {
            e.preventDefault();
            submitCreateModal();
        });

        var search = $('afSearchInput');
        if (search) {
            search.addEventListener('input', function () {
                state.search = search.value || '';
                renderFormsList();
            });
        }

        var grid = $('afFormsGrid');
        if (grid) {
            grid.addEventListener('click', async function (e) {
                var actEl = e.target.closest('[data-act]');
                if (!actEl) return;
                var card = actEl.closest('.af-form-card');
                if (!card) return;
                var id = card.getAttribute('data-form-id');
                var form = state.forms.find(function (x) { return x.id === id; });
                var act = actEl.getAttribute('data-act');

                if (act === 'open-form') openEditor(id, 'questions');
                else if (act === 'open-responses') openEditor(id, 'responses');
                else if (act === 'toggle-publish' && form) {
                    try {
                        var nextPub = !form.is_published;
                        await apiFetch('/api/anka-forms/' + encodeURIComponent(id), {
                            method: 'PUT',
                            body: JSON.stringify({ is_published: nextPub })
                        });
                        form.is_published = nextPub;
                        renderFormsList();
                        toast(nextPub ? 'Formulir diaktifkan' : 'Formulir dinonaktifkan', 'success');
                    } catch (err) { toast(err.message, 'error'); }
                }
                else if (act === 'copy-link' && form) copyText(formPublicUrl(form.slug));
                else if (act === 'preview-form' && form) window.open(formPublicUrl(form.slug), '_blank', 'noopener');
                else if (act === 'dup-form') {
                    try {
                        await apiFetch('/api/anka-forms/' + encodeURIComponent(id) + '/duplicate', { method: 'POST' });
                        toast('Formulir diduplikasi', 'success');
                        loadFormsList();
                    } catch (err) { toast(err.message, 'error'); }
                } else if (act === 'del-form') {
                    if (!window.confirm('Hapus formulir "' + (form ? form.title : '') + '" beserta semua tanggapannya?')) return;
                    try {
                        await apiFetch('/api/anka-forms/' + encodeURIComponent(id), { method: 'DELETE' });
                        toast('Formulir dihapus', 'success');
                        loadFormsList();
                    } catch (err) { toast(err.message, 'error'); }
                }
            });
        }

        $('afBackBtn').addEventListener('click', backToList);
        $('afTogglePublishBtn').addEventListener('click', function () {
            if (!state.currentForm) return;
            state.currentForm.is_published = !state.currentForm.is_published;
            renderEditorHeader();
            if (state.tab === 'responses') renderResponsesTab();
            scheduleAutoSave();
            toast(state.currentForm.is_published ? 'Formulir diaktifkan' : 'Formulir dinonaktifkan', 'info');
        });
        $('afSaveBtn').addEventListener('click', function () { saveCurrentForm(false); });
        $('afCopyLinkBtn').addEventListener('click', function () {
            if (state.currentForm) copyText(formPublicUrl(state.currentForm.slug));
        });
        $('afPreviewBtn').addEventListener('click', function () {
            if (state.currentForm) window.open(formPublicUrl(state.currentForm.slug), '_blank', 'noopener');
        });
        $('afTopTitle').addEventListener('input', function (e) {
            if (!state.currentForm) return;
            state.currentForm.title = e.target.value;
            var hInput = $('afFormTitleInput');
            if (hInput) hInput.value = e.target.value;
            scheduleAutoSave();
        });

        document.querySelectorAll('.af-ed-tab').forEach(function (tab) {
            tab.addEventListener('click', function () {
                state.tab = tab.getAttribute('data-tab');
                renderEditorTabs();
                if (state.tab === 'responses') loadResponses();
            });
        });

        $('afAddQuestionBtn').addEventListener('click', function () { addField('multiple_choice'); });
        $('afAddSectionBtn').addEventListener('click', function () { addField('section'); });

        var qHost = $('afQuestionsHost');
        qHost.addEventListener('input', function (e) {
            var f = state.currentForm;
            if (!f) return;
            if (e.target.id === 'afFormTitleInput') {
                f.title = e.target.value;
                $('afTopTitle').value = e.target.value;
                scheduleAutoSave();
                return;
            }
            if (e.target.id === 'afFormDescInput') {
                f.description = e.target.value;
                scheduleAutoSave();
                return;
            }
            var card = e.target.closest('.af-q-card');
            if (!card) return;
            var q = f.fields.find(function (x) { return x.id === card.getAttribute('data-qid'); });
            if (!q) return;
            var qact = e.target.getAttribute('data-qact');
            if (qact === 'label') q.label = e.target.value;
            else if (qact === 'desc') q.description = e.target.value;
            else if (qact === 'opt-edit') {
                var oIdx = parseInt(e.target.getAttribute('data-oidx'), 10);
                if (!Array.isArray(q.options)) q.options = ['Opsi 1'];
                q.options[oIdx] = e.target.value;
            } else if (qact === 'scale-min-lbl') q.scaleMinLabel = e.target.value;
            else if (qact === 'scale-max-lbl') q.scaleMaxLabel = e.target.value;
            scheduleAutoSave();
        });

        qHost.addEventListener('change', function (e) {
            var f = state.currentForm;
            if (!f) return;
            var card = e.target.closest('.af-q-card');
            if (!card) return;
            var q = f.fields.find(function (x) { return x.id === card.getAttribute('data-qid'); });
            if (!q) return;
            var qact = e.target.getAttribute('data-qact');
            if (qact === 'type') {
                state.activeFieldId = q.id;
                q.type = e.target.value;
                if ((q.type === 'multiple_choice' || q.type === 'checkboxes' || q.type === 'dropdown') && (!q.options || !q.options.length)) {
                    q.options = ['Opsi 1'];
                }
                renderQuestionsTab();
                scheduleAutoSave();
            } else if (qact === 'required') {
                q.required = e.target.checked;
                scheduleAutoSave();
            } else if (qact === 'scale-min') {
                q.scaleMin = parseInt(e.target.value, 10);
                scheduleAutoSave();
            } else if (qact === 'scale-max') {
                q.scaleMax = parseInt(e.target.value, 10);
                scheduleAutoSave();
            }
        });

        qHost.addEventListener('click', function (e) {
            var f = state.currentForm;
            if (!f) return;
            var card = e.target.closest('.af-q-card');
            if (!card) return;
            var qid = card.getAttribute('data-qid');
            if (state.activeFieldId !== qid && !e.target.closest('[data-qact]')) {
                state.activeFieldId = qid;
                document.querySelectorAll('.af-q-card').forEach(function (c) {
                    c.classList.toggle('active', c.getAttribute('data-qid') === qid);
                });
            }
            var btn = e.target.closest('[data-qact]');
            if (!btn) return;
            var idx = f.fields.findIndex(function (x) { return x.id === qid; });
            if (idx === -1) return;
            var q = f.fields[idx];
            var qact = btn.getAttribute('data-qact');

            if (qact === 'opt-add') {
                if (!Array.isArray(q.options)) q.options = [];
                q.options.push('Opsi ' + (q.options.length + 1));
                renderQuestionsTab();
                scheduleAutoSave();
            } else if (qact === 'opt-del') {
                var oIdx = parseInt(btn.getAttribute('data-oidx'), 10);
                q.options.splice(oIdx, 1);
                renderQuestionsTab();
                scheduleAutoSave();
            } else if (qact === 'toggle-other') {
                q.otherOption = !q.otherOption;
                renderQuestionsTab();
                scheduleAutoSave();
            } else if (qact === 'dup') {
                var clone = JSON.parse(JSON.stringify(q));
                clone.id = genId('q');
                f.fields.splice(idx + 1, 0, clone);
                state.activeFieldId = clone.id;
                renderQuestionsTab();
                scheduleAutoSave();
            } else if (qact === 'del') {
                f.fields.splice(idx, 1);
                state.activeFieldId = f.fields[Math.max(0, idx - 1)] ? f.fields[Math.max(0, idx - 1)].id : null;
                renderQuestionsTab();
                scheduleAutoSave();
            } else if (qact === 'move-up' && idx > 0) {
                var tmpU = f.fields[idx - 1];
                f.fields[idx - 1] = q;
                f.fields[idx] = tmpU;
                renderQuestionsTab();
                scheduleAutoSave();
            } else if (qact === 'move-down' && idx < f.fields.length - 1) {
                var tmpD = f.fields[idx + 1];
                f.fields[idx + 1] = q;
                f.fields[idx] = tmpD;
                renderQuestionsTab();
                scheduleAutoSave();
            }
        });

        var rHost = $('afResponsesHost');
        rHost.addEventListener('click', async function (e) {
            var rtab = e.target.closest('[data-rtab]');
            if (rtab) {
                state.respTab = rtab.getAttribute('data-rtab');
                renderResponsesTab();
                return;
            }
            if (e.target.closest('#afExportXlsxBtn')) { downloadExport('xlsx'); return; }
            if (e.target.closest('#afExportCsvBtn')) { downloadExport('csv'); return; }
            if (e.target.closest('#afIndPrev')) { state.respIndex--; renderResponsesTab(); return; }
            if (e.target.closest('#afIndNext')) { state.respIndex++; renderResponsesTab(); return; }
            var delBtn = e.target.closest('#afIndDelete');
            if (delBtn && state.currentForm) {
                if (!window.confirm('Hapus tanggapan ini?')) return;
                try {
                    await apiFetch('/api/anka-forms/' + encodeURIComponent(state.currentForm.id) + '/responses/' + encodeURIComponent(delBtn.getAttribute('data-rid')), { method: 'DELETE' });
                    toast('Tanggapan dihapus', 'success');
                    await loadResponses();
                } catch (err) { toast(err.message, 'error'); }
            }
        });

        rHost.addEventListener('change', function (e) {
            if (e.target.id === 'afAcceptToggle' && state.currentForm) {
                state.currentForm.is_published = e.target.checked;
                scheduleAutoSave();
            }
        });

        var sHost = $('afSettingsHost');
        sHost.addEventListener('click', function (e) {
            var sw = e.target.closest('.af-swatch');
            if (sw && state.currentForm) {
                state.currentForm.theme_color = sw.getAttribute('data-color');
                renderEditorHeader();
                renderSettingsTab();
                scheduleAutoSave();
                return;
            }
            if (e.target.closest('#afSetCopyLink') && state.currentForm) {
                copyText(formPublicUrl(state.currentForm.slug));
            } else if (e.target.closest('#afClearCloseAtBtn') && state.currentForm) {
                state.currentForm.close_at = null;
                renderSettingsTab();
                scheduleAutoSave();
            }
        });

        sHost.addEventListener('change', function (e) {
            if (!state.currentForm) return;
            if (e.target.id === 'afSetRequireLogin') {
                state.currentForm.require_login = e.target.checked;
                scheduleAutoSave();
            } else if (e.target.id === 'afSetCollectName') {
                state.currentForm.collect_name = e.target.checked;
                scheduleAutoSave();
            }
        });

        sHost.addEventListener('input', function (e) {
            if (!state.currentForm) return;
            if (e.target.id === 'afSetConfirmMsg') {
                state.currentForm.confirmation_message = e.target.value;
                scheduleAutoSave();
            } else if (e.target.id === 'afSetCloseAt') {
                state.currentForm.close_at = e.target.value ? new Date(e.target.value).toISOString() : null;
                scheduleAutoSave();
            } else if (e.target.id === 'afSetMaxResp') {
                var n = parseInt(e.target.value, 10);
                state.currentForm.max_responses = n > 0 ? n : null;
                scheduleAutoSave();
            }
        });
    }

    window.initAnkaFormPage = function () {
        var role = '';
        try {
            if (window.currentUser && window.currentUser.role) {
                role = String(window.currentUser.role).trim().toLowerCase();
            } else {
                var rawU = localStorage.getItem('user') || localStorage.getItem('user_info');
                if (rawU) role = String(JSON.parse(rawU).role || '').trim().toLowerCase();
            }
            if (!role) {
                var tok = localStorage.getItem('jwt_token') || localStorage.getItem('token');
                if (tok && tok.split('.').length === 3) {
                    var pl = JSON.parse(atob(tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
                    if (pl && pl.role) role = String(pl.role).trim().toLowerCase();
                }
            }
        } catch (_) {}
        if (role !== 'developer' && role !== 'moderator') {
            window.location.href = '/dashboard';
            return;
        }
        var root = $('afListView');
        if (!root || root.getAttribute('data-bound') === '1') return;
        root.setAttribute('data-bound', '1');
        bindEvents();
        loadFormsList();
        connectRealtimeStream();
    };
})();
