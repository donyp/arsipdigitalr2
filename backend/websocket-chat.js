/**
 * WebSocket Server for Realtime Internal Chat
 * Path: /ws/chat
 */

const WebSocket = require('ws');
const jwt = require('jsonwebtoken');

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
        this.onTypingCallback = null;

        this.setupListeners();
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

            if (!this.userSockets.has(userId)) {
                this.userSockets.set(userId, new Set());
            }
            this.userSockets.get(userId).add(ws);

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

        // Heartbeat every 30s
        this.heartbeatInterval = setInterval(() => {
            this.wss.clients.forEach((ws) => {
                if (ws.readyState === WebSocket.OPEN) {
                    ws.ping();
                }
            });
        }, 30000);
    }

    getOnlineUserIds() {
        return Array.from(this.userSockets.keys());
    }

    sendPresenceToAll() {
        const payload = JSON.stringify({
            type: 'presence',
            userIds: this.getOnlineUserIds()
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
}

module.exports = ChatWebSocketServer;
