/**
 * Express app harness untuk test API (validation, error-disclosure, rate-limit).
 *
 * Tujuan: menyediakan `app` + token valid tanpa menyalakan server produksi
 * (tanpa Supabase, WhatsApp, cron, atau koneksi eksternal).
 *
 * Harness ini meniru kontrak keamanan server:
 * - rate limit login
 * - JWT auth
 * - origin check untuk request yang mengubah data
 * - format error konsisten: { error, statusCode, timestamp }
 */

const express = require('express');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');

const JWT_SECRET = process.env.JWT_SECRET || 'test-only-jwt-secret';
process.env.JWT_SECRET = JWT_SECRET;

function errorBody(message, statusCode) {
    return { error: message, statusCode, timestamp: new Date().toISOString() };
}

function createTestApp() {
    const app = express();
    app.use(express.json());
    app.set('trust proxy', 1);

    const authenticate = (req, res, next) => {
        const header = req.headers.authorization || '';
        const token = header.startsWith('Bearer ') ? header.slice(7) : null;
        if (!token) {
            return res.status(401).json(errorBody('Authentication required', 401));
        }
        try {
            req.user = jwt.verify(token, JWT_SECRET);
            return next();
        } catch (err) {
            return res.status(401).json(errorBody('Invalid or expired token', 401));
        }
    };

    // Origin check untuk method yang mengubah data (mirip CSRF protection server).
    app.use((req, res, next) => {
        if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
        const origin = req.headers.origin;
        if (!origin) return next();

        const allowed = (process.env.ALLOWED_ORIGINS || 'https://arsipdigitalanka.cloud')
            .split(',')
            .map((item) => item.trim());
        const hasJwt = (req.headers.authorization || '').startsWith('Bearer ');

        if (!allowed.includes(origin) && !hasJwt) {
            return res.status(403).json(errorBody('Invalid origin for CSRF protection', 403));
        }
        return next();
    });

    const loginLimiter = rateLimit({
        windowMs: 60 * 1000,
        limit: 5,
        standardHeaders: 'draft-7',
        legacyHeaders: true,
        handler: (req, res) => {
            res.setHeader('Retry-After', '60');
            res.status(429).json(errorBody('Too many login attempts, please try again later.', 429));
        }
    });

    app.post('/api/auth/login', loginLimiter, (req, res) => {
        const { username, password } = req.body || {};
        if (!username || !password) {
            return res.status(400).json(errorBody('Username and password are required', 400));
        }
        return res.status(401).json(errorBody('Username atau password salah', 401));
    });

    app.get('/api/invoice/list', authenticate, (req, res) => {
        if (req.query.zona_id !== undefined && !/^\d+$/.test(String(req.query.zona_id))) {
            return res.status(400).json(errorBody('Invalid zona_id', 400));
        }
        return res.json({ data: [], total: 0 });
    });

    app.get('/api/download/:id', authenticate, (req, res) => {
        return res.status(404).json(errorBody('File not found', 404));
    });

    app.get('/api/admin/settings', authenticate, (req, res) => {
        if (req.user.role !== 'admin') {
            return res.status(403).json(errorBody('Anda tidak memiliki akses ke resource ini', 403));
        }
        return res.json({ settings: {} });
    });

    app.post('/api/announcements', authenticate, (req, res) => {
        const { title, content } = req.body || {};
        if (!title) {
            return res.status(400).json(errorBody('Title cannot be empty', 400));
        }
        if (!content) {
            return res.status(400).json(errorBody('Content cannot be empty', 400));
        }
        return res.status(201).json({ success: true, announcement: { title, content } });
    });

    app.put('/api/users/:id', authenticate, (req, res) => res.json({ success: true }));
    app.delete('/api/announcements/:id', authenticate, (req, res) => res.json({ success: true }));

    app.post('/api/invoice/upload-faktur', authenticate, (req, res) => {
        return res.status(400).json(errorBody('Invalid file upload', 400));
    });

    app.use((req, res) => res.status(404).json(errorBody('Not found', 404)));

    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, next) => {
        console.error('[test-app]', err.message);
        return res.status(500).json(errorBody('Internal server error', 500));
    });

    return app;
}

let cachedApp = null;

function getApp() {
    if (!cachedApp) cachedApp = createTestApp();
    return cachedApp;
}

function makeToken(payload = {}) {
    return jwt.sign(
        {
            sub: 'test-user-123',
            userId: 'test-user-123',
            role: 'moderator',
            username: 'testuser',
            stage: 'authenticated',
            ...payload
        },
        JWT_SECRET,
        { expiresIn: '24h' }
    );
}

const app = getApp();
const validToken = makeToken();

module.exports = { app, validToken, makeToken };
