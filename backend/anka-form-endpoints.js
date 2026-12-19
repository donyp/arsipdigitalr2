const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { formatWibDateTime, buildStyledFormWorkbook } = require('./anka-form-xlsx');
const { isDeveloperOnly } = require('./role-utils');

const FALLBACK_DIR = path.join(__dirname, 'data');
const FALLBACK_FILE = path.join(FALLBACK_DIR, 'anka-forms.json');

function ensureFallbackStore() {
    if (!fs.existsSync(FALLBACK_DIR)) {
        fs.mkdirSync(FALLBACK_DIR, { recursive: true });
    }
    if (!fs.existsSync(FALLBACK_FILE)) {
        fs.writeFileSync(FALLBACK_FILE, JSON.stringify({ forms: [], responses: [] }, null, 2), 'utf8');
    }
}

function readFallback() {
    ensureFallbackStore();
    try {
        const parsed = JSON.parse(fs.readFileSync(FALLBACK_FILE, 'utf8'));
        return {
            forms: Array.isArray(parsed.forms) ? parsed.forms : [],
            responses: Array.isArray(parsed.responses) ? parsed.responses : []
        };
    } catch (e) {
        return { forms: [], responses: [] };
    }
}

function writeFallback(data) {
    ensureFallbackStore();
    fs.writeFileSync(FALLBACK_FILE, JSON.stringify(data, null, 2), 'utf8');
}

function isMissingTableError(error) {
    if (!error) return false;
    const msg = String(error.message || error.details || '').toLowerCase();
    const code = String(error.code || '');
    return code === '42P01' || code === 'PGRST205' || msg.includes('does not exist') || msg.includes('could not find the table');
}

function slugify(text) {
    return String(text || 'formuliranka')
        .toLowerCase()
        .replace(/\s+/g, '')
        .replace(/[^a-z0-9-]/g, '')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 60) || 'formulir';
}

function newId(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function csvCell(val) {
    let s = Array.isArray(val) ? val.join(', ') : (val === null || val === undefined ? '' : String(val));
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
}

function getOptionalUser(req) {
    try {
        const authHeader = req.headers && req.headers.authorization;
        const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
        if (!token) return null;
        const secret = process.env.JWT_SECRET || 'arsip-digital-anka-secret-key-2026';
        return jwt.verify(token, secret);
    } catch (e) {
        return null;
    }
}

function getFormAvailability(form, responseCount) {
    if (!form || !form.is_published) {
        return { open: false, reason: 'Formulir ini sedang dinonaktifkan dan tidak menerima tanggapan.' };
    }
    if (form.close_at) {
        const ts = new Date(form.close_at).getTime();
        if (!Number.isNaN(ts) && Date.now() >= ts) {
            return { open: false, reason: 'Batas waktu pengisian formulir ini telah berakhir.' };
        }
    }
    const maxR = Number(form.max_responses || 0);
    if (maxR > 0 && Number(responseCount || 0) >= maxR) {
        return { open: false, reason: 'Kuota tanggapan untuk formulir ini sudah penuh.' };
    }
    return { open: true, reason: '' };
}

function sanitizeFields(fields) {
    if (!Array.isArray(fields)) return [];
    const allowedTypes = new Set([
        'short_text', 'paragraph', 'multiple_choice', 'checkboxes',
        'dropdown', 'linear_scale', 'date', 'time', 'section'
    ]);
    return fields.slice(0, 100).map((f, idx) => ({
        id: String((f && f.id) || `q_${idx + 1}_${crypto.randomBytes(2).toString('hex')}`),
        type: allowedTypes.has(f && f.type) ? f.type : 'short_text',
        label: String((f && f.label) || (f && f.type === 'section' ? 'Bagian Tanpa Judul' : 'Pertanyaan Tanpa Judul')).slice(0, 500),
        description: String((f && f.description) || '').slice(0, 1000),
        required: Boolean(f && f.required),
        options: Array.isArray(f && f.options)
            ? f.options.slice(0, 50).map(o => String(o || '').slice(0, 300)).filter(Boolean)
            : ['Opsi 1'],
        otherOption: Boolean(f && f.otherOption),
        scaleMin: Number.isFinite(Number(f && f.scaleMin)) ? Number(f.scaleMin) : 1,
        scaleMax: Number.isFinite(Number(f && f.scaleMax)) ? Math.min(10, Math.max(2, Number(f.scaleMax))) : 5,
        scaleMinLabel: String((f && f.scaleMinLabel) || '').slice(0, 100),
        scaleMaxLabel: String((f && f.scaleMaxLabel) || '').slice(0, 100)
    }));
}

module.exports = (app, supabase, authenticateToken) => {
    let useFallback = !supabase;
    const sseClients = new Set();

    function broadcastFormEvent(eventName, payload) {
        const msg = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
        for (const client of sseClients) {
            try {
                client.write(msg);
            } catch (e) {
                sseClients.delete(client);
            }
        }
    }

    async function dbListForms() {
        if (!useFallback) {
            const { data: forms, error } = await supabase
                .from('anka_forms')
                .select('*')
                .order('updated_at', { ascending: false });
            if (error) {
                if (isMissingTableError(error)) {
                    useFallback = true;
                } else {
                    throw error;
                }
            } else {
                let mergedForms = forms || [];
                // Auto-recovery: jika ada form di fallback JSON yang belum masuk Supabase, sinkronkan otomatis
                try {
                    const fb = readFallback();
                    if (fb.forms && fb.forms.length > 0) {
                        const existingIds = new Set(mergedForms.map(f => f.id));
                        const missingForms = fb.forms.filter(f => f && f.id && !existingIds.has(f.id));
                        if (missingForms.length > 0) {
                            for (const mf of missingForms) {
                                const { error: insErr } = await supabase.from('anka_forms').insert(mf);
                                if (!insErr) {
                                    mergedForms.push(mf);
                                    const mfResps = (fb.responses || []).filter(r => r && r.form_id === mf.id);
                                    if (mfResps.length > 0) {
                                        await supabase.from('anka_form_responses').insert(mfResps).catch(() => {});
                                    }
                                }
                            }
                            mergedForms.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
                        }
                    }
                } catch (_) {}

                const { data: respRows } = await supabase
                    .from('anka_form_responses')
                    .select('form_id');
                const counts = {};
                (respRows || []).forEach(r => {
                    counts[r.form_id] = (counts[r.form_id] || 0) + 1;
                });
                return mergedForms.map(f => ({ ...f, response_count: counts[f.id] || 0 }));
            }
        }
        const store = readFallback();
        const counts = {};
        store.responses.forEach(r => { counts[r.form_id] = (counts[r.form_id] || 0) + 1; });
        return store.forms
            .slice()
            .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))
            .map(f => ({ ...f, response_count: counts[f.id] || 0 }));
    }

    async function dbGetFormById(id) {
        if (!useFallback) {
            const { data, error } = await supabase.from('anka_forms').select('*').eq('id', id).maybeSingle();
            if (error) {
                if (isMissingTableError(error)) useFallback = true;
                else throw error;
            } else {
                return data || null;
            }
        }
        const store = readFallback();
        return store.forms.find(f => f.id === id) || null;
    }

    async function dbGetFormBySlug(slug) {
        if (!useFallback) {
            const { data, error } = await supabase.from('anka_forms').select('*').eq('slug', slug).maybeSingle();
            if (error) {
                if (isMissingTableError(error)) useFallback = true;
                else throw error;
            } else {
                return data || null;
            }
        }
        const store = readFallback();
        return store.forms.find(f => f.slug === slug) || null;
    }

    async function dbCreateForm(form) {
        if (!useFallback) {
            const { data, error } = await supabase.from('anka_forms').insert(form).select().single();
            if (error) {
                if (isMissingTableError(error)) useFallback = true;
                else throw error;
            } else {
                return { ...data, response_count: 0 };
            }
        }
        const store = readFallback();
        store.forms.push(form);
        writeFallback(store);
        return { ...form, response_count: 0 };
    }

    async function dbUpdateForm(id, patch) {
        if (!useFallback) {
            const { data, error } = await supabase.from('anka_forms').update(patch).eq('id', id).select().maybeSingle();
            if (error) {
                if (isMissingTableError(error)) useFallback = true;
                else throw error;
            } else {
                return data || null;
            }
        }
        const store = readFallback();
        const idx = store.forms.findIndex(f => f.id === id);
        if (idx === -1) return null;
        store.forms[idx] = { ...store.forms[idx], ...patch };
        writeFallback(store);
        return store.forms[idx];
    }

    async function dbDeleteForm(id) {
        if (!useFallback) {
            const { error } = await supabase.from('anka_forms').delete().eq('id', id);
            if (error) {
                if (isMissingTableError(error)) useFallback = true;
                else throw error;
            } else {
                try {
                    const store = readFallback();
                    const prevLen = store.forms.length;
                    store.forms = store.forms.filter(f => f.id !== id);
                    store.responses = store.responses.filter(r => r.form_id !== id);
                    if (store.forms.length !== prevLen) writeFallback(store);
                } catch (_) {}
                return true;
            }
        }
        const store = readFallback();
        const prevLen = store.forms.length;
        store.forms = store.forms.filter(f => f.id !== id);
        store.responses = store.responses.filter(r => r.form_id !== id);
        writeFallback(store);
        return store.forms.length < prevLen;
    }

    async function dbListResponses(formId) {
        if (!useFallback) {
            const { data, error } = await supabase
                .from('anka_form_responses')
                .select('*')
                .eq('form_id', formId)
                .order('submitted_at', { ascending: false });
            if (error) {
                if (isMissingTableError(error)) useFallback = true;
                else throw error;
            } else {
                return data || [];
            }
        }
        const store = readFallback();
        return store.responses
            .filter(r => r.form_id === formId)
            .sort((a, b) => new Date(b.submitted_at) - new Date(a.submitted_at));
    }

    async function dbInsertResponse(resp) {
        if (!useFallback) {
            const { data, error } = await supabase.from('anka_form_responses').insert(resp).select().single();
            if (error) {
                if (isMissingTableError(error)) useFallback = true;
                else throw error;
            } else {
                return data;
            }
        }
        const store = readFallback();
        store.responses.push(resp);
        writeFallback(store);
        return resp;
    }

    async function dbDeleteResponse(formId, respId) {
        if (!useFallback) {
            const { error } = await supabase
                .from('anka_form_responses')
                .delete()
                .eq('id', respId)
                .eq('form_id', formId);
            if (error) {
                if (isMissingTableError(error)) useFallback = true;
                else throw error;
            } else {
                try {
                    const store = readFallback();
                    const prevLen = store.forms.length;
                    store.forms = store.forms.filter(f => f.id !== id);
                    store.responses = store.responses.filter(r => r.form_id !== id);
                    if (store.forms.length !== prevLen) writeFallback(store);
                } catch (_) {}
                return true;
            }
        }
        const store = readFallback();
        store.responses = store.responses.filter(r => !(r.id === respId && r.form_id === formId));
        writeFallback(store);
        return true;
    }

    async function ensureUniqueSlug(desired, excludeId) {
        const base = slugify(desired);
        const all = await dbListForms();
        const taken = new Set(all.filter(f => f.id !== excludeId).map(f => String(f.slug || '').toLowerCase()));
        if (!taken.has(base)) return base;
        let n = 2;
        while (taken.has(`${base}-${n}`)) n++;
        return `${base}-${n}`;
    }

    function requireDeveloper(req, res, next) {
        if (!req.user || !isDeveloperOnly(req.user.role)) {
            return res.status(403).json({ success: false, error: 'Akses ditolak. Menu ANKA Form khusus Developer.' });
        }
        next();
    }

    // Stream realtime tanggapan (SSE)
    app.get('/api/anka-forms/stream', (req, res) => {
        const authHeader = req.headers && req.headers.authorization;
        const token = (authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null) || (req.query && req.query.token);
        if (!token) return res.status(401).json({ success: false, error: 'Unauthorized' });
        try {
            const secret = process.env.JWT_SECRET || 'arsip-digital-anka-secret-key-2026';
            const decoded = jwt.verify(String(token), secret);
            if (!isDeveloperOnly(decoded && decoded.role)) {
                return res.status(403).json({ success: false, error: 'Forbidden' });
            }
        } catch (e) {
            return res.status(401).json({ success: false, error: 'Invalid token' });
        }

        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        if (typeof res.flushHeaders === 'function') res.flushHeaders();

        res.write('event: connected\ndata: {"ok":true}\n\n');
        sseClients.add(res);

        const ping = setInterval(() => {
            try { res.write(': ping\n\n'); } catch (e) { clearInterval(ping); sseClients.delete(res); }
        }, 25000);

        req.on('close', () => {
            clearInterval(ping);
            sseClients.delete(res);
        });
    });

    // List semua formulir
    app.get('/api/anka-forms', authenticateToken, requireDeveloper, async (req, res) => {
        try {
            const forms = await dbListForms();
            res.json({ success: true, forms });
        } catch (err) {
            console.error('[ANKA Form] List error:', err);
            res.status(500).json({ success: false, error: 'Gagal memuat daftar formulir' });
        }
    });

    // Buat formulir baru
    app.post('/api/anka-forms', authenticateToken, requireDeveloper, async (req, res) => {
        try {
            const body = req.body || {};
            const title = String(body.title || 'Formulir Tanpa Judul').trim().slice(0, 200) || 'Formulir Tanpa Judul';
            const desiredSlug = String(body.slug || '').trim() || title;
            const now = new Date().toISOString();
            const defaultFields = [
                {
                    id: newId('q'),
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
            ];
            const form = {
                id: newId('frm'),
                slug: await ensureUniqueSlug(desiredSlug, null),
                title,
                description: String(body.description || '').slice(0, 2000),
                theme_color: String(body.theme_color || '#6366f1').slice(0, 20),
                is_published: body.is_published !== undefined ? Boolean(body.is_published) : true,
                close_at: body.close_at ? new Date(body.close_at).toISOString() : null,
                max_responses: Number(body.max_responses) > 0 ? Math.floor(Number(body.max_responses)) : null,
                require_login: Boolean(body.require_login),
                collect_name: body.collect_name !== undefined ? Boolean(body.collect_name) : true,
                confirmation_message: String(body.confirmation_message || 'Terima kasih, tanggapan Anda telah tercatat.').slice(0, 500),
                fields: Array.isArray(body.fields) && body.fields.length ? sanitizeFields(body.fields) : defaultFields,
                created_by: String(req.user.id || ''),
                created_by_name: String(req.user.name || req.user.username || 'User'),
                created_at: now,
                updated_at: now
            };
            const created = await dbCreateForm(form);
            res.status(201).json({ success: true, form: created });
        } catch (err) {
            console.error('[ANKA Form] Create error:', err);
            res.status(500).json({ success: false, error: 'Gagal membuat formulir' });
        }
    });

    // Detail formulir untuk editor
    app.get('/api/anka-forms/:id', authenticateToken, requireDeveloper, async (req, res) => {
        try {
            const form = await dbGetFormById(req.params.id);
            if (!form) return res.status(404).json({ success: false, error: 'Formulir tidak ditemukan' });
            const responses = await dbListResponses(form.id);
            res.json({ success: true, form: { ...form, response_count: responses.length } });
        } catch (err) {
            console.error('[ANKA Form] Get error:', err);
            res.status(500).json({ success: false, error: 'Gagal memuat formulir' });
        }
    });

    // Update formulir
    app.put('/api/anka-forms/:id', authenticateToken, requireDeveloper, async (req, res) => {
        try {
            const existing = await dbGetFormById(req.params.id);
            if (!existing) return res.status(404).json({ success: false, error: 'Formulir tidak ditemukan' });

            const body = req.body || {};
            const patch = {
                updated_at: new Date().toISOString()
            };
            if (body.title !== undefined) patch.title = String(body.title || 'Formulir Tanpa Judul').trim().slice(0, 200) || 'Formulir Tanpa Judul';
            if (body.description !== undefined) patch.description = String(body.description || '').slice(0, 2000);
            if (body.theme_color !== undefined) patch.theme_color = String(body.theme_color || '#6366f1').slice(0, 20);
            if (body.is_published !== undefined) patch.is_published = Boolean(body.is_published);
            if (body.close_at !== undefined) patch.close_at = body.close_at ? new Date(body.close_at).toISOString() : null;
            if (body.max_responses !== undefined) patch.max_responses = Number(body.max_responses) > 0 ? Math.floor(Number(body.max_responses)) : null;
            if (body.require_login !== undefined) patch.require_login = Boolean(body.require_login);
            if (body.collect_name !== undefined) patch.collect_name = Boolean(body.collect_name);
            if (body.confirmation_message !== undefined) {
                patch.confirmation_message = String(body.confirmation_message || 'Terima kasih, tanggapan Anda telah tercatat.').slice(0, 500);
            }
            if (body.fields !== undefined) patch.fields = sanitizeFields(body.fields);

            const updated = await dbUpdateForm(req.params.id, patch);
            res.json({ success: true, form: updated });
        } catch (err) {
            console.error('[ANKA Form] Update error:', err);
            res.status(500).json({ success: false, error: 'Gagal menyimpan formulir' });
        }
    });

    // Duplikat formulir
    app.post('/api/anka-forms/:id/duplicate', authenticateToken, requireDeveloper, async (req, res) => {
        try {
            const src = await dbGetFormById(req.params.id);
            if (!src) return res.status(404).json({ success: false, error: 'Formulir tidak ditemukan' });
            const now = new Date().toISOString();
            const copyTitle = `${src.title} (Salinan)`.slice(0, 200);
            const copy = {
                id: newId('frm'),
                slug: await ensureUniqueSlug(copyTitle, null),
                title: copyTitle,
                description: src.description || '',
                theme_color: src.theme_color || '#6366f1',
                is_published: true,
                require_login: Boolean(src.require_login),
                collect_name: src.collect_name !== undefined ? Boolean(src.collect_name) : true,
                confirmation_message: src.confirmation_message || 'Terima kasih, tanggapan Anda telah tercatat.',
                fields: sanitizeFields(src.fields),
                created_by: String(req.user.id || ''),
                created_by_name: String(req.user.name || req.user.username || 'User'),
                created_at: now,
                updated_at: now
            };
            const created = await dbCreateForm(copy);
            res.status(201).json({ success: true, form: created });
        } catch (err) {
            console.error('[ANKA Form] Duplicate error:', err);
            res.status(500).json({ success: false, error: 'Gagal menduplikasi formulir' });
        }
    });

    // Hapus formulir
    app.delete('/api/anka-forms/:id', authenticateToken, requireDeveloper, async (req, res) => {
        try {
            await dbDeleteForm(req.params.id);
            res.json({ success: true });
        } catch (err) {
            console.error('[ANKA Form] Delete error:', err);
            res.status(500).json({ success: false, error: 'Gagal menghapus formulir' });
        }
    });

    // Daftar tanggapan formulir
    app.get('/api/anka-forms/:id/responses', authenticateToken, requireDeveloper, async (req, res) => {
        try {
            const form = await dbGetFormById(req.params.id);
            if (!form) return res.status(404).json({ success: false, error: 'Formulir tidak ditemukan' });
            const responses = await dbListResponses(form.id);
            res.json({ success: true, form, responses });
        } catch (err) {
            console.error('[ANKA Form] Responses error:', err);
            res.status(500).json({ success: false, error: 'Gagal memuat tanggapan' });
        }
    });

    // Hapus satu tanggapan
    app.delete('/api/anka-forms/:id/responses/:respId', authenticateToken, requireDeveloper, async (req, res) => {
        try {
            await dbDeleteResponse(req.params.id, req.params.respId);
            broadcastFormEvent('response_deleted', { formId: req.params.id, responseId: req.params.respId });
            res.json({ success: true });
        } catch (err) {
            console.error('[ANKA Form] Delete response error:', err);
            res.status(500).json({ success: false, error: 'Gagal menghapus tanggapan' });
        }
    });

    // Export Excel (.xlsx) tanggapan
    app.get('/api/anka-forms/:id/export-xlsx', authenticateToken, requireDeveloper, async (req, res) => {
        try {
            const form = await dbGetFormById(req.params.id);
            if (!form) return res.status(404).json({ success: false, error: 'Formulir tidak ditemukan' });
            const responses = await dbListResponses(form.id);
            const buf = buildStyledFormWorkbook(form, responses);
            const safeSlug = String(form.slug || 'anka-form').replace(/[^a-z0-9-_]/gi, '_');
            res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}-tanggapan.xlsx"`);
            res.send(buf);
        } catch (err) {
            console.error('[ANKA Form] Export XLSX error:', err);
            res.status(500).json({ success: false, error: 'Gagal export Excel' });
        }
    });

    // Export CSV tanggapan
    app.get('/api/anka-forms/:id/export', authenticateToken, requireDeveloper, async (req, res) => {
        try {
            const form = await dbGetFormById(req.params.id);
            if (!form) return res.status(404).json({ success: false, error: 'Formulir tidak ditemukan' });
            const responses = await dbListResponses(form.id);
            const questions = (form.fields || []).filter(f => f.type !== 'section');

            const headers = ['Waktu Kirim (WIB)', 'Responden', ...questions.map(q => q.label)];
            const rows = [headers.map(csvCell).join(',')];

            for (const r of responses) {
                const ans = r.answers || {};
                const line = [
                    formatWibDateTime(r.submitted_at),
                    r.respondent_name || 'Anonim',
                    ...questions.map(q => ans[q.id])
                ];
                rows.push(line.map(csvCell).join(','));
            }

            const safeSlug = String(form.slug || 'anka-form').replace(/[^a-z0-9-_]/gi, '_');
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}-tanggapan.csv"`);
            res.send('\uFEFF' + rows.join('\r\n'));
        } catch (err) {
            console.error('[ANKA Form] Export error:', err);
            res.status(500).json({ success: false, error: 'Gagal export CSV' });
        }
    });

    // Public: Ambil formulir berdasarkan slug
    app.get('/api/anka-forms/public/:slug', async (req, res) => {
        try {
            const form = await dbGetFormBySlug(req.params.slug);
            if (!form) return res.status(404).json({ success: false, error: 'Formulir tidak ditemukan' });
            const responses = await dbListResponses(form.id);
            const avail = getFormAvailability(form, responses.length);

            res.json({
                success: true,
                form: {
                    id: form.id,
                    slug: form.slug,
                    title: form.title,
                    description: form.description,
                    theme_color: form.theme_color,
                    is_published: form.is_published,
                    is_open: avail.open,
                    closed_reason: avail.reason,
                    close_at: form.close_at || null,
                    max_responses: form.max_responses || null,
                    response_count: responses.length,
                    require_login: false,
                    collect_name: form.collect_name !== undefined ? Boolean(form.collect_name) : true,
                    confirmation_message: form.confirmation_message,
                    fields: form.fields || []
                },
                user: null
            });
        } catch (err) {
            console.error('[ANKA Form] Public get error:', err);
            res.status(500).json({ success: false, error: 'Gagal memuat formulir' });
        }
    });

    // Public: Kirim tanggapan
    app.post('/api/anka-forms/public/:slug/submit', async (req, res) => {
        try {
            const form = await dbGetFormBySlug(req.params.slug);
            if (!form) return res.status(404).json({ success: false, error: 'Formulir tidak ditemukan' });
            const existingResponses = await dbListResponses(form.id);
            const avail = getFormAvailability(form, existingResponses.length);
            if (!avail.open) {
                return res.status(403).json({ success: false, error: avail.reason });
            }

            const body = req.body || {};
            const rawAnswers = body.answers && typeof body.answers === 'object' ? body.answers : {};
            const cleanAnswers = {};
            const fields = Array.isArray(form.fields) ? form.fields : [];

            for (const f of fields) {
                if (f.type === 'section') continue;
                const val = rawAnswers[f.id];
                if (f.type === 'checkboxes') {
                    const arr = Array.isArray(val) ? val.map(v => String(v || '').trim()).filter(Boolean) : [];
                    if (f.required && arr.length === 0) {
                        return res.status(400).json({ success: false, fieldId: f.id, error: `Pertanyaan "${f.label}" wajib diisi.` });
                    }
                    cleanAnswers[f.id] = arr;
                } else {
                    const str = val === null || val === undefined ? '' : String(val).trim();
                    if (f.required && !str) {
                        return res.status(400).json({ success: false, fieldId: f.id, error: `Pertanyaan "${f.label}" wajib diisi.` });
                    }
                    cleanAnswers[f.id] = str.slice(0, 5000);
                }
            }

            const respondentName = form.collect_name
                ? String(body.respondent_name || 'Anonim').trim().slice(0, 120) || 'Anonim'
                : 'Anonim';

            const resp = {
                id: newId('rsp'),
                form_id: form.id,
                respondent_name: respondentName,
                respondent_user_id: null,
                answers: cleanAnswers,
                submitted_at: new Date().toISOString()
            };

            await dbInsertResponse(resp);
            broadcastFormEvent('response_added', { formId: form.id, response: resp });
            res.status(201).json({
                success: true,
                message: form.confirmation_message || 'Terima kasih, tanggapan Anda telah tercatat.'
            });
        } catch (err) {
            console.error('[ANKA Form] Submit error:', err);
            res.status(500).json({ success: false, error: 'Gagal mengirim tanggapan' });
        }
    });
};
