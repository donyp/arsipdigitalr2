const AuditLogger = require('./audit-logger-enhanced');

function addRenameAuditEndpoints(app, supabase, authenticateToken, requireDeveloperRole, auditLogger) {
    const VALID_TOOLS = new Set(['rename_faktur', 'rename_invoice', 'rename_hijau']);
    const VALID_STATUS = new Set(['success', 'failed', 'manual', 'duplicate']);

    // POST /api/rename-audit/log - Log penggunaan fitur rename dari user manapun
    app.post('/api/rename-audit/log', authenticateToken, async (req, res) => {
        try {
            const body = req.body || {};
            const tool = VALID_TOOLS.has(body.tool) ? body.tool : 'rename_invoice';
            const actionType = String(body.action || 'scan_rename').slice(0, 60);
            const status = VALID_STATUS.has(body.status) ? body.status : 'success';

            const oldFilename = body.oldFilename ? String(body.oldFilename).slice(0, 255) : '';
            const newFilename = body.newFilename ? String(body.newFilename).slice(0, 255) : '';
            const detectedNumber = body.detectedNumber ? String(body.detectedNumber).slice(0, 120) : '';
            const namaToko = body.namaToko ? String(body.namaToko).slice(0, 160) : '';
            const harga = body.harga !== undefined && body.harga !== null ? String(body.harga).slice(0, 60) : '';
            const ppn = body.ppn !== undefined && body.ppn !== null ? String(body.ppn).slice(0, 60) : '';
            const fileSizeBytes = Number(body.fileSizeBytes) || 0;
            const pageCount = Number(body.pageCount) || 0;
            const fileCount = Number(body.fileCount) || 1;
            const durationMs = Number(body.durationMs) || 0;
            const errorReason = body.errorReason ? String(body.errorReason).slice(0, 500) : null;
            const notes = body.notes ? String(body.notes).slice(0, 500) : '';

            const { ipAddress, userAgent } = AuditLogger.extractClientInfo(req);
            const userId = req.user?.userId || req.user?.id || null;
            const userEmail = req.user?.email || req.user?.username || 'unknown';
            const userName = req.user?.name || req.user?.full_name || userEmail;
            const userRole = req.user?.role || null;
            const zonaId = req.user?.zona_id || null;

            const operation = (actionType === 'download_single' || actionType === 'download_zip')
                ? 'DOWNLOAD'
                : 'RENAME';

            const actionLabelMap = {
                rename_faktur: 'Rename Faktur',
                rename_invoice: 'Rename Invoice',
                rename_hijau: 'Rename Hijau'
            };
            const toolLabel = actionLabelMap[tool] || tool;
            const actionText = status === 'failed'
                ? `${toolLabel} - Gagal`
                : (operation === 'DOWNLOAD' ? `${toolLabel} - Download` : `${toolLabel} - Rename`);

            const { error: insertErr } = await supabase
                .from('audit_logs')
                .insert({
                    user_id: userId,
                    user_email: userEmail,
                    user_role: userRole,
                    zona_id: zonaId,
                    action: actionText,
                    resource_type: 'rename_tool',
                    resource_id: newFilename || oldFilename || detectedNumber || tool,
                    resource_name: oldFilename || newFilename || tool,
                    operation,
                    old_values: oldFilename ? { old_filename: oldFilename } : null,
                    new_values: {
                        tool,
                        action_type: actionType,
                        status,
                        user_name: userName,
                        user_username: req.user?.username || userEmail,
                        old_filename: oldFilename,
                        new_filename: newFilename,
                        detected_number: detectedNumber,
                        nama_toko: namaToko,
                        harga,
                        ppn,
                        file_size_bytes: fileSizeBytes,
                        page_count: pageCount,
                        file_count: fileCount,
                        duration_ms: durationMs,
                        error_reason: errorReason,
                        notes
                    },
                    ip_address: ipAddress ? String(ipAddress).slice(0, 100) : null,
                    user_agent: userAgent ? String(userAgent).slice(0, 255) : null,
                    request_path: '/api/rename-audit/log',
                    request_method: 'POST',
                    status_code: status === 'failed' ? 422 : 200,
                    response_message: status === 'failed' ? errorReason : `${toolLabel} (${actionType})`,
                    error_message: errorReason,
                    is_suspicious: false,
                    severity: status === 'failed' ? 'warning' : 'info'
                });

            if (insertErr) throw insertErr;

            return res.json({ success: true });
        } catch (err) {
            console.error('[RenameAudit] Error logging rename event:', err.message);
            return res.status(500).json({ error: 'Gagal mencatat log rename' });
        }
    });

    function normalizeLogRow(row, userMap, userByEmailMap) {
        const d = (row.new_values && typeof row.new_values === 'object') ? row.new_values : {};
        const u = (row.user_id && userMap[String(row.user_id)]) ||
            (row.user_email && userByEmailMap[String(row.user_email).toLowerCase()]) ||
            null;
        const isLegacyHijau = row.resource_type === 'invoice_rename';
        const tool = d.tool || (isLegacyHijau ? 'rename_hijau' : 'rename_invoice');
        const status = d.status || ((row.error_message || d.errorReason) ? 'failed' : 'success');
        const actionType = d.action_type || (isLegacyHijau && (row.error_message || d.errorReason) ? 'rename_failed' : (row.operation === 'DOWNLOAD' ? 'download_single' : 'scan_rename'));

        return {
            id: row.id,
            created_at: row.created_at,
            user_id: row.user_id || u?.id || null,
            user_name: u?.name || d.user_name || row.user_email || 'Unknown',
            user_username: u?.username || d.user_username || row.user_email || '-',
            user_email: u?.email || row.user_email || '-',
            user_role: u?.role || row.user_role || '-',
            zona_id: u?.zona_id ?? row.zona_id ?? null,
            tool,
            action_type: actionType,
            operation: row.operation,
            status,
            old_filename: d.old_filename || d.originalFilename || row.resource_name || '',
            new_filename: d.new_filename || (row.resource_id !== row.resource_name ? row.resource_id : '') || '',
            detected_number: d.detected_number || '',
            nama_toko: d.nama_toko || '',
            harga: d.harga || '',
            ppn: d.ppn || '',
            file_size_bytes: Number(d.file_size_bytes || d.fileSizeBytes) || 0,
            page_count: Number(d.page_count) || 0,
            file_count: Number(d.file_count) || 1,
            duration_ms: Number(d.duration_ms) || 0,
            error_reason: d.error_reason || d.errorReason || row.error_message || '',
            notes: d.notes || '',
            ip_address: row.ip_address || '-',
            user_agent: row.user_agent || '-'
        };
    }

    async function fetchAndFilterRenameLogs(query) {
        const {
            tool = '',
            status = '',
            action = '',
            user = '',
            search = '',
            startDate = '',
            endDate = ''
        } = query || {};

        let dbQuery = supabase
            .from('audit_logs')
            .select('id, user_id, user_email, user_role, zona_id, action, resource_type, resource_id, resource_name, operation, old_values, new_values, ip_address, user_agent, error_message, severity, created_at')
            .in('resource_type', ['rename_tool', 'invoice_rename'])
            .order('created_at', { ascending: false })
            .limit(2000);

        let fakturQuery = supabase
            .from('faktur_pajak_rename_history')
            .select('id, faktur, old_filename, new_filename, renamed_by, user_email, full_name, reason, zona_id, status, notes, renamed_at')
            .order('renamed_at', { ascending: false })
            .limit(1000);

        let failedQuery = supabase
            .from('failed_rename_attempts')
            .select('id, original_filename, error_reason, file_size_bytes, user_id, notes, created_at')
            .order('created_at', { ascending: false })
            .limit(1000);

        if (startDate) {
            dbQuery = dbQuery.gte('created_at', `${startDate}T00:00:00+07:00`);
            fakturQuery = fakturQuery.gte('renamed_at', `${startDate}T00:00:00+07:00`);
            failedQuery = failedQuery.gte('created_at', `${startDate}T00:00:00+07:00`);
        }
        if (endDate) {
            dbQuery = dbQuery.lte('created_at', `${endDate}T23:59:59+07:00`);
            fakturQuery = fakturQuery.lte('renamed_at', `${endDate}T23:59:59+07:00`);
            failedQuery = failedQuery.lte('created_at', `${endDate}T23:59:59+07:00`);
        }

        const [auditRes, fakturRes, failedRes, usersRes] = await Promise.all([
            dbQuery,
            fakturQuery.then((r) => r).catch(() => ({ data: [], error: null })),
            failedQuery.then((r) => r).catch(() => ({ data: [], error: null })),
            supabase.from('users').select('id, name, username, email, role, zona_id')
        ]);

        if (auditRes.error) throw auditRes.error;

        const userMap = {};
        const userByEmailMap = {};
        (usersRes.data || []).forEach((u) => {
            userMap[String(u.id)] = u;
            if (u.email) userByEmailMap[String(u.email).toLowerCase()] = u;
            if (u.username) userByEmailMap[String(u.username).toLowerCase()] = u;
        });

        const auditNormalized = (auditRes.data || []).map((row) => normalizeLogRow(row, userMap, userByEmailMap));

        const fakturNormalized = (!fakturRes.error && Array.isArray(fakturRes.data) ? fakturRes.data : []).map((f) => {
            const key = String(f.user_email || f.renamed_by || '').toLowerCase();
            const u = userByEmailMap[key] || null;
            return {
                id: `fp_${f.id}`,
                created_at: f.renamed_at,
                user_id: u?.id || null,
                user_name: u?.name || f.full_name || f.renamed_by || 'Unknown',
                user_username: u?.username || f.renamed_by || '-',
                user_email: u?.email || f.user_email || f.renamed_by || '-',
                user_role: u?.role || '-',
                zona_id: u?.zona_id ?? f.zona_id ?? null,
                tool: 'rename_faktur',
                action_type: 'scan_rename',
                operation: 'RENAME',
                status: 'success',
                old_filename: f.old_filename || '',
                new_filename: f.new_filename || '',
                detected_number: f.faktur || '',
                nama_toko: '',
                harga: '',
                ppn: '',
                file_size_bytes: 0,
                page_count: 0,
                file_count: 1,
                duration_ms: 0,
                error_reason: '',
                notes: f.notes || f.reason || '',
                ip_address: '-',
                user_agent: '-'
            };
        });

        const failedNormalized = (!failedRes.error && Array.isArray(failedRes.data) ? failedRes.data : []).map((fl) => {
            const u = (fl.user_id && userMap[String(fl.user_id)]) || null;
            return {
                id: `fl_${fl.id}`,
                created_at: fl.created_at,
                user_id: fl.user_id || u?.id || null,
                user_name: u?.name || 'Unknown',
                user_username: u?.username || '-',
                user_email: u?.email || '-',
                user_role: u?.role || '-',
                zona_id: u?.zona_id ?? null,
                tool: 'rename_hijau',
                action_type: 'rename_failed',
                operation: 'RENAME',
                status: 'failed',
                old_filename: fl.original_filename || '',
                new_filename: '',
                detected_number: '',
                nama_toko: '',
                harga: '',
                ppn: '',
                file_size_bytes: Number(fl.file_size_bytes) || 0,
                page_count: 0,
                file_count: 1,
                duration_ms: 0,
                error_reason: fl.error_reason || '',
                notes: fl.notes || '',
                ip_address: '-',
                user_agent: '-'
            };
        });

        const allNormalized = [...auditNormalized, ...fakturNormalized, ...failedNormalized].sort((a, b) => {
            const ta = new Date(a.created_at || 0).getTime() || 0;
            const tb = new Date(b.created_at || 0).getTime() || 0;
            return tb - ta;
        });

        // Build per-user summary across all fetched logs (before user/tool/status narrowing? Or filtered by date)
        const userStatsMap = {};
        const summary = {
            totalEvents: allNormalized.length,
            totalSuccess: 0,
            totalFailed: 0,
            totalManual: 0,
            totalDownloads: 0,
            uniqueUsers: 0,
            byTool: {
                rename_faktur: 0,
                rename_invoice: 0,
                rename_hijau: 0
            }
        };

        for (const item of allNormalized) {
            if (item.tool === 'rename_faktur') summary.byTool.rename_faktur++;
            else if (item.tool === 'rename_invoice') summary.byTool.rename_invoice++;
            else if (item.tool === 'rename_hijau') summary.byTool.rename_hijau++;

            if (item.status === 'failed') summary.totalFailed++;
            else if (item.status === 'manual') summary.totalManual++;
            else summary.totalSuccess++;

            if (item.action_type === 'download_single' || item.action_type === 'download_zip') {
                summary.totalDownloads++;
            }

            const uKey = String(item.user_id || item.user_username || item.user_email || 'unknown');
            if (!userStatsMap[uKey]) {
                userStatsMap[uKey] = {
                    userKey: uKey,
                    user_id: item.user_id,
                    user_name: item.user_name,
                    user_username: item.user_username,
                    user_role: item.user_role,
                    zona_id: item.zona_id,
                    total: 0,
                    rename_faktur: 0,
                    rename_invoice: 0,
                    rename_hijau: 0,
                    success: 0,
                    failed: 0,
                    manual: 0,
                    downloads: 0,
                    last_used_at: item.created_at
                };
            }
            const st = userStatsMap[uKey];
            st.total++;
            if (item.tool === 'rename_faktur') st.rename_faktur++;
            else if (item.tool === 'rename_invoice') st.rename_invoice++;
            else if (item.tool === 'rename_hijau') st.rename_hijau++;
            if (item.status === 'failed') st.failed++;
            else if (item.status === 'manual') st.manual++;
            else st.success++;
            if (item.action_type === 'download_single' || item.action_type === 'download_zip') st.downloads++;
        }

        const userStats = Object.values(userStatsMap).sort((a, b) => b.total - a.total);
        summary.uniqueUsers = userStats.length;

        const searchLower = String(search || '').trim().toLowerCase();
        const userFilterLower = String(user || '').trim().toLowerCase();

        const filtered = allNormalized.filter((item) => {
            if (tool && item.tool !== tool) return false;
            if (status && item.status !== status) return false;
            if (action && item.action_type !== action) return false;
            if (userFilterLower) {
                const uMatch = String(item.user_id || '') === user ||
                    String(item.user_username || '').toLowerCase() === userFilterLower ||
                    String(item.user_email || '').toLowerCase() === userFilterLower;
                if (!uMatch) return false;
            }
            if (searchLower) {
                const haystack = [
                    item.user_name,
                    item.user_username,
                    item.user_email,
                    item.user_role,
                    item.old_filename,
                    item.new_filename,
                    item.detected_number,
                    item.nama_toko,
                    item.notes,
                    item.error_reason,
                    item.ip_address
                ].join(' ').toLowerCase();
                if (!haystack.includes(searchLower)) return false;
            }
            return true;
        });

        return { filtered, summary, userStats };
    }

    // GET /api/developer/rename-audit - Developer-only audit & usage history
    app.get('/api/developer/rename-audit', authenticateToken, requireDeveloperRole, async (req, res) => {
        try {
            const page = Math.max(1, parseInt(req.query.page, 10) || 1);
            const limit = Math.min(200, Math.max(10, parseInt(req.query.limit, 10) || 50));

            const { filtered, summary, userStats } = await fetchAndFilterRenameLogs(req.query);
            const totalFiltered = filtered.length;
            const totalPages = Math.max(1, Math.ceil(totalFiltered / limit));
            const offset = (page - 1) * limit;
            const logs = filtered.slice(offset, offset + limit);

            return res.json({
                success: true,
                summary,
                userStats,
                logs,
                pagination: {
                    page,
                    limit,
                    total: totalFiltered,
                    totalPages
                }
            });
        } catch (err) {
            console.error('[RenameAudit] GET error:', err.message);
            return res.status(500).json({ error: 'Gagal memuat data audit rename: ' + err.message });
        }
    });

    // GET /api/developer/rename-audit/export/csv - Export CSV
    app.get('/api/developer/rename-audit/export/csv', authenticateToken, requireDeveloperRole, async (req, res) => {
        try {
            const { filtered } = await fetchAndFilterRenameLogs(req.query);
            const escCsv = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
            const fmtWib = (iso) => {
                if (!iso) return '-';
                const d = new Date(iso);
                if (Number.isNaN(d.getTime())) return String(iso);
                return d.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) + ' WIB';
            };

            const header = [
                'Waktu (WIB)', 'Nama User', 'Username', 'Role', 'Zona',
                'Fitur Rename', 'Aksi', 'Status', 'File Asli', 'File Baru',
                'No Faktur/Invoice', 'Nama Toko', 'Ukuran (KB)', 'Halaman',
                'Jumlah File', 'Durasi (ms)', 'Catatan / Error', 'IP Address'
            ].join(',');

            const rows = filtered.map((r) => [
                escCsv(fmtWib(r.created_at)),
                escCsv(r.user_name),
                escCsv(r.user_username),
                escCsv(r.user_role),
                escCsv(r.zona_id ?? '-'),
                escCsv(r.tool),
                escCsv(r.action_type),
                escCsv(r.status),
                escCsv(r.old_filename),
                escCsv(r.new_filename),
                escCsv(r.detected_number),
                escCsv(r.nama_toko),
                escCsv(r.file_size_bytes ? (r.file_size_bytes / 1024).toFixed(1) : '0'),
                escCsv(r.page_count),
                escCsv(r.file_count),
                escCsv(r.duration_ms),
                escCsv(r.error_reason || r.notes),
                escCsv(r.ip_address)
            ].join(','));

            const csv = '\uFEFF' + [header, ...rows].join('\n');
            const today = new Date().toISOString().slice(0, 10);
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="audit-rename-${today}.csv"`);
            return res.send(csv);
        } catch (err) {
            console.error('[RenameAudit] CSV export error:', err.message);
            return res.status(500).json({ error: 'Gagal export CSV: ' + err.message });
        }
    });

    // DELETE /api/developer/rename-audit/:id - Hapus 1 log
    app.delete('/api/developer/rename-audit/:id', authenticateToken, requireDeveloperRole, async (req, res) => {
        try {
            const { error } = await supabase
                .from('audit_logs')
                .delete()
                .eq('id', req.params.id)
                .eq('resource_type', 'rename_tool');
            if (error) throw error;
            return res.json({ success: true });
        } catch (err) {
            return res.status(500).json({ error: err.message });
        }
    });

    // DELETE /api/developer/rename-audit - Bersihkan semua log rename
    app.delete('/api/developer/rename-audit', authenticateToken, requireDeveloperRole, async (req, res) => {
        try {
            const { error } = await supabase
                .from('audit_logs')
                .delete()
                .eq('resource_type', 'rename_tool');
            if (error) throw error;
            return res.json({ success: true });
        } catch (err) {
            return res.status(500).json({ error: err.message });
        }
    });
}

module.exports = { addRenameAuditEndpoints };
