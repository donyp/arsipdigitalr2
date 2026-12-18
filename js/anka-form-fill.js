// Public Fillable ANKA Form (/form/:slug)
(function () {
    'use strict';

    function $(id) { return document.getElementById(id); }

    function esc(s) {
        return String(s === null || s === undefined ? '' : s)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function apiBase() {
        return window.location.hostname === 'localhost' ? 'http://localhost:5000' : window.location.origin;
    }

    function getSlug() {
        var p = window.location.pathname.replace(/^\/+|\/+$/g, '');
        if (p.indexOf('form/') === 0) p = p.slice(5);
        return decodeURIComponent(p || '');
    }

    var state = { form: null, user: null };

    async function loadForm() {
        var slug = getSlug();
        var host = $('affHost');
        if (!slug) {
            host.innerHTML = '<div class="aff-card"><div class="aff-state-title">Link formulir tidak valid.</div></div>';
            return;
        }

        try {
            var res = await fetch(apiBase() + '/api/anka-forms/public/' + encodeURIComponent(slug));
            var data = await res.json().catch(function () { return {}; });

            if (!res.ok || !data.form) {
                host.innerHTML = '<div class="aff-card"><div class="aff-state-title">' + esc(data.error || 'Formulir tidak ditemukan') + '</div></div>';
                return;
            }

            state.form = data.form;
            state.user = data.user || null;
            document.title = (state.form.title || 'ANKA Form') + ' | ANKA';
            document.documentElement.style.setProperty('--aff-accent', state.form.theme_color || '#6366f1');
            renderForm();
        } catch (err) {
            host.innerHTML = '<div class="aff-card"><div class="aff-state-title">Gagal memuat formulir. Periksa koneksi internet Anda.</div></div>';
        }
    }

    function renderForm() {
        var f = state.form;
        var host = $('affHost');
        var accent = f.theme_color || '#6366f1';

        if (!f.is_published || f.is_open === false) {
            host.innerHTML = '<div class="aff-card aff-accent-card">' +
                '<div class="aff-accent" style="background:' + esc(accent) + '"></div>' +
                '<div class="aff-brand-row">' +
                    '<img src="/logo/ANKABIRU.svg" alt="ANKA" class="aff-logo-img aff-logo-light">' +
                    '<img src="/logo/ANKAPUTIH.svg" alt="ANKA" class="aff-logo-img aff-logo-dark">' +
                    '<span class="aff-brand">ANKA FORM</span>' +
                '</div>' +
                '<h1>' + esc(f.title) + '</h1>' +
                '<p class="aff-desc">' + esc(f.closed_reason || 'Formulir ini sudah ditutup dan tidak lagi menerima tanggapan.') + '</p>' +
            '</div>';
            return;
        }

        var logoHtml = '<div class="aff-brand-row">' +
            '<img src="/logo/ANKABIRU.svg" alt="ANKA" class="aff-logo-img af-logo-light aff-logo-light">' +
            '<img src="/logo/ANKAPUTIH.svg" alt="ANKA" class="aff-logo-img af-logo-dark aff-logo-dark">' +
            '<span class="aff-brand">ANKA FORM</span>' +
        '</div>';

        var html = '<form id="affForm" novalidate>' +
            '<div class="aff-card aff-accent-card">' +
                '<div class="aff-accent" style="background:' + esc(accent) + '"></div>' +
                logoHtml +
                '<h1>' + esc(f.title) + '</h1>' +
                (f.description ? '<p class="aff-desc">' + esc(f.description) + '</p>' : '') +
                '<div class="aff-req-note">* Menunjukkan pertanyaan yang wajib diisi</div>' +
            '</div>';

        if (f.collect_name !== false) {
            html += '<div class="aff-card">' +
                '<label class="aff-label" for="affRespondentName">Nama Responden</label>' +
                '<input id="affRespondentName" class="aff-input" type="text" placeholder="Masukkan nama Anda (opsional)">' +
            '</div>';
        }

        (f.fields || []).forEach(function (q) {
            if (q.type === 'section') {
                html += '<div class="aff-card aff-section-card">' +
                    '<div class="aff-accent" style="background:' + esc(accent) + '"></div>' +
                    '<h2>' + esc(q.label) + '</h2>' +
                    (q.description ? '<p class="aff-desc">' + esc(q.description) + '</p>' : '') +
                '</div>';
                return;
            }

            var reqMark = q.required ? '<span class="aff-star">*</span>' : '';
            var body = '';

            if (q.type === 'short_text') {
                body = '<input class="aff-input" type="text" name="' + esc(q.id) + '" placeholder="Jawaban Anda">';
            } else if (q.type === 'paragraph') {
                body = '<textarea class="aff-textarea" rows="3" name="' + esc(q.id) + '" placeholder="Jawaban Anda"></textarea>';
            } else if (q.type === 'date') {
                body = '<input class="aff-input aff-input-short" type="date" name="' + esc(q.id) + '">';
            } else if (q.type === 'time') {
                body = '<input class="aff-input aff-input-short" type="time" name="' + esc(q.id) + '">';
            } else if (q.type === 'dropdown') {
                body = '<select class="aff-select" name="' + esc(q.id) + '">' +
                    '<option value="">Pilih</option>' +
                    (q.options || []).map(function (o) {
                        return '<option value="' + esc(o) + '">' + esc(o) + '</option>';
                    }).join('') +
                '</select>';
            } else if (q.type === 'multiple_choice') {
                body = '<div class="aff-choices">' +
                    (q.options || []).map(function (o) {
                        return '<label class="aff-choice"><input type="radio" name="' + esc(q.id) + '" value="' + esc(o) + '"><span>' + esc(o) + '</span></label>';
                    }).join('') +
                    (q.otherOption ? '<label class="aff-choice aff-choice-other"><input type="radio" name="' + esc(q.id) + '" value="__other__"><span>Lainnya:</span><input type="text" class="aff-other-input" data-other-for="' + esc(q.id) + '" placeholder="Tulis jawaban"></label>' : '') +
                '</div>';
            } else if (q.type === 'checkboxes') {
                body = '<div class="aff-choices">' +
                    (q.options || []).map(function (o) {
                        return '<label class="aff-choice"><input type="checkbox" name="' + esc(q.id) + '" value="' + esc(o) + '"><span>' + esc(o) + '</span></label>';
                    }).join('') +
                    (q.otherOption ? '<label class="aff-choice aff-choice-other"><input type="checkbox" name="' + esc(q.id) + '" value="__other__"><span>Lainnya:</span><input type="text" class="aff-other-input" data-other-for="' + esc(q.id) + '" placeholder="Tulis jawaban"></label>' : '') +
                '</div>';
            } else if (q.type === 'linear_scale') {
                var min = Number.isFinite(Number(q.scaleMin)) ? Number(q.scaleMin) : 1;
                var max = Number.isFinite(Number(q.scaleMax)) ? Number(q.scaleMax) : 5;
                var items = [];
                for (var n = min; n <= max; n++) {
                    items.push('<label class="aff-scale-item"><span>' + n + '</span><input type="radio" name="' + esc(q.id) + '" value="' + n + '"></label>');
                }
                body = '<div class="aff-scale-wrap">' +
                    (q.scaleMinLabel ? '<span class="aff-scale-edge">' + esc(q.scaleMinLabel) + '</span>' : '') +
                    '<div class="aff-scale-nums">' + items.join('') + '</div>' +
                    (q.scaleMaxLabel ? '<span class="aff-scale-edge">' + esc(q.scaleMaxLabel) + '</span>' : '') +
                '</div>';
            }

            html += '<div class="aff-card" data-qid="' + esc(q.id) + '">' +
                '<div class="aff-label">' + esc(q.label) + reqMark + '</div>' +
                (q.description ? '<div class="aff-q-desc">' + esc(q.description) + '</div>' : '') +
                body +
                '<div class="aff-err-msg"></div>' +
            '</div>';
        });

        html += '<div class="aff-submit-row">' +
            '<button type="submit" id="affSubmitBtn" class="aff-btn aff-btn-primary">Kirim</button>' +
            '<button type="button" id="affResetBtn" class="aff-btn aff-btn-ghost">Kosongkan formulir</button>' +
        '</div>' +
        '</form>';

        host.innerHTML = html;
        bindFormEvents();
    }

    function bindFormEvents() {
        var formEl = $('affForm');
        if (!formEl) return;

        $('affResetBtn').addEventListener('click', function () {
            formEl.reset();
            document.querySelectorAll('.aff-card.has-error').forEach(function (c) {
                c.classList.remove('has-error');
                c.querySelector('.aff-err-msg').textContent = '';
            });
        });

        formEl.addEventListener('submit', async function (e) {
            e.preventDefault();
            var f = state.form;
            var answers = {};
            var firstInvalid = null;

            document.querySelectorAll('.aff-card.has-error').forEach(function (c) {
                c.classList.remove('has-error');
                c.querySelector('.aff-err-msg').textContent = '';
            });

            (f.fields || []).forEach(function (q) {
                if (q.type === 'section') return;
                var card = formEl.querySelector('[data-qid="' + q.id + '"]');
                var val;

                if (q.type === 'checkboxes') {
                    var checked = Array.prototype.slice.call(formEl.querySelectorAll('input[name="' + q.id + '"]:checked'));
                    val = checked.map(function (inp) {
                        if (inp.value === '__other__') {
                            var txt = formEl.querySelector('[data-other-for="' + q.id + '"]');
                            return txt && txt.value.trim() ? txt.value.trim() : 'Lainnya';
                        }
                        return inp.value;
                    });
                    if (q.required && val.length === 0) {
                        if (card) { card.classList.add('has-error'); card.querySelector('.aff-err-msg').textContent = 'Pertanyaan ini wajib diisi.'; }
                        if (!firstInvalid) firstInvalid = card;
                    }
                } else if (q.type === 'multiple_choice' || q.type === 'linear_scale') {
                    var sel = formEl.querySelector('input[name="' + q.id + '"]:checked');
                    if (sel) {
                        if (sel.value === '__other__') {
                            var txtO = formEl.querySelector('[data-other-for="' + q.id + '"]');
                            val = txtO && txtO.value.trim() ? txtO.value.trim() : 'Lainnya';
                        } else {
                            val = sel.value;
                        }
                    } else {
                        val = '';
                    }
                    if (q.required && !val) {
                        if (card) { card.classList.add('has-error'); card.querySelector('.aff-err-msg').textContent = 'Pertanyaan ini wajib diisi.'; }
                        if (!firstInvalid) firstInvalid = card;
                    }
                } else {
                    var inpEl = formEl.querySelector('[name="' + q.id + '"]');
                    val = inpEl ? inpEl.value.trim() : '';
                    if (q.required && !val) {
                        if (card) { card.classList.add('has-error'); card.querySelector('.aff-err-msg').textContent = 'Pertanyaan ini wajib diisi.'; }
                        if (!firstInvalid) firstInvalid = card;
                    }
                }
                answers[q.id] = val;
            });

            if (firstInvalid) {
                firstInvalid.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }

            var btn = $('affSubmitBtn');
            btn.disabled = true;
            btn.textContent = 'Mengirim…';

            var nameEl = $('affRespondentName');
            var token = localStorage.getItem('jwt_token');
            var headers = { 'Content-Type': 'application/json' };
            if (token) headers.Authorization = 'Bearer ' + token;

            try {
                var res = await fetch(apiBase() + '/api/anka-forms/public/' + encodeURIComponent(f.slug) + '/submit', {
                    method: 'POST',
                    headers: headers,
                    body: JSON.stringify({
                        respondent_name: nameEl ? nameEl.value.trim() : '',
                        answers: answers
                    })
                });
                var data = await res.json().catch(function () { return {}; });
                if (!res.ok) throw new Error(data.error || 'Gagal mengirim tanggapan');

                $('affHost').innerHTML = '<div class="aff-card aff-accent-card">' +
                    '<div class="aff-accent" style="background:' + esc(f.theme_color || '#6366f1') + '"></div>' +
                    '<div class="aff-brand-row">' +
                        '<img src="/logo/ANKABIRU.svg" alt="ANKA" class="aff-logo-img aff-logo-light">' +
                        '<img src="/logo/ANKAPUTIH.svg" alt="ANKA" class="aff-logo-img aff-logo-dark">' +
                        '<span class="aff-brand">ANKA FORM</span>' +
                    '</div>' +
                    '<h1>' + esc(f.title) + '</h1>' +
                    '<p class="aff-desc">' + esc(data.message || f.confirmation_message || 'Terima kasih, tanggapan Anda telah tercatat.') + '</p>' +
                    '<button type="button" class="aff-link-again" id="affAgainBtn">Kirim tanggapan lain</button>' +
                '</div>';
                $('affAgainBtn').addEventListener('click', renderForm);
            } catch (err) {
                btn.disabled = false;
                btn.textContent = 'Kirim';
                alert(err.message || 'Gagal mengirim tanggapan');
            }
        });
    }

    loadForm();
})();
