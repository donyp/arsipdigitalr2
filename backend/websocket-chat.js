/**
 * WebSocket Server for Realtime Internal Chat
 * Path: /ws/chat
 */

const WebSocket = require('ws');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');

const PRESENCE_FILE = path.join(__dirname, 'data', 'chat-presence.json');

class ChatWebSocketServer {
    constructor(httpServer, jwtSecret, options = {}) {
        this.wss = options.noServer
            ? new WebSocket.Server({ noServer: true })
            : new WebSocket.Server({
                server: httpServer,
                path: '/ws/chat'
            });
        this.jwtSecret = jwtSecret;
        // Map<userId, Set<WebSocket>>
        this.userSockets = new Map();
        // Map<userId, isoTimestamp>
        this.lastSeenMap = new Map();
        this.onTypingCallback = null;

        this.loadLastSeen();
        this.setupListeners();
    }

    loadLastSeen() {
        try {
            if (fs.existsSync(PRESENCE_FILE)) {
                const raw = JSON.parse(fs.readFileSync(PRESENCE_FILE, 'utf8'));
                if (raw && typeof raw === 'object') {
                    Object.entries(raw).forEach(([k, v]) => {
                        if (v) this.lastSeenMap.set(String(k), String(v));
                    });
                }
            }
        } catch (_) {}
    }

    saveLastSeen() {
        try {
            const dir = path.dirname(PRESENCE_FILE);
            if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(PRESENCE_FILE, JSON.stringify(this.getLastSeenObject(), null, 2));
        } catch (_) {}
    }

    getLastSeen(userId) {
        return this.lastSeenMap.get(String(userId)) || null;
    }

    getLastSeenObject() {
        const obj = {};
        this.lastSeenMap.forEach((v, k) => { obj[k] = v; });
        return obj;
    }

    setTypingHandler(fn) {
        this.onTypingCallback = fn;
    }

    extractToken(req) {
        try {
            const url = new URL(req.url, 'http://localhost');
            const qToken = url.searchParams.get('token');
            if (qToken) return qToken;
        } catch (_) {}
        const auth = req.headers['authorization'];
        if (auth && auth.startsWith('Bearer ')) return auth.slice(7);
        return null;
    }

    setupListeners() {
        this.wss.on('connection', (ws, req) => {
            const token = this.extractToken(req);
            if (!token) {
                ws.close(1008, 'Unauthorized');
                return;
            }

            let decoded;
            try {
                decoded = jwt.verify(token, this.jwtSecret);
            } catch (_) {
                ws.close(1008, 'Invalid token');
                return;
            }

            const userId = String(decoded.id || decoded.userId || '');
            if (!userId) {
                ws.close(1008, 'Invalid user');
                return;
            }

            ws.userId = userId;
            ws.userName = decoded.name || decoded.username || decoded.email || 'User';
            ws.userRole = String(decoded.role || '').trim().toLowerCase();
            ws.isAlive = true;
            ws.on('pong', () => { ws.isAlive = true; });

            if (!this.userSockets.has(userId)) {
                this.userSockets.set(userId, new Set());
            }
            this.userSockets.get(userId).add(ws);
            this.lastSeenMap.set(userId, new Date().toISOString());

            // Send initial presence snapshot to newly connected client and broadcast presence
            this.sendPresenceToAll();

            ws.on('message', (raw) => {
                try {
                    const msg = JSON.parse(raw.toString());
                    if (msg && msg.type === 'ping') {
                        if (ws.readyState === WebSocket.OPEN) {
                            ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
                        }
                        return;
                    }
                    if (msg && msg.type === 'chat:typing' && this.onTypingCallback) {
                        this.onTypingCallback(userId, ws.userName, msg);
                    }
                } catch (_) {}
            });

            ws.on('close', () => {
                const set = this.userSockets.get(userId);
                if (set) {
                    set.delete(ws);
                    if (set.size === 0) {
                        this.userSockets.delete(userId);
                        this.lastSeenMap.set(userId, new Date().toISOString());
                        this.saveLastSeen();
                    }
                }
                this.sendPresenceToAll();
            });

            ws.on('error', () => {
                const set = this.userSockets.get(userId);
                if (set) {
                    set.delete(ws);
                    if (set.size === 0) this.userSockets.delete(userId);
                }
            });
        });

        // Heartbeat every 15s with dead-socket termination for instant offline detection
        this.heartbeatInterval = setInterval(() => {
            let changed = false;
            this.wss.clients.forEach((ws) => {
                if (ws.isAlive === false) {
                    const uid = ws.userId;
                    if (uid && this.userSockets.has(uid)) {
                        const set = this.userSockets.get(uid);
                        set.delete(ws);
                        if (set.size === 0) {
                            this.userSockets.delete(uid);
                            this.lastSeenMap.set(uid, new Date().toISOString());
                            changed = true;
                        }
                    }
                    return ws.terminate();
                }
                ws.isAlive = false;
                if (ws.readyState === WebSocket.OPEN) {
                    ws.ping();
                }
            });
            if (changed) {
                this.saveLastSeen();
                this.sendPresenceToAll();
            }
        }, 15000);
    }

    disconnectUser(userId) {
        const uid = String(userId || '');
        if (!uid) return;
        const set = this.userSockets.get(uid);
        if (set) {
            set.forEach((ws) => {
                try { ws.close(1000, 'Logout'); } catch (_) { try { ws.terminate(); } catch (__) {} }
            });
            this.userSockets.delete(uid);
        }
        this.lastSeenMap.set(uid, new Date().toISOString());
        this.saveLastSeen();
        this.sendPresenceToAll();
    }

    getOnlineUserIds() {
        return Array.from(this.userSockets.keys());
    }

    sendPresenceToAll() {
        const payload = JSON.stringify({
            type: 'presence',
            userIds: this.getOnlineUserIds(),
            lastSeen: this.getLastSeenObject()
        });
        this.wss.clients.forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
                client.send(payload);
            }
        });
    }

    sendToUsers(userIds, data) {
        if (!Array.isArray(userIds) || userIds.length === 0) return;
        const payload = JSON.stringify(data);
        const sent = new Set();
        userIds.forEach((uid) => {
            const idStr = String(uid);
            if (sent.has(idStr)) return;
            sent.add(idStr);
            const sockets = this.userSockets.get(idStr);
            if (!sockets) return;
            sockets.forEach((ws) => {
                if (ws.readyState === WebSocket.OPEN) {
                    ws.send(payload);
                }
            });
        });
    }

    broadcastMaintenanceForceLogout(reason = 'System Maintenance') {
        const payload = JSON.stringify({
            type: 'maintenance_force_logout',
            reason
        });
        this.wss.clients.forEach((client) => {
            const role = String(client.userRole || '').trim().toLowerCase();
            if (role === 'developer' || role === 'moderator') return;
            if (client.readyState === WebSocket.OPEN) {
                try { client.send(payload); } catch (_) {}
                try { setTimeout(() => client.close(4001, 'Maintenance Mode'), 150); } catch (_) {}
            }
        });
    }
}

module.exports = ChatWebSocketServer;
