/**
 * Internal Chat REST API Endpoints (Direct & Group Chat)
 * Uses Supabase PostgreSQL if chat tables exist, with automatic fallback to
 * persistent local JSON storage (backend/data/internal-chat.json) so it works
 * immediately out of the box.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const LOCAL_STORE_PATH = path.join(__dirname, 'data', 'internal-chat.json');

function ensureLocalStore() {
    const dir = path.dirname(LOCAL_STORE_PATH);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    if (!fs.existsSync(LOCAL_STORE_PATH)) {
        fs.writeFileSync(LOCAL_STORE_PATH, JSON.stringify({ conversations: [], members: [], messages: [] }, null, 2));
    }
}

function readLocalStore() {
    ensureLocalStore();
    try {
        const raw = fs.readFileSync(LOCAL_STORE_PATH, 'utf8');
        const parsed = JSON.parse(raw);
        return {
            conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
            members: Array.isArray(parsed.members) ? parsed.members : [],
            messages: Array.isArray(parsed.messages) ? parsed.messages : []
        };
    } catch (_) {
        return { conversations: [], members: [], messages: [] };
    }
}

function writeLocalStore(store) {
    ensureLocalStore();
    fs.writeFileSync(LOCAL_STORE_PATH, JSON.stringify(store, null, 2));
}

function isMissingTableError(err) {
    if (!err) return false;
    const msg = String(err.message || err.details || err.hint || '');
    return err.code === '42P01' || err.code === 'PGRST205' || msg.includes('does not exist') || msg.includes('Could not find the table');
}

function getAuthUserId(req) {
    return String((req.user && (req.user.id || req.user.userId || req.user.sub)) || '');
}

const AVATARS_DIR = path.join(__dirname, 'data', 'avatars');
const CHAT_ATTACHMENTS_DIR = path.join(__dirname, 'data', 'chat-attachments');
const MAX_CHAT_IMAGE_BYTES = 50 * 1024 * 1024; // 50 MB

const chatImageUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_CHAT_IMAGE_BYTES },
    fileFilter: (req, file, cb) => {
        const mime = String(file.mimetype || '').toLowerCase();
        const ext = path.extname(file.originalname || '').toLowerCase();
        const validMime = mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/jpg';
        const validExt = ext === '.png' || ext === '.jpg' || ext === '.jpeg';
        if (!validMime || !validExt) {
            return cb(new Error('INVALID_IMAGE_FORMAT'));
        }
        cb(null, true);
    }
});

function detectImageExtFromMagic(buf) {
    if (!buf || buf.length < 4) return null;
    // PNG: 89 50 4E 47
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'png';
    // JPEG: FF D8 FF
    if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'jpg';
    return null;
}

function removeUserAvatarFiles(safeId) {
    if (!safeId || !fs.existsSync(AVATARS_DIR)) return;
    try {
        const prefix = `${safeId}.`;
        fs.readdirSync(AVATARS_DIR).forEach((file) => {
            if (file === safeId || file.startsWith(prefix)) {
                try { fs.unlinkSync(path.join(AVATARS_DIR, file)); } catch (_) {}
            }
        });
    } catch (_) {}
}

function registerChatEndpoints(app, { supabase, authenticateToken, getChatWs }) {
    let useLocalFallback = false;
    let supabaseChatReady = false;
    let usersCache = { data: null, expiresAt: 0 };
    let zonasCache = { map: new Map(), expiresAt: 0 };
    const convMembersCache = new Map();
    const directConvCache = new Map();

    function getDirectPairKey(uidA, uidB) {
        const a = String(uidA);
        const b = String(uidB);
        return a < b ? `${a}:${b}` : `${b}:${a}`;
    }

    async function checkSupabaseChatTables() {
        if (useLocalFallback || !supabase) return false;
        if (supabaseChatReady) return true;
        try {
            const { error } = await supabase.from('chat_conversations').select('id').limit(1);
            if (error && isMissingTableError(error)) {
                console.warn('[Chat] Supabase chat tables not found — using local JSON store at backend/data/internal-chat.json');
                useLocalFallback = true;
                return false;
            }
            if (!error) {
                supabaseChatReady = true;
                return true;
            }
            return false;
        } catch (_) {
            useLocalFallback = true;
            return false;
        }
    }

    async function getConversationMemberIds(convId) {
        const key = String(convId);
        if (convMembersCache.has(key)) {
            return convMembersCache.get(key);
        }
        let memberIds = [];
        if (await checkSupabaseChatTables()) {
            const { data } = await supabase
                .from('chat_members')
                .select('user_id')
                .eq('conversation_id', key);
            memberIds = (data || []).map((m) => String(m.user_id));
        } else {
            const store = readLocalStore();
            memberIds = store.members
                .filter((m) => String(m.conversation_id) === key)
                .map((m) => String(m.user_id));
        }
        if (memberIds.length > 0) {
            convMembersCache.set(key, memberIds);
        }
        return memberIds;
    }

    // Wire WS typing notifications to members of the conversation
    const attachTyping = () => {
        const wsServer = typeof getChatWs === 'function' ? getChatWs() : null;
        if (!wsServer || wsServer._chatTypingWired) return;
        wsServer._chatTypingWired = true;
        wsServer.setTypingHandler(async (senderId, senderName, msg) => {
            const convId = String(msg.conversationId || '');
            if (!convId) return;
            try {
                const memberIds = await getConversationMemberIds(convId);
                const recipients = memberIds.filter((uid) => uid !== String(senderId));
                wsServer.sendToUsers(recipients, {
                    type: 'chat:typing',
                    conversationId: convId,
                    userId: String(senderId),
                    userName: senderName,
                    isTyping: !!msg.isTyping
                });
            } catch (_) {}
        });
    };

    function isDeveloperRole(role) {
        const r = String(role || '').trim().toLowerCase();
        return r === 'developer' || r === 'moderator';
    }

    async function getDirectPartnerIdsForUser(myId) {
        const partnerIds = new Set();
        if (await checkSupabaseChatTables()) {
            const { data: myMemberships } = await supabase
                .from('chat_members')
                .select('conversation_id')
                .eq('user_id', myId);
            const myConvIds = (myMemberships || []).map((m) => m.conversation_id);
            if (myConvIds.length === 0) return partnerIds;

            const { data: directConvs } = await supabase
                .from('chat_conversations')
                .select('id')
                .in('id', myConvIds)
                .eq('type', 'direct');
            const directIds = (directConvs || []).map((c) => c.id);
            if (directIds.length === 0) return partnerIds;

            const { data: otherMembers } = await supabase
                .from('chat_members')
                .select('user_id')
                .in('conversation_id', directIds)
                .neq('user_id', myId);
            (otherMembers || []).forEach((m) => partnerIds.add(String(m.user_id)));
            return partnerIds;
        }

        const store = readLocalStore();
        const myConvIds = new Set(
            store.members.filter((m) => String(m.user_id) === myId).map((m) => String(m.conversation_id))
        );
        store.conversations
            .filter((c) => c.type === 'direct' && myConvIds.has(String(c.id)))
            .forEach((c) => {
                store.members
                    .filter((m) => String(m.conversation_id) === String(c.id) && String(m.user_id) !== myId)
                    .forEach((m) => partnerIds.add(String(m.user_id)));
            });
        return partnerIds;
    }

    // GET /api/chat/users — List all active users + online status & last_seen_at (cached 30s)
    app.get('/api/chat/users', authenticateToken, async (req, res) => {
        attachTyping();
        const myId = getAuthUserId(req);
        const myRole = String((req.user && req.user.role) || '').toLowerCase();
        try {
            let users = usersCache.data;
            if (!users || Date.now() > usersCache.expiresAt) {
                const { data, error } = await supabase
                    .from('users')
                    .select('id, name, username, email, role, zona_id, toko_id, avatar, is_active')
                    .neq('is_active', false)
                    .order('name', { ascending: true });

                if (error) throw error;
                users = data || [];
                usersCache = { data: users, expiresAt: Date.now() + 30000 };
            }

            if (Date.now() > zonasCache.expiresAt) {
                try {
                    const { data: zonas } = await supabase.from('zonas').select('id, nama');
                    const map = new Map();
                    (zonas || []).forEach((z) => map.set(String(z.id), z.nama));
                    zonasCache = { map, expiresAt: Date.now() + 60000 };
                } catch (_) {}
            }

            const wsServer = typeof getChatWs === 'function' ? getChatWs() : null;
            const onlineSet = new Set(wsServer ? wsServer.getOnlineUserIds() : []);

            let directPartnerIds = null;
            if (myRole === 'admin_zona') {
                directPartnerIds = await getDirectPartnerIdsForUser(myId);
            }

            const list = users
                .filter((u) => {
                    if (myRole === 'admin_zona' && isDeveloperRole(u.role)) {
                        return directPartnerIds.has(String(u.id));
                    }
                    return true;
                })
                .map((u) => {
                    const zonaName = u.zona_id
                        ? (zonasCache.map.get(String(u.zona_id)) || `Zona ${u.zona_id}`)
                        : null;
                    return {
                        id: String(u.id),
                        name: u.name || u.username || u.email || 'User',
                        username: u.username || '',
                        email: u.email || '',
                        role: u.role || 'user',
                        zona_id: u.zona_id || null,
                        zona_name: zonaName,
                        toko_id: u.toko_id || null,
                        avatar: u.avatar || null,
                        is_online: onlineSet.has(String(u.id)),
                        last_seen_at: wsServer ? wsServer.getLastSeen(u.id) : null
                    };
                });

            res.json({ users: list, currentUserId: myId, currentUserRole: myRole });
        } catch (err) {
            console.error('[Chat] GET /api/chat/users error:', err.message);
            res.status(500).json({ error: 'Gagal memuat daftar pengguna chat.' });
        }
    });

    // POST /api/profile/avatar — Upload cropped profile avatar (saved to disk + short URL in users.avatar)
    app.post('/api/profile/avatar', authenticateToken, async (req, res) => {
        const myId = getAuthUserId(req);
        if (!myId) {
            return res.status(401).json({ error: 'User tidak terautentikasi.' });
        }
        const rawAvatar = String((req.body && req.body.avatar) || '').trim();
        const match = /^data:image\/(jpeg|jpg|png);base64,([A-Za-z0-9+/=]+)$/i.exec(rawAvatar);
        if (!match) {
            return res.status(400).json({ error: 'Format foto hanya mendukung PNG atau JPG.' });
        }
        const buffer = Buffer.from(match[2], 'base64');
        if (buffer.length > 2 * 1024 * 1024) {
            return res.status(400).json({ error: 'Ukuran foto maksimal 2 MB.' });
        }

        try {
            const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
            const safeId = myId.replace(/[^a-zA-Z0-9_-]/g, '');
            if (!fs.existsSync(AVATARS_DIR)) fs.mkdirSync(AVATARS_DIR, { recursive: true });

            // Remove any previous avatar file for this user so old files don't pile up
            removeUserAvatarFiles(safeId);

            fs.writeFileSync(path.join(AVATARS_DIR, `${safeId}.${ext}`), buffer);

            const avatarUrl = `/api/profile/avatar/${safeId}?v=${Date.now()}`;
            const { error } = await supabase
                .from('users')
                .update({ avatar: avatarUrl })
                .eq('id', myId);
            if (error) throw error;

            // Invalidate chat users cache so everyone sees the new avatar immediately
            usersCache = { data: null, expiresAt: 0 };

            const wsServer = typeof getChatWs === 'function' ? getChatWs() : null;
            if (wsServer && wsServer.wss) {
                const payload = JSON.stringify({ type: 'user:avatar_updated', userId: myId, avatar: avatarUrl });
                wsServer.wss.clients.forEach((client) => {
                    if (client.readyState === 1) client.send(payload);
                });
            }

            res.json({ success: true, avatar: avatarUrl });
        } catch (err) {
            console.error('[Profile] POST /api/profile/avatar error:', err.message);
            res.status(500).json({ error: 'Gagal menyimpan foto profil.' });
        }
    });

    // GET /api/profile/avatar/:userId — Serve saved user avatar image
    app.get('/api/profile/avatar/:userId', (req, res) => {
        const safeId = String(req.params.userId || '').replace(/[^a-zA-Z0-9_-]/g, '');
        if (!safeId) return res.status(404).end();

        const candidates = [
            { ext: 'jpg', mime: 'image/jpeg' },
            { ext: 'png', mime: 'image/png' },
            { ext: 'webp', mime: 'image/webp' }
        ];
        for (const c of candidates) {
            const fp = path.join(AVATARS_DIR, `${safeId}.${c.ext}`);
            if (fs.existsSync(fp)) {
                res.setHeader('Content-Type', c.mime);
                res.setHeader('Cache-Control', 'public, max-age=86400');
                return res.sendFile(fp);
            }
        }
        res.status(404).end();
    });

    // DELETE /api/profile/avatar — Delete profile avatar and revert to default initials
    app.delete('/api/profile/avatar', authenticateToken, async (req, res) => {
        const myId = getAuthUserId(req);
        if (!myId) {
            return res.status(401).json({ error: 'User tidak terautentikasi.' });
        }
        try {
            const safeId = myId.replace(/[^a-zA-Z0-9_-]/g, '');
            removeUserAvatarFiles(safeId);

            const { error } = await supabase
                .from('users')
                .update({ avatar: null })
                .eq('id', myId);
            if (error) throw error;

            usersCache = { data: null, expiresAt: 0 };

            const wsServer = typeof getChatWs === 'function' ? getChatWs() : null;
            if (wsServer && wsServer.wss) {
                const payload = JSON.stringify({ type: 'user:avatar_updated', userId: myId, avatar: null });
                wsServer.wss.clients.forEach((client) => {
                    if (client.readyState === 1) client.send(payload);
                });
            }

            res.json({ success: true, avatar: null });
        } catch (err) {
            console.error('[Profile] DELETE /api/profile/avatar error:', err.message);
            res.status(500).json({ error: 'Gagal menghapus foto profil.' });
        }
    });

    // GET /api/chat/conversations — List conversations for current user
    app.get('/api/chat/conversations', authenticateToken, async (req, res) => {
        attachTyping();
        const myId = getAuthUserId(req);
        try {
            if (await checkSupabaseChatTables()) {
                const { data: myMemberships, error: mErr } = await supabase
                    .from('chat_members')
                    .select('conversation_id, last_read_at')
                    .eq('user_id', myId);
                if (mErr) throw mErr;

                const convIds = (myMemberships || []).map((m) => m.conversation_id);
                if (convIds.length === 0) return res.json({ conversations: [] });

                const lastReadMap = new Map(
                    (myMemberships || []).map((m) => [String(m.conversation_id), m.last_read_at])
                );

                const [{ data: convs, error: cErr }, { data: allMembers }, { data: recentMsgs }] = await Promise.all([
                    supabase
                        .from('chat_conversations')
                        .select('*')
                        .in('id', convIds)
                        .order('last_message_at', { ascending: false }),
                    supabase
                        .from('chat_members')
                        .select('conversation_id, user_id, last_read_at')
                        .in('conversation_id', convIds),
                    supabase
                        .from('chat_messages')
                        .select('*')
                        .in('conversation_id', convIds)
                        .order('created_at', { ascending: false })
                        .limit(300)
                ]);
                if (cErr) throw cErr;

                const result = (convs || []).map((c) => {
                    const cid = String(c.id);
                    const members = (allMembers || []).filter((m) => String(m.conversation_id) === cid);
                    const msgs = (recentMsgs || []).filter((m) => String(m.conversation_id) === cid);
                    const lastMsg = msgs[0] || null;
                    const myLastRead = lastReadMap.get(cid) ? new Date(lastReadMap.get(cid)).getTime() : 0;
                    const unreadCount = msgs.filter(
                        (m) => String(m.sender_id) !== myId && new Date(m.created_at).getTime() > myLastRead
                    ).length;

                    const memberIds = members.map((m) => String(m.user_id));
                    if (c.type === 'direct' && memberIds.length === 2) {
                        directConvCache.set(getDirectPairKey(memberIds[0], memberIds[1]), cid);
                        convMembersCache.set(cid, memberIds);
                    }

                    return {
                        id: cid,
                        type: c.type,
                        name: c.name || null,
                        last_message_at: c.last_message_at,
                        last_message: lastMsg,
                        unread_count: unreadCount,
                        member_ids: memberIds
                    };
                });

                return res.json({ conversations: result });
            }

            // Local JSON fallback
            const store = readLocalStore();
            const myMemberships = store.members.filter((m) => String(m.user_id) === myId);
            const convIds = new Set(myMemberships.map((m) => String(m.conversation_id)));
            const lastReadMap = new Map(myMemberships.map((m) => [String(m.conversation_id), m.last_read_at]));

            const result = store.conversations
                .filter((c) => convIds.has(String(c.id)))
                .sort((a, b) => new Date(b.last_message_at || b.created_at) - new Date(a.last_message_at || a.created_at))
                .map((c) => {
                    const cid = String(c.id);
                    const members = store.members.filter((m) => String(m.conversation_id) === cid);
                    const msgs = store.messages
                        .filter((m) => String(m.conversation_id) === cid)
                        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
                    const lastMsg = msgs[0] || null;
                    const myLastRead = lastReadMap.get(cid) ? new Date(lastReadMap.get(cid)).getTime() : 0;
                    const unreadCount = msgs.filter(
                        (m) => String(m.sender_id) !== myId && new Date(m.created_at).getTime() > myLastRead
                    ).length;

                    const memberIds = members.map((m) => String(m.user_id));
                    if (c.type === 'direct' && memberIds.length === 2) {
                        directConvCache.set(getDirectPairKey(memberIds[0], memberIds[1]), cid);
                        convMembersCache.set(cid, memberIds);
                    }

                    return {
                        id: cid,
                        type: c.type,
                        name: c.name || null,
                        last_message_at: c.last_message_at,
                        last_message: lastMsg,
                        unread_count: unreadCount,
                        member_ids: memberIds
                    };
                });

            res.json({ conversations: result });
        } catch (err) {
            console.error('[Chat] GET /api/chat/conversations error:', err.message);
            res.status(500).json({ error: 'Gagal memuat daftar percakapan.' });
        }
    });

    // POST /api/chat/conversations/direct — Get or create 1-on-1 conversation
    app.post('/api/chat/conversations/direct', authenticateToken, async (req, res) => {
        attachTyping();
        const myId = getAuthUserId(req);
        const targetId = String((req.body && req.body.targetUserId) || '');
        if (!targetId || targetId === myId) {
            return res.status(400).json({ error: 'Target user tidak valid.' });
        }

        const pairKey = getDirectPairKey(myId, targetId);
        const cachedConvId = directConvCache.get(pairKey);
        if (cachedConvId) {
            convMembersCache.set(cachedConvId, [myId, targetId]);
            return res.json({
                conversation: {
                    id: cachedConvId,
                    type: 'direct',
                    name: null,
                    member_ids: [myId, targetId]
                }
            });
        }

        try {
            if (await checkSupabaseChatTables()) {
                const { data: myConvs } = await supabase
                    .from('chat_members')
                    .select('conversation_id')
                    .eq('user_id', myId);
                const myConvIds = (myConvs || []).map((m) => m.conversation_id);

                if (myConvIds.length > 0) {
                    const { data: targetConvs } = await supabase
                        .from('chat_members')
                        .select('conversation_id')
                        .eq('user_id', targetId)
                        .in('conversation_id', myConvIds);

                    const sharedIds = (targetConvs || []).map((m) => m.conversation_id);
                    if (sharedIds.length > 0) {
                        const { data: directConv } = await supabase
                            .from('chat_conversations')
                            .select('*')
                            .in('id', sharedIds)
                            .eq('type', 'direct')
                            .limit(1)
                            .maybeSingle();

                        if (directConv) {
                            const cid = String(directConv.id);
                            directConvCache.set(pairKey, cid);
                            convMembersCache.set(cid, [myId, targetId]);
                            return res.json({
                                conversation: {
                                    id: cid,
                                    type: 'direct',
                                    name: null,
                                    member_ids: [myId, targetId]
                                }
                            });
                        }
                    }
                }

                // Admin Zona cannot initiate a new direct chat with a Developer
                if (String((req.user && req.user.role) || '').toLowerCase() === 'admin_zona') {
                    const { data: targetUser } = await supabase
                        .from('users')
                        .select('role')
                        .eq('id', targetId)
                        .maybeSingle();
                    if (targetUser && isDeveloperRole(targetUser.role)) {
                        return res.status(403).json({ error: 'Hanya Developer yang dapat memulai percakapan terlebih dahulu.' });
                    }
                }

                const { data: newConv, error: cErr } = await supabase
                    .from('chat_conversations')
                    .insert({ type: 'direct', created_by: myId })
                    .select()
                    .single();
                if (cErr) throw cErr;

                const nowIso = new Date().toISOString();
                await supabase.from('chat_members').insert([
                    { conversation_id: newConv.id, user_id: myId, last_read_at: nowIso },
                    { conversation_id: newConv.id, user_id: targetId, last_read_at: nowIso }
                ]);

                const cid = String(newConv.id);
                directConvCache.set(pairKey, cid);
                convMembersCache.set(cid, [myId, targetId]);

                return res.json({
                    conversation: {
                        id: cid,
                        type: 'direct',
                        name: null,
                        member_ids: [myId, targetId]
                    }
                });
            }

            // Local JSON fallback
            const store = readLocalStore();
            const myConvIds = new Set(store.members.filter((m) => String(m.user_id) === myId).map((m) => String(m.conversation_id)));
            const existing = store.conversations.find((c) => {
                if (c.type !== 'direct' || !myConvIds.has(String(c.id))) return false;
                const members = store.members.filter((m) => String(m.conversation_id) === String(c.id)).map((m) => String(m.user_id));
                return members.includes(myId) && members.includes(targetId);
            });

            if (existing) {
                return res.json({
                    conversation: {
                        id: String(existing.id),
                        type: 'direct',
                        name: null,
                        member_ids: [myId, targetId]
                    }
                });
            }

            // Admin Zona cannot initiate a new direct chat with a Developer
            if (String((req.user && req.user.role) || '').toLowerCase() === 'admin_zona') {
                const { data: targetUser } = await supabase
                    .from('users')
                    .select('role')
                    .eq('id', targetId)
                    .maybeSingle();
                if (targetUser && isDeveloperRole(targetUser.role)) {
                    return res.status(403).json({ error: 'Hanya Developer yang dapat memulai percakapan terlebih dahulu.' });
                }
            }

            const nowIso = new Date().toISOString();
            const convId = crypto.randomUUID();
            store.conversations.push({
                id: convId,
                type: 'direct',
                name: null,
                created_by: myId,
                last_message_at: nowIso,
                created_at: nowIso
            });
            store.members.push(
                { conversation_id: convId, user_id: myId, last_read_at: nowIso, joined_at: nowIso },
                { conversation_id: convId, user_id: targetId, last_read_at: nowIso, joined_at: nowIso }
            );
            writeLocalStore(store);

            res.json({
                conversation: {
                    id: convId,
                    type: 'direct',
                    name: null,
                    member_ids: [myId, targetId]
                }
            });
        } catch (err) {
            console.error('[Chat] POST /api/chat/conversations/direct error:', err.message);
            res.status(500).json({ error: 'Gagal membuka percakapan.' });
        }
    });

    // POST /api/chat/conversations/group — Create group chat
    app.post('/api/chat/conversations/group', authenticateToken, async (req, res) => {
        attachTyping();
        const myId = getAuthUserId(req);
        const name = String((req.body && req.body.name) || '').trim();
        const rawMembers = Array.isArray(req.body && req.body.memberIds) ? req.body.memberIds : [];
        const memberSet = new Set([myId, ...rawMembers.map((id) => String(id)).filter(Boolean)]);

        if (!name || name.length < 2) {
            return res.status(400).json({ error: 'Nama grup minimal 2 karakter.' });
        }
        if (memberSet.size < 2) {
            return res.status(400).json({ error: 'Pilih minimal 1 anggota lain.' });
        }

        const memberIds = Array.from(memberSet);
        const nowIso = new Date().toISOString();

        try {
            let convObj;
            if (await checkSupabaseChatTables()) {
                const { data: newConv, error: cErr } = await supabase
                    .from('chat_conversations')
                    .insert({ type: 'group', name, created_by: myId, last_message_at: nowIso })
                    .select()
                    .single();
                if (cErr) throw cErr;

                await supabase.from('chat_members').insert(
                    memberIds.map((uid) => ({
                        conversation_id: newConv.id,
                        user_id: uid,
                        last_read_at: nowIso
                    }))
                );

                convObj = {
                    id: String(newConv.id),
                    type: 'group',
                    name,
                    last_message_at: nowIso,
                    last_message: null,
                    unread_count: 0,
                    member_ids: memberIds
                };
            } else {
                const store = readLocalStore();
                const convId = crypto.randomUUID();
                store.conversations.push({
                    id: convId,
                    type: 'group',
                    name,
                    created_by: myId,
                    last_message_at: nowIso,
                    created_at: nowIso
                });
                memberIds.forEach((uid) => {
                    store.members.push({
                        conversation_id: convId,
                        user_id: uid,
                        last_read_at: nowIso,
                        joined_at: nowIso
                    });
                });
                writeLocalStore(store);

                convObj = {
                    id: convId,
                    type: 'group',
                    name,
                    last_message_at: nowIso,
                    last_message: null,
                    unread_count: 0,
                    member_ids: memberIds
                };
            }

            const wsServer = typeof getChatWs === 'function' ? getChatWs() : null;
            if (wsServer) {
                wsServer.sendToUsers(memberIds, {
                    type: 'chat:group_created',
                    conversation: convObj
                });
            }

            res.json({ conversation: convObj });
        } catch (err) {
            console.error('[Chat] POST /api/chat/conversations/group error:', err.message);
            res.status(500).json({ error: 'Gagal membuat grup chat.' });
        }
    });

    // GET /api/chat/conversations/:id/messages — Load messages
    app.get('/api/chat/conversations/:id/messages', authenticateToken, async (req, res) => {
        attachTyping();
        const myId = getAuthUserId(req);
        const convId = String(req.params.id);

        try {
            if (await checkSupabaseChatTables()) {
                const memberIds = await getConversationMemberIds(convId);
                if (!memberIds.includes(myId)) {
                    return res.status(403).json({ error: 'Anda bukan anggota percakapan ini.' });
                }

                const { data: messages, error: msgErr } = await supabase
                    .from('chat_messages')
                    .select('*')
                    .eq('conversation_id', convId)
                    .order('created_at', { ascending: true })
                    .limit(200);
                if (msgErr) throw msgErr;

                return res.json({ messages: messages || [] });
            }

            const store = readLocalStore();
            const isMember = store.members.some(
                (m) => String(m.conversation_id) === convId && String(m.user_id) === myId
            );
            if (!isMember) {
                return res.status(403).json({ error: 'Anda bukan anggota percakapan ini.' });
            }

            const messages = store.messages
                .filter((m) => String(m.conversation_id) === convId)
                .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
                .slice(-200);

            res.json({ messages });
        } catch (err) {
            console.error('[Chat] GET messages error:', err.message);
            res.status(500).json({ error: 'Gagal memuat pesan.' });
        }
    });

    async function saveAndBroadcastMessage(convId, myId, content) {
        const nowIso = new Date().toISOString();
        let newMessage;
        let memberIds = [];

        if (await checkSupabaseChatTables()) {
            memberIds = await getConversationMemberIds(convId);
            if (!memberIds.includes(myId)) {
                const err = new Error('Anda bukan anggota percakapan ini.');
                err.statusCode = 403;
                throw err;
            }

            const { data: inserted, error: insErr } = await supabase
                .from('chat_messages')
                .insert({
                    conversation_id: convId,
                    sender_id: myId,
                    content,
                    created_at: nowIso
                })
                .select()
                .single();
            if (insErr) throw insErr;

            newMessage = inserted;

            Promise.all([
                supabase.from('chat_conversations').update({ last_message_at: nowIso }).eq('id', convId),
                supabase.from('chat_members').update({ last_read_at: nowIso }).eq('conversation_id', convId).eq('user_id', myId)
            ]).catch(() => {});
        } else {
            const store = readLocalStore();
            memberIds = store.members
                .filter((m) => String(m.conversation_id) === convId)
                .map((m) => String(m.user_id));

            if (!memberIds.includes(myId)) {
                const err = new Error('Anda bukan anggota percakapan ini.');
                err.statusCode = 403;
                throw err;
            }

            newMessage = {
                id: crypto.randomUUID(),
                conversation_id: convId,
                sender_id: myId,
                content,
                created_at: nowIso
            };
            store.messages.push(newMessage);

            const conv = store.conversations.find((c) => String(c.id) === convId);
            if (conv) conv.last_message_at = nowIso;

            const mem = store.members.find(
                (m) => String(m.conversation_id) === convId && String(m.user_id) === myId
            );
            if (mem) mem.last_read_at = nowIso;

            writeLocalStore(store);
        }

        const wsServer = typeof getChatWs === 'function' ? getChatWs() : null;
        if (wsServer) {
            wsServer.sendToUsers(memberIds, {
                type: 'chat:message',
                conversationId: convId,
                message: newMessage
            });
        }

        return newMessage;
    }

    // POST /api/chat/conversations/:id/messages — Send message + broadcast realtime
    app.post('/api/chat/conversations/:id/messages', authenticateToken, async (req, res) => {
        attachTyping();
        const myId = getAuthUserId(req);
        const convId = String(req.params.id);
        const content = String((req.body && req.body.content) || '').trim();

        if (!content) {
            return res.status(400).json({ error: 'Pesan tidak boleh kosong.' });
        }
        if (content.length > 4000) {
            return res.status(400).json({ error: 'Pesan maksimal 4000 karakter.' });
        }

        try {
            const newMessage = await saveAndBroadcastMessage(convId, myId, content);
            res.json({ message: newMessage });
        } catch (err) {
            console.error('[Chat] POST message error:', err.message);
            res.status(err.statusCode || 500).json({ error: err.statusCode === 403 ? err.message : 'Gagal mengirim pesan.' });
        }
    });

    // POST /api/chat/conversations/:id/upload-image — Upload PNG/JPG image (max 50MB) & send as message
    app.post('/api/chat/conversations/:id/upload-image', authenticateToken, (req, res) => {
        attachTyping();
        chatImageUpload.single('image')(req, res, async (uploadErr) => {
            if (uploadErr) {
                if (uploadErr.code === 'LIMIT_FILE_SIZE') {
                    return res.status(400).json({ error: 'Ukuran foto maksimal 50 MB.' });
                }
                if (uploadErr.message === 'INVALID_IMAGE_FORMAT') {
                    return res.status(400).json({ error: 'Format foto hanya mendukung PNG atau JPG.' });
                }
                return res.status(400).json({ error: 'Gagal memproses file foto.' });
            }

            if (!req.file || !req.file.buffer) {
                return res.status(400).json({ error: 'Pilih file foto PNG atau JPG terlebih dahulu.' });
            }

            const realExt = detectImageExtFromMagic(req.file.buffer);
            if (!realExt) {
                return res.status(400).json({ error: 'File tidak valid. Hanya foto PNG atau JPG yang diperbolehkan.' });
            }

            const myId = getAuthUserId(req);
            const convId = String(req.params.id);
            const caption = String((req.body && req.body.caption) || '').trim().slice(0, 1000);

            try {
                if (!fs.existsSync(CHAT_ATTACHMENTS_DIR)) {
                    fs.mkdirSync(CHAT_ATTACHMENTS_DIR, { recursive: true });
                }
                const filename = `${crypto.randomUUID()}.${realExt}`;
                fs.writeFileSync(path.join(CHAT_ATTACHMENTS_DIR, filename), req.file.buffer);

                const imageUrl = `/api/chat/attachments/${filename}`;
                const content = caption ? `[[CHAT_IMAGE:${imageUrl}]]\n${caption}` : `[[CHAT_IMAGE:${imageUrl}]]`;
                const newMessage = await saveAndBroadcastMessage(convId, myId, content);
                res.json({ message: newMessage });
            } catch (err) {
                console.error('[Chat] POST upload-image error:', err.message);
                res.status(err.statusCode || 500).json({ error: err.statusCode === 403 ? err.message : 'Gagal mengirim foto.' });
            }
        });
    });

    // GET /api/chat/attachments/:filename — Serve chat image attachment
    app.get('/api/chat/attachments/:filename', (req, res) => {
        const filename = String(req.params.filename || '');
        if (!/^[a-f0-9-]+\.(png|jpg)$/i.test(filename)) {
            return res.status(404).end();
        }
        const fp = path.join(CHAT_ATTACHMENTS_DIR, filename);
        if (!fs.existsSync(fp)) {
            return res.status(404).end();
        }
        res.setHeader('Content-Type', filename.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.sendFile(fp);
    });

    // POST /api/chat/conversations/:id/read — Mark conversation as read
    app.post('/api/chat/conversations/:id/read', authenticateToken, async (req, res) => {
        const myId = getAuthUserId(req);
        const convId = String(req.params.id);
        const nowIso = new Date().toISOString();

        try {
            let memberIds = [];
            if (await checkSupabaseChatTables()) {
                await supabase
                    .from('chat_members')
                    .update({ last_read_at: nowIso })
                    .eq('conversation_id', convId)
                    .eq('user_id', myId);

                const { data: members } = await supabase
                    .from('chat_members')
                    .select('user_id')
                    .eq('conversation_id', convId);
                memberIds = (members || []).map((m) => String(m.user_id));
            } else {
                const store = readLocalStore();
                const mem = store.members.find(
                    (m) => String(m.conversation_id) === convId && String(m.user_id) === myId
                );
                if (mem) {
                    mem.last_read_at = nowIso;
                    writeLocalStore(store);
                }
                memberIds = store.members
                    .filter((m) => String(m.conversation_id) === convId)
                    .map((m) => String(m.user_id));
            }

            const wsServer = typeof getChatWs === 'function' ? getChatWs() : null;
            if (wsServer) {
                wsServer.sendToUsers(
                    memberIds.filter((uid) => uid !== myId),
                    { type: 'chat:read', conversationId: convId, userId: myId, readAt: nowIso }
                );
            }

            res.json({ success: true, readAt: nowIso });
        } catch (err) {
            res.status(500).json({ error: 'Gagal menandai pesan terbaca.' });
        }
    });

    function parseTaggedContent(rawContent) {
        let raw = String(rawContent || '');
        if (raw === '[[DELETED]]') {
            return { deleted: true, edited: false, reactions: {}, replyTag: '', imageTag: '', text: '' };
        }
        let edited = false;
        let reactions = {};
        let replyTag = '';
        let imageTag = '';

        let matched = true;
        while (matched) {
            matched = false;
            if (raw.startsWith('[[EDITED]]\n') || raw === '[[EDITED]]') {
                edited = true;
                raw = raw.startsWith('[[EDITED]]\n') ? raw.slice(11) : '';
                matched = true;
            } else {
                const reactMatch = /^\[\[REACT:(\{[^\n]*\})\]\]\n?([\s\S]*)$/.exec(raw);
                if (reactMatch) {
                    try { reactions = JSON.parse(reactMatch[1]) || {}; } catch (_) { reactions = {}; }
                    raw = reactMatch[2] || '';
                    matched = true;
                    continue;
                }
                const replyMatch = /^(\[\[REPLY:\{[^\n]*\}\]\])\n?([\s\S]*)$/.exec(raw);
                if (replyMatch) {
                    replyTag = replyMatch[1];
                    raw = replyMatch[2] || '';
                    matched = true;
                    continue;
                }
                const imgMatch = /^(\[\[CHAT_IMAGE:[^\]]+\]\])\n?([\s\S]*)$/.exec(raw);
                if (imgMatch) {
                    imageTag = imgMatch[1];
                    raw = imgMatch[2] || '';
                    matched = true;
                    continue;
                }
            }
        }
        return { deleted: false, edited, reactions, replyTag, imageTag, text: raw };
    }

    function buildTaggedContent(parts) {
        if (parts.deleted) return '[[DELETED]]';
        const headers = [];
        if (parts.edited) headers.push('[[EDITED]]');
        if (parts.reactions && Object.keys(parts.reactions).length > 0) {
            headers.push(`[[REACT:${JSON.stringify(parts.reactions)}]]`);
        }
        if (parts.replyTag) headers.push(parts.replyTag);
        if (parts.imageTag) headers.push(parts.imageTag);
        if (headers.length === 0) return parts.text || '';
        return parts.text ? `${headers.join('\n')}\n${parts.text}` : headers.join('\n');
    }

    async function loadAndCheckMessage(convId, msgId, myId) {
        let memberIds = [];
        let msg = null;
        if (await checkSupabaseChatTables()) {
            memberIds = await getConversationMemberIds(convId);
            if (!memberIds.includes(myId)) {
                const err = new Error('Anda bukan anggota percakapan ini.');
                err.statusCode = 403;
                throw err;
            }
            const { data, error } = await supabase
                .from('chat_messages')
                .select('*')
                .eq('id', msgId)
                .eq('conversation_id', convId)
                .maybeSingle();
            if (error || !data) {
                const err = new Error('Pesan tidak ditemukan.');
                err.statusCode = 404;
                throw err;
            }
            msg = data;
        } else {
            const store = readLocalStore();
            memberIds = store.members
                .filter((m) => String(m.conversation_id) === convId)
                .map((m) => String(m.user_id));
            if (!memberIds.includes(myId)) {
                const err = new Error('Anda bukan anggota percakapan ini.');
                err.statusCode = 403;
                throw err;
            }
            msg = store.messages.find((m) => String(m.id) === msgId && String(m.conversation_id) === convId) || null;
            if (!msg) {
                const err = new Error('Pesan tidak ditemukan.');
                err.statusCode = 404;
                throw err;
            }
        }
        return { msg, memberIds };
    }

    async function updateAndBroadcastMessage(convId, msgId, newContent, memberIds) {
        let updatedMsg = null;
        if (await checkSupabaseChatTables()) {
            const { data, error } = await supabase
                .from('chat_messages')
                .update({ content: newContent })
                .eq('id', msgId)
                .eq('conversation_id', convId)
                .select()
                .single();
            if (error) throw error;
            updatedMsg = data;
        } else {
            const store = readLocalStore();
            const target = store.messages.find((m) => String(m.id) === msgId && String(m.conversation_id) === convId);
            if (target) {
                target.content = newContent;
                writeLocalStore(store);
                updatedMsg = target;
            }
        }
        const wsServer = typeof getChatWs === 'function' ? getChatWs() : null;
        if (wsServer && updatedMsg) {
            wsServer.sendToUsers(memberIds, {
                type: 'chat:message_updated',
                conversationId: convId,
                message: updatedMsg
            });
        }
        return updatedMsg;
    }

    // PATCH /api/chat/conversations/:id/messages/:msgId — Edit pesan sendiri
    app.patch('/api/chat/conversations/:id/messages/:msgId', authenticateToken, async (req, res) => {
        const myId = getAuthUserId(req);
        const convId = String(req.params.id);
        const msgId = String(req.params.msgId);
        const newText = String((req.body && req.body.content) || '').trim();
        if (!newText) return res.status(400).json({ error: 'Pesan tidak boleh kosong.' });
        if (newText.length > 4000) return res.status(400).json({ error: 'Pesan maksimal 4000 karakter.' });

        try {
            const { msg, memberIds } = await loadAndCheckMessage(convId, msgId, myId);
            if (String(msg.sender_id) !== myId) {
                return res.status(403).json({ error: 'Hanya pengirim yang dapat mengedit pesan.' });
            }
            const parsed = parseTaggedContent(msg.content);
            if (parsed.deleted) {
                return res.status(400).json({ error: 'Pesan yang sudah ditarik tidak dapat diedit.' });
            }
            parsed.edited = true;
            parsed.text = newText;
            const updatedMsg = await updateAndBroadcastMessage(convId, msgId, buildTaggedContent(parsed), memberIds);
            res.json({ message: updatedMsg });
        } catch (err) {
            res.status(err.statusCode || 500).json({ error: err.message || 'Gagal mengedit pesan.' });
        }
    });

    // DELETE /api/chat/conversations/:id/messages/:msgId — Tarik / hapus pesan sendiri
    app.delete('/api/chat/conversations/:id/messages/:msgId', authenticateToken, async (req, res) => {
        const myId = getAuthUserId(req);
        const convId = String(req.params.id);
        const msgId = String(req.params.msgId);

        try {
            const { msg, memberIds } = await loadAndCheckMessage(convId, msgId, myId);
            if (String(msg.sender_id) !== myId) {
                return res.status(403).json({ error: 'Hanya pengirim yang dapat menarik pesan.' });
            }
            const updatedMsg = await updateAndBroadcastMessage(convId, msgId, '[[DELETED]]', memberIds);
            res.json({ message: updatedMsg });
        } catch (err) {
            res.status(err.statusCode || 500).json({ error: err.message || 'Gagal menarik pesan.' });
        }
    });

    // POST /api/chat/conversations/:id/messages/:msgId/react — Toggle reaksi emoji cepat
    app.post('/api/chat/conversations/:id/messages/:msgId/react', authenticateToken, async (req, res) => {
        const myId = getAuthUserId(req);
        const convId = String(req.params.id);
        const msgId = String(req.params.msgId);
        const emoji = String((req.body && req.body.emoji) || '').trim();
        const allowed = new Set(['👍', '✅', '🙏', '❤️', '😂']);
        if (!allowed.has(emoji)) {
            return res.status(400).json({ error: 'Reaksi emoji tidak valid.' });
        }

        try {
            const { msg, memberIds } = await loadAndCheckMessage(convId, msgId, myId);
            const parsed = parseTaggedContent(msg.content);
            if (parsed.deleted) {
                return res.status(400).json({ error: 'Tidak bisa bereaksi pada pesan yang telah ditarik.' });
            }
            const reactions = parsed.reactions || {};
            const list = Array.isArray(reactions[emoji]) ? reactions[emoji].map(String) : [];
            const idx = list.indexOf(myId);
            if (idx >= 0) list.splice(idx, 1);
            else list.push(myId);
            if (list.length > 0) reactions[emoji] = list;
            else delete reactions[emoji];
            parsed.reactions = reactions;

            const updatedMsg = await updateAndBroadcastMessage(convId, msgId, buildTaggedContent(parsed), memberIds);
            res.json({ message: updatedMsg });
        } catch (err) {
            res.status(err.statusCode || 500).json({ error: err.message || 'Gagal memberi reaksi.' });
        }
    });
}

module.exports = registerChatEndpoints;
