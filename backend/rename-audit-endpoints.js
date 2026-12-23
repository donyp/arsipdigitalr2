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

    function normalizeLogRow(row, userMap) {
        const d = (row.new_values && typeof row.new_values === 'object') ? row.new_values : {};
        const u = (row.user_id && userMap[String(row.user_id)]) || null;
        const tool = d.tool || 'rename_invoice';
        const status = d.status || (row.error_message ? 'failed' : 'success');
        const actionType = d.action_type || (row.operation === 'DOWNLOAD' ? 'download_single' : 'scan_rename');

        return {
            id: row.id,
            created_at: row.created_at,
            user_id: row.user_id,
            user_name: u?.name || d.user_name || row.user_email || 'Unknown',
            user_username: u?.username || d.user_username || row.user_email || '-',
            user_email: u?.email || row.user_email || '-',
            user_role: u?.role || row.user_role || '-',
            zona_id: u?.zona_id ?? row.zona_id ?? null,
            tool,
            action_type: actionType,
            operation: row.operation,
            status,
            old_filename: d.old_filename || row.resource_name || '',
            new_filename: d.new_filename || (row.resource_id !== row.resource_name ? row.resource_id : '') || '',
            detected_number: d.detected_number || '',
            nama_toko: d.nama_toko || '',
            harga: d.harga || '',
            ppn: d.ppn || '',
            file_size_bytes: Number(d.file_size_bytes) || 0,
            page_count: Number(d.page_count) || 0,
            file_count: Number(d.file_count) || 1,
            duration_ms: Number(d.duration_ms) || 0,
            error_reason: d.error_reason || row.error_message || '',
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
            .eq('resource_type', 'rename_tool')
            .order('created_at', { ascending: false })
            .limit(2000);

        if (startDate) {
            dbQuery = dbQuery.gte('created_at', `${startDate}T00:00:00+07:00`);
        }
        if (endDate) {
            dbQuery = dbQuery.lte('created_at', `${endDate}T23:59:59+07:00`);
        }

        const [{ data: rawLogs, error: logsError }, { data: usersData }] = await Promise.all([
            dbQuery,
            supabase.from('users').select('id, name, username, email, role, zona_id')
        ]);

        if (logsError) throw logsError;

        const userMap = {};
        (usersData || []).forEach((u) => {
            userMap[String(u.id)] = u;
        });

        const allNormalized = (rawLogs || []).map((row) => normalizeLogRow(row, userMap));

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
