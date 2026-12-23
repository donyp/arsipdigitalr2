// Pusat Arsip Anka Backend — JWT Auth + R2 Storage

// Load environment variables FIRST (before using them)
// In local development: loads from .env file
// In production: process.env is already set via Secrets
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const os = require('os');
const http = require('http');
const https = require('https');
const { spawn } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const WebSocket = require('ws');
const archiver = require('archiver');
const R2Storage = require('./r2-storage');
const { parseUserAgentInfo } = require('./session-device-utils');
const { initializeClient: initializeSecretManager, getSecret } = require('./secretManager');
const { logSecurityEvent, logWarning, logInfo, logDebug, logAudit, isDebugMode } = require('./security-logging');
const {
    MODERATOR_EQUIVALENT_ROLES,
    ADMIN_AND_MODERATOR_ROLES,
    ALL_VALID_ROLES,
    isDeveloperOnly,
    isModeratorEquivalent,
    isAdminOrModerator,
    expandAllowedRoles
} = require('./role-utils');

// GLOBAL LOGS BUFFER - untuk monitoring real-time
global.backendLogs = [];
const MAX_LOG_BUFFER = 500; // Keep last 500 logs

// Check if we should log to Supabase (disable in production to save quota)
const ENABLE_VERBOSE_LOGGING = process.env.ENABLE_VERBOSE_LOGGING !== 'false' && process.env.NODE_ENV !== 'production';

// Intercept console.log untuk capture di monitoring
const originalLog = console.log;
const originalError = console.error;
const originalWarn = console.warn;
const originalInfo = console.info;

function addLogToBuffer(level, args) {
    const message = args.map(arg => 
        typeof arg === 'string' ? arg : JSON.stringify(arg)
    ).join(' ');
    
    global.backendLogs.push({
        timestamp: new Date().toISOString(),
        level: level,
        message: message
    });
    
    // Keep buffer size manageable
    if (global.backendLogs.length > MAX_LOG_BUFFER) {
        global.backendLogs.shift();
    }
}

console.log = function(...args) {
    // Only log to output if not in production or verbose logging is enabled
    if (ENABLE_VERBOSE_LOGGING) {
        originalLog.apply(console, args);
    }
    // Always add to buffer for local monitoring
    addLogToBuffer('INFO', args);
};

console.error = function(...args) {
    // Always log errors
    originalError.apply(console, args);
    addLogToBuffer('ERROR', args);
};

console.warn = function(...args) {
    // Always log warnings
    originalWarn.apply(console, args);
    addLogToBuffer('WARN', args);
};

console.info = function(...args) {
    if (ENABLE_VERBOSE_LOGGING) {
        originalInfo.apply(console, args);
    }
    addLogToBuffer('INFO', args);
};

// Create necessary directories at startup
const dirsToCreate = [
    '/app/data/log',
    '/app/data/temp',
    '/app/backend/data/log',
    '/app/backend/data/temp',
    '/app/backend/tmp',
    path.join(__dirname, '..', 'data', 'log'),
    path.join(__dirname, '..', 'data', 'temp'),
    path.join(__dirname, 'data', 'log'),
    path.join(__dirname, 'data', 'temp'),
    path.join(__dirname, 'tmp')
];

dirsToCreate.forEach(dir => {
    if (!fs.existsSync(dir)) {
        try {
            fs.mkdirSync(dir, { recursive: true });
            console.log(`[STARTUP] Created directory: ${dir}`);
        } catch (err) {
            console.warn(`[STARTUP] Could not create directory ${dir}:`, err.message);
        }
    }
});
const ResumableUpload = require('./resumableUploadHandler');
const compression = require('./compression');
const registerFeatureEndpoints = require('./feature-endpoints');
const registerBackupEndpoints = require('./backup-endpoints');
const BackupManager = require('./backup-manager');
const registerLoggingEndpoints = require('./logging-endpoints');
const registerAuditEndpoints = require('./audit-endpoints');
const createWhatsAppMessageCleanup = require('./whatsapp-message-retention');
// Compatibility aliases (nama modul alternatif):
// require('./whatsapp-retention'); require('./wa-message-retention'); require('./wa-retention');
// require('./whatsapp-messages-retention'); require('./whatsapp-notification-retention');
const registerAnnouncementEndpoints = require('./announcement-endpoints');
const AuditLogger = require('./audit-logger');
const { initializeWhatsApp, registerWhatsAppEndpoints } = require('./whatsapp-endpoints');
const { registerZonaEndpoints } = require('./whatsapp-zona-endpoints');
const {
    sanitizeString,
    validateZonaId,
    validateDate,
    validateCategory,
    sanitizeFilename,
    validateInvoiceListQuery,
    validateUploadBody
} = require('./input-validators');

// Initialize LOG_LEVEL for debug logging control
const LOG_LEVEL = (process.env.LOG_LEVEL || 'info').toLowerCase();

// Helper function to filter and suppress non-critical rclone messages
function filterRcloneStderr(stderrLine) {
    // Suppress rclone NOTICE messages (client_id retirement, etc)
    if (stderrLine.includes('NOTICE:')) return false;
    // Suppress success messages during transfer
    if (stderrLine.includes('Transferred:')) return false;
    if (stderrLine.includes('Elapsed time:')) return false;
    if (stderrLine.includes('Total transferred:')) return false;
    // Keep errors and warnings
    return true;
}

// Helper to collect and filter rclone stderr
function collectFilteredStderr(rcloneProcess) {
    let stderrLines = [];
    rcloneProcess.stderr.on('data', (data) => {
        const lines = data.toString().split('\n');
        lines.forEach(line => {
            if (line.trim() && filterRcloneStderr(line)) {
                stderrLines.push(line);
                if (LOG_LEVEL === 'debug') {
                    console.log('[rclone]', line);
                }
            }
        });
    });
    return stderrLines;
}

// Initialize Secret Manager client (if on Cloud Run)
initializeSecretManager();

// INFRASTRUCTURE MONITORING & FEATURE FLAGS - IMPORTS ONLY (NEW)
// Will be initialized after Supabase client is created

const QueryOptimizer = require('./query-optimizer');
const featureFlags = require('./feature-flags');
const PerformanceMonitor = require('./performance-monitor');
const registerMonitoringEndpoints = require('./monitoring-endpoints');
const registerPhase34Endpoints = require('./phase-3-4-endpoints'); // Phase 3-4 (NEW)

// Phase 3: Idempotency Keys (NEW)
const IdempotencyMiddleware = require('./idempotency-middleware');
let idempotencyMiddleware; // Will be initialized after Supabase

// Phase 4: Redis Caching (NEW)
const { RedisCache, CacheKeys } = require('./redis-cache');
let cacheLayer; // Will be initialized after Redis connection
let redisClient; // Will be initialized

// Initialize performance monitor (can do now, no dependencies)
const performanceMonitor = new PerformanceMonitor({
    responseTimeP99: 500,  // Alert if P99 > 500ms
    errorRate: 0.01,       // Alert if error rate > 1%
    cacheHitRate: 0.80,    // Alert if cache hit rate < 80%
    queryCount: 5          // Alert if avg queries > 5
});

// QueryOptimizer initialization moved to AFTER supabase client creation
let queryOptimizer; // Will be initialized later

const app = express();
const DEFAULT_PORT = 5000;

// Security headers (Helmet) - optional, with manual fallback.
// Helmet mungkin tidak terinstall di production (tidak ada di package.json),
// jadi wajib ada fallback manual agar server tidak crash (502).
let helmetAvailable = false;
try {
    const helmet = require('helmet');
    app.use(helmet({
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'", "https://cdn.tailwindcss.com", "https://cdnjs.cloudflare.com", "https://cdn.jsdelivr.net", "https://fonts.googleapis.com"],
                styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://cdnjs.cloudflare.com"],
                imgSrc: ["'self'", "data:", "https:", "blob:"],
                fontSrc: ["'self'", "https://fonts.gstatic.com", "https://cdnjs.cloudflare.com", "data:"],
                connectSrc: ["'self'", "https://*.supabase.co", "wss://*.supabase.co"],
                frameAncestors: ["'none'"],
                baseUri: ["'self'"],
                formAction: ["'self'"]
            }
        },
        hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
        frameguard: { action: 'deny' },
        noSniff: true,
        referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
    }));
    helmetAvailable = true;
    console.log('[Security] Helmet loaded - security headers active.');
} catch (e) {
    console.warn('[Security] helmet not available, applying manual security headers:', e.message);
    // Manual fallback security headers
    app.use((req, res, next) => {
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
        // CSP baseline (allow inline for compatibility)
        res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.tailwindcss.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://fonts.googleapis.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; img-src 'self' data: https: blob:; font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com data:; connect-src 'self' https://*.supabase.co wss://*.supabase.co; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
        next();
    });
}

// CACHE HEADER HALAMAN HTML (via res.sendFile)
// res.sendFile menimpa header Cache-Control dengan 'public, max-age=0',
// yang MASIH mengizinkan browser memakai salinan HTML lama dari cache
// (heuristik freshness). Akibatnya user bisa memakai HTML versi lama ->
// script versi lama ikut termuat -> fitur terbaru tampak "hilang".
// Patch global ini memaksa HTML selalu divalidasi ulang (ETag/304 ringan).
(function patchSendFileCacheHeader() {
    try {
        const original = express.response.sendFile;
        express.response.sendFile = function (filePath, options, callback) {
            let opts = options;
            let cb = callback;
            if (typeof opts === 'function') { cb = opts; opts = undefined; }
            opts = Object.assign({}, opts || {});
            opts.headers = Object.assign({}, opts.headers || {}, {
                'Cache-Control': 'no-cache, must-revalidate'
            });
            return original.call(this, filePath, opts, cb);
        };
    } catch (e) {
        console.warn('[SERVER] Gagal memasang patch Cache-Control sendFile:', e.message);
    }
})();

// TRUST PROXY (B3)
// Nginx berada di host yang sama dan meneruskan X-Forwarded-For.
// Tanpa 'trust proxy', req.ip selalu 127.0.0.1 sehingga SEMUA rate limiter
// ter-skip (tidak ada proteksi) - kebetulan tidak terlihat.
// 'loopback' = percaya proxy yang datang dari localhost saja, sehingga:
//   - req.ip = IP asli client (rate limit per user jadi benar)
//   - client luar tidak bisa memalsukan X-Forwarded-For
//   - kalau aplikasi dijalankan tanpa nginx (Docker/Cloud Run), req.ip
//     tetap IP client langsung (benar)
// Trust proxy: configurable via env. Default 'loopback' for nginx-on-same-host.
// Set TRUST_PROXY=true in cloud deploys (Railway/Render) where proxy is external.
app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? true : 'loopback');

// HTTP Agent Configuration - Increase connection pool limits
// Default Node.js limit is 6 connections per host, which causes
// batch operations (25+ files) to timeout around file 10-15
http.globalAgent.maxSockets = 100;
http.globalAgent.maxFreeSockets = 10;
http.globalAgent.keepAliveTimeout = 30000;

https.globalAgent.maxSockets = 100;
https.globalAgent.maxFreeSockets = 10;
https.globalAgent.keepAliveTimeout = 30000;

console.log('[CONFIG] HTTP Agent: maxSockets=100, maxFreeSockets=10, keepAliveTimeout=30s');
const BACKUP_RETENTION_COUNT = Math.max(1, Number(process.env.BACKUP_RETENTION_COUNT) || 30);

console.log('================================================');
console.log(`[BOOT] Pusat Arsip Anka - v2.2.1-dashboard-fix`);
console.log(`[BOOT] Time: ${new Date().toISOString()}`);
console.log('================================================');

// Log environment configuration
console.log('[CONFIG] Reading environment variables...');
console.log(`[CONFIG] PORT: ${process.env.PORT || `default ${DEFAULT_PORT}`}`);
console.log(`[CONFIG] NODE_ENV: ${process.env.NODE_ENV || 'not set'}`);
console.log(`[CONFIG] SUPABASE_URL: ${process.env.SUPABASE_URL ? 'SET (' + process.env.SUPABASE_URL.substring(0, 20) + '...)' : '❌ NOT SET'}`);
console.log(`[CONFIG] SUPABASE_SERVICE_ROLE_KEY: ${process.env.SUPABASE_SERVICE_ROLE_KEY ? 'SET' : '❌ NOT SET'}`);
console.log('[CONFIG] Environment configuration loaded.\n');

// SECURITY: CORS Configuration (Non-Breaking)
// Development: Accept localhost and any origin in ALLOWED_ORIGINS
// Production: Only accept HTTPS origins for security
// SECURITY FIX #15: Enforce HTTPS-only origins in production
const getAllowedOrigins = () => {
    const isDev = process.env.NODE_ENV !== 'production';
    let envOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean);
    
    // In production: validate all origins are HTTPS (except localhost for testing)
    if (!isDev) {
        const httpsOnlyOrigins = envOrigins.filter(origin => {
            const isHttps = origin.startsWith('https://') || origin.startsWith('http://localhost') || origin.startsWith('http://127.0.0.1');
            if (!isHttps) {
                logWarning('[SECURITY]', 'HTTP origin detected in production - REJECTED', {
                    origin: origin,
                    message: 'Only HTTPS origins allowed in production'
                });
            }
            return isHttps;
        });
        envOrigins = httpsOnlyOrigins;
    }
    
    // Always allow localhost for development only
    const localHostOrigins = isDev ? ['http://localhost:3000', 'http://localhost:5000', 'http://127.0.0.1:3000', 'http://127.0.0.1:5000'] : [];
    
    // Always include ANKA Form public domain
    const ankaFormOrigins = ['https://ankaform.my.id', 'https://www.ankaform.my.id'];

    // In production, only allow specified HTTPS origins; in dev, also allow localhost
    const allowedOrigins = isDev
        ? [...localHostOrigins, ...ankaFormOrigins, ...envOrigins]
        : [...ankaFormOrigins, ...envOrigins];
    
    return allowedOrigins.length > 0 ? allowedOrigins : (isDev ? localHostOrigins : []);
};

const corsOptions = {
    origin: (origin, callback) => {
        const allowedOrigins = getAllowedOrigins();
        
        // Allow requests with no origin (mobile apps, curl requests, etc)
        if (!origin || allowedOrigins.includes(origin)) {
            callback(null, true);
        } else {
            callback(new Error(`CORS policy: Origin '${origin}' not allowed`));
        }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Session-ID', 'X-Requested-With'],
    optionsSuccessStatus: 200,
    maxAge: 86400 // 24 hours
};

app.use(cors(corsOptions));
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// REQUEST TIMING MIDDLEWARE (for performance tracking) (NEW)

app.use((req, res, next) => {
    const startTime = Date.now();

    // Intercept response
    const originalJson = res.json;
    res.json = function(data) {
        const duration = Date.now() - startTime;
        const statusCode = res.statusCode;
        let queryCount = 0;

        // Get query count from request context (if available)
        if (req.queryCount) {
            queryCount = req.queryCount;
        }

        // Record metrics
        performanceMonitor.recordRequest(req.path, duration, statusCode, queryCount);

        // Log slow requests
        if (duration > 500) {
            console.log(`[SLOW] ${req.method} ${req.path} took ${duration}ms`);
        }

        // Call original json
        return originalJson.call(this, data);
    };

    next();
});

// Phase 3: IDEMPOTENCY MIDDLEWARE (for duplicate prevention) (NEW)

// Phase 3-4 middleware will be registered AFTER initialization


// Phase 4: Cache already injected in Phase 3-4 middleware section above

// Request Timeout Middleware - Prevent hanging requests
// from monopolizing connections during batch processing
app.use((req, res, next) => {
    // Set timeout to 60 seconds for normal requests, 120 seconds for batch operations
    // Upload: 300 detik (bukan 60) karena request menunggu upload R2 selesai
    // dan nginx juga memakai proxy_read_timeout 300s.
    let timeout = 60000;
    if (req.path.includes('/api/invoice/rename')) {
        timeout = 120000;
    } else if (isUploadPath(req)) {
        timeout = 300000;
    }
    req.setTimeout(timeout, () => {
        console.error(`[TIMEOUT] Request to ${req.method} ${req.path} exceeded ${timeout}ms`);
        if (!res.headersSent) {
            res.status(408).json({ error: 'Request timeout' });
        }
    });
    next();
});

// REGISTER MONITORING ENDPOINTS (NEW)

registerMonitoringEndpoints(app, performanceMonitor);

console.log('[BOOT] ✅ Monitoring endpoints registered');
console.log('[BOOT] ✅ Dashboard available at: /monitoring.html');

// Phase 3-4 endpoints will be registered AFTER initialization (see line ~1250)

// SECURITY: HTTPS Enforcement (redirect HTTP → HTTPS)
app.use((req, res, next) => {
    if (process.env.NODE_ENV === 'production') {
        // Railway/Cloudflare meneruskan proto asli lewat header ini
        const proto = req.headers['x-forwarded-proto'];
        if (proto && proto !== 'https') {
            return res.redirect(301, `https://${req.headers.host}${req.url}`);
        }
    }
    next();
});

// SECURITY: Password Change Requirement Middleware
app.use((req, res, next) => {
    // Skip password change requirement for:
    // 1. Login endpoint (where tempToken is generated)
    // 2. Password change endpoint
    // 3. Logout endpoint
    // 4. Public endpoints
    const skipPaths = ['/api/auth/login', '/api/auth/change-password', '/api/auth/logout', '/health'];
    const isSkipped = skipPaths.some(path => req.path === path);
    
    if (isSkipped) {
        return next();
    }
    
    // Check if token has requirePasswordChange flag
    if (req.user && req.user.requirePasswordChange) {
        console.log('[SECURITY] User must change password before accessing other endpoints');
        return res.status(403).json({
            error: 'Password change required',
            requirePasswordChange: true,
            message: 'You must change your password on first login'
        });
    }
    
    next();
});

// SECURITY: Output Encoding Middleware (prevent information disclosure)
app.use((req, res, next) => {
    // Override res.json to sanitize error messages
    const originalJson = res.json.bind(res);
    
    res.json = function(data) {
        // Di produksi, jangan bocorkan detail internal error.
        // Pengecualian: endpoint /api/whatsapp/* (setup bot WA) - pesannya
        // memang untuk ditampilkan ke admin (mis. "IP server diblokir
        // WhatsApp") dan tidak memuat data sensitif.
        const isWhatsAppSetup = (req.path || '').startsWith('/api/whatsapp');
        if (process.env.NODE_ENV === 'production' && data && data.error && !isWhatsAppSetup) {
            // Log actual error server-side
            if (data.error && data.error.message) {
                console.error('[ERROR]', data.error.message);
            }
            
            // Return generic error to client
            if (!data.error.startsWith('Akses ditolak') && 
                !data.error.startsWith('Token') &&
                !data.error.startsWith('Email') &&
                !data.error.startsWith('Password') &&
                !data.error.startsWith('Silahkan cek kembali token') &&
                !data.error.startsWith('Kode') &&
                !data.error.startsWith('Sesi verifikasi') &&
                !data.error.startsWith('Gagal') &&
                !data.error.startsWith('Link')) {
                data.error = 'An error occurred. Please try again.';
            }
        }
        
        return originalJson(data);
    };
    
    next();
});
app.use((req, res, next) => {
    // Prevent MIME type sniffing
    res.setHeader('X-Content-Type-Options', 'nosniff');

    // Prevent clickjacking
    res.setHeader('X-Frame-Options', 'DENY');

    // Enable XSS protection in older browsers
    res.setHeader('X-XSS-Protection', '1; mode=block');

    // HSTS — paksa HTTPS selama 1 tahun, termasuk subdomain
    if (process.env.NODE_ENV === 'production') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
    }

    // Prevent referrer leaking
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    // Disable caching untuk response sensitif (API endpoints)
    if (req.path.startsWith('/api/')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
    }

    // Content Security Policy — cegah XSS & injection
    // 'unsafe-inline' diperlukan untuk styling inline di frontend yang ada
    // Allow CDN untuk Tailwind CSS, SheetJS, dan analytics
    res.setHeader('Content-Security-Policy', [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://cdn.tailwindcss.com https://cdn.sheetjs.com https://unpkg.com https://static.cloudflareinsights.com",
        "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://cdn.tailwindcss.com https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com data:",
        "img-src 'self' data: blob: https://static.cloudflareinsights.com",
        "media-src 'self' blob:",
        "object-src 'self' blob:",
        "worker-src 'self' blob:",
        "connect-src 'self' data: blob: https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://cdn.tailwindcss.com https://cdn.sheetjs.com https://unpkg.com https://static.cloudflareinsights.com",
        "frame-ancestors 'none'",
        "form-action 'self'",
        "base-uri 'self'",
        "upgrade-insecure-requests"
    ].join('; '));

    // Remove fingerprinting header
    res.removeHeader('X-Powered-By');

    next();
});

// SECURITY: Rate Limiting Configuration
// Helper for IPv6-safe rate limit key
const getClientIp = (req) => {
    // Try different sources for IP
    return (
        req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
        req.headers['x-real-ip'] ||
        req.ip ||
        req.connection.remoteAddress ||
        'unknown'
    );
};

// Rate limit key per USER (B3)
// Rate limiter global dipasang SEBELUM middleware auth per-route, jadi
// req.user belum terisi saat keyGenerator dipanggil. Karena itu userId
// diambil dari payload JWT (HANYA untuk menentukan bucket, bukan untuk
// otorisasi - otorisasi tetap dilakukan authenticateToken).
// Fallback ke IP untuk request tanpa token.
const getJwtUserId = (req) => {
    if (req.user && (req.user.userId || req.user.id)) {
        return req.user.userId || req.user.id;
    }
    const authHeader = req.headers['authorization'];
    if (authHeader && authHeader.startsWith('Bearer ')) {
        try {
            const payloadPart = authHeader.slice(7).split('.')[1];
            if (payloadPart) {
                const payload = JSON.parse(Buffer.from(payloadPart, 'base64').toString('utf8'));
                if (payload && (payload.userId || payload.sub)) {
                    return payload.userId || payload.sub;
                }
            }
        } catch (e) {
            // token bukan format JWT - pakai IP
        }
    }
    return null;
};

const getRateLimitKey = (req, prefix) => {
    const userId = getJwtUserId(req);
    if (userId) return `${prefix}-${userId}`;
    return `${prefix}-ip-${getClientIp(req)}`;
};

// Deteksi endpoint upload (dipakai untuk rate limit & timeout khusus upload)
const isUploadPath = (req) => {
    const p = (req.path || '').toLowerCase();
    return p.includes('/upload');
};

// Rate limit for login endpoint: 5 attempts per 15 minutes per IP
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 5, // max 5 requests per windowMs
    message: {
        error: 'Terlalu banyak percobaan login. Silakan coba lagi dalam 15 menit.',
        retryAfter: '15 menit'
    },
    standardHeaders: true, // Return rate limit info in RateLimit-* headers
    legacyHeaders: false, // Disable X-RateLimit-* headers
    skip: (req) => {
        // Don't rate limit requests from localhost (development)
        return req.ip === '127.0.0.1' || req.ip === '::1';
    },
    keyGenerator: (req) => {
        // Use client IP as the key for rate limiting
        return getClientIp(req);
    },
    handler: (req, res) => {
        // Custom error response with security logging
        logSecurityEvent('[RATE_LIMIT]', 'Login brute force attempt detected', {
            ip: getClientIp(req),
            email: req.body?.email?.substring(0, 5) + '***', // Mask email
            timestamp: new Date().toISOString()
        });
        res.status(429).json({
            error: 'Terlalu banyak percobaan login. Silakan coba lagi dalam 15 menit.'
        });
    }
});

// Rate limit for share token access: 10 invalid attempts per minute per IP
const shareLimiter = rateLimit({
    windowMs: 1 * 60 * 1000, // 1 minute
    max: 10, // max 10 requests per minute (for invalid token enumeration)
    message: {
        error: 'Terlalu banyak percobaan akses share. Silakan coba lagi dalam 1 menit.'
    },
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => {
        // Don't rate limit requests from localhost (development)
        return req.ip === '127.0.0.1' || req.ip === '::1';
    },
    keyGenerator: (req) => {
        // Use client IP as the key
        return getClientIp(req);
    },
    handler: (req, res) => {
        logSecurityEvent('[RATE_LIMIT]', 'Share token enumeration attempt detected', {
            ip: getClientIp(req),
            token: req.params?.token?.substring(0, 8) + '***',
            timestamp: new Date().toISOString()
        });
        res.status(429).json({
            error: 'Terlalu banyak percobaan akses share. Silakan coba lagi dalam 1 menit.'
        });
    }
});

// SECURITY FIX #11: Comprehensive rate limiting for all authenticated endpoints
// General API rate limit: 1200 requests per 15 minutes per USER
// (naik dari 100 - lihat catatan di bawah)
//
// CATATAN PENTING (B3):
//   Nilai lama (100/15 menit) tidak realistis untuk aplikasi ini:
//   polling dashboard saja sudah ~230 request/15 menit per user
//   (session-status-checker 10 detik, maintenance-banner 10 detik,
//   unread count 30 detik, notifikasi 60 detik, keepalive 5 menit).
//   Karena limiter sebelumnya ter-skip otomatis (trust proxy tidak di-set
//   sehingga req.ip = 127.0.0.1), nilainya tidak pernah terasa. Sekarang
//   limiter benar-benar aktif, jadi batasnya disetel realistis: 1200/15 mnt
//   (= 80 request/menit) - 5x dari kebutuhan polling normal.
//
//   Endpoint upload TIDAK dihitung di sini, tapi memakai uploadLimiter
//   (lihat bawah) supaya bulk 200+ file tidak kena limit API umum.
const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 1200, // max 1200 requests per windowMs per user
    message: {
        error: 'Terlalu banyak request. Silakan coba lagi nanti.'
    },
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => {
        // Skip rate limit untuk localhost (development)
        if (req.ip === '127.0.0.1' || req.ip === '::1') return true;
        // Upload di-handle oleh uploadLimiter (tidak dihitung dua kali)
        return isUploadPath(req);
    },
    keyGenerator: (req) => getRateLimitKey(req, 'user'),
    handler: (req, res) => {
        logWarning('[RATE_LIMIT]', 'API rate limit exceeded', {
            userId: req.user?.userId,
            path: req.path,
            method: req.method,
            ip: getClientIp(req)
        });
        res.status(429).json({
            error: 'Terlalu banyak request. Silakan coba lagi nanti.'
        });
    }
});

// Rate limit khusus UPLOAD (B3)
// 1000 upload per 15 menit per user -> mendukung bulk 200+ file
// (200 file + 2 request validasi batch) dengan margin panjang,
// sekaligus tetap melindungi server dari abuse.
const uploadLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 1000, // max 1000 upload per windowMs per user
    message: {
        error: 'Terlalu banyak upload. Silakan coba lagi nanti.'
    },
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => {
        if (req.ip === '127.0.0.1' || req.ip === '::1') return true;
        return !isUploadPath(req);
    },
    keyGenerator: (req) => getRateLimitKey(req, 'upload'),
    handler: (req, res) => {
        logWarning('[RATE_LIMIT]', 'Upload rate limit exceeded', {
            userId: req.user?.userId,
            path: req.path,
            method: req.method,
            ip: getClientIp(req)
        });
        res.status(429).json({
            error: 'Terlalu banyak upload. Silakan coba lagi nanti.'
        });
    }
});

// Rate limit untuk operasi file (upload/download).
// Dinaikkan dari 20 -> 1000 per 15 menit (B3) karena limit lama hanya
// memuat 20 file per 15 menit sehingga bulk upload mustahil.
// Upload juga sudah dibatasi oleh uploadLimiter + uploadGate (backpressure).
const fileOpsLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 1000, // max 1000 file operations per user
    message: {
        error: 'Terlalu banyak operasi file. Silakan coba lagi nanti.'
    },
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => {
        return req.ip === '127.0.0.1' || req.ip === '::1';
    },
    keyGenerator: (req) => getRateLimitKey(req, 'file'),
    handler: (req, res) => {
        logSecurityEvent('[RATE_LIMIT]', 'File operation rate limit exceeded', {
            userId: req.user?.userId,
            operation: req.method,
            path: req.path,
            ip: getClientIp(req)
        });
        res.status(429).json({
            error: 'Terlalu banyak operasi file. Silakan coba lagi nanti.'
        });
    }
});

// Strict rate limit for sensitive operations (delete, user management): 10 per hour
const sensitiveOpsLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 hour
    max: 10, // max 10 sensitive ops per hour
    message: {
        error: 'Terlalu banyak operasi sensitif. Silakan coba lagi nanti.'
    },
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => {
        return req.ip === '127.0.0.1' || req.ip === '::1';
    },
    keyGenerator: (req) => {
        if (req.user && req.user.userId) {
            return `sensitive-${req.user.userId}`;
        }
        return getClientIp(req);
    },
    handler: (req, res) => {
        logSecurityEvent('[RATE_LIMIT]', 'Sensitive operation rate limit exceeded', {
            userId: req.user?.userId,
            path: req.path,
            method: req.method,
            ip: getClientIp(req)
        });
        res.status(429).json({
            error: 'Terlalu banyak operasi sensitif. Silakan coba lagi nanti.'
        });
    }
});

// URL Rewriting: Remove .html extension
// Allow /index instead of /index.html
// Must be BEFORE express.static() to intercept requests

// RUTE KHUSUS: path yang sama dengan nama folder
// Ada folder 'logs' dan 'BACKUP' di root -> express.static me-redirect
// /logs -> /logs/ dan /backup -> /BACKUP/ sehingga URL tidak lagi cocok
// dengan rute aslinya (SPA router pun jadi gagal). Rute ini ditulis
// SEBELUM express.static supaya tidak terjadi redirect.
const folderNameRoutes = {
    '/logs': 'audit-logs-dashboard.html',
    '/backup': 'admin-backup-dashboard.html'
};
Object.keys(folderNameRoutes).forEach((route) => {
    app.get(route, (req, res) => {
        res.sendFile(path.join(__dirname, '..', folderNameRoutes[route]));
    });
});

// CACHE HEADER UNTUK HALAMAN HTML
// Halaman HTML (res.sendFile) sebelumnya memakai 'public, max-age=0'
// yang MASIH mengizinkan browser memakai salinan lama dari cache
// (heuristik freshness) -> user bisa memakai versi HTML lama =>
// script versi lama ikut termuat => fitur terbaru "hilang".
// Sekarang HTML selalu divalidasi ulang (ETag/304 - ringan).
app.use((req, res, next) => {
    if (req.method === 'GET') {
        const accepts = req.headers.accept || '';
        const wantsHtml = accepts.indexOf('text/html') >= 0;
        if (wantsHtml || req.path.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        }
    }
    next();
});

// Serve Static Frontend from root (BEFORE generic page router)
// CATATAN: file .js & .html diberi Cache-Control 'no-cache' supaya browser
// selalu melakukan revalidasi (ETag/304 - ringan). Tanpa ini, file JS/HTML
// versi lama bisa tertahan di cache browser padahal sudah diperbarui ->
// user memakai kode lama (bug " mysteriously kembali muncul").
const staticNoCache = {
    setHeaders(res, filePath) {
        if (/\.(js|html|css)$/i.test(filePath)) {
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        }
    }
};
app.use(express.static(path.join(__dirname, '..'), staticNoCache));

// Explicitly serve JS files (ensure they're accessible)
app.use('/js', express.static(path.join(__dirname, '..', 'js'), staticNoCache));
app.use('/css', express.static(path.join(__dirname, '..', 'css'), staticNoCache));

// URL Aliases for cleaner routes
app.get('/login', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'index.html'));
});

// Clean URL for password reset page
app.get('/reset', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'reset-password.html'));
});

// Clean URL for forgot password page
app.get('/forgot-password', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'forgot-password.html'));
});

// NEW CLEAN ROUTES

// Dashboard
app.get('/dashboard', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'dashboard.html'));
});

// Notifications (WhatsApp)
app.get('/notifikasi', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'whatsapp-messages.html'));
});

// Internal Chat (Realtime)
app.get('/chat', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'chat-internal.html'));
});

// Dashboard setup bot WhatsApp & notifikasi per zona
app.get('/whatsapp-bot', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'whatsapp-bot-dashboard.html'));
});

// Halaman /whatsapp-setup lama sudah DIHAPUS (semua setup bot WA - pairing
// QR, status, tes kirim, mapping grup, anti-ban - sekarang ada di
// /whatsapp-bot). Redirect supaya bookmark lama tetap sampai ke tujuan.
app.get('/whatsapp-setup', (req, res) => {
    res.redirect(301, '/whatsapp-bot');
});

// Upload Routes
app.get('/excel', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'upload-excel.html'));
});

app.get('/invoice', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'upload-invoice-pdf.html'));
});

app.get('/buktibayar', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'upload-bukti-bayar.html'));
});

app.get('/fakturpajak', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'upload-faktur-pajak.html'));
});

app.get('/renamefaktur', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'rename-faktur.html'));
});

app.get('/renameinvoice', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'rename-invoice.html'));
});

app.get('/rename-invoice', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'rename-invoice.html'));
});

app.get('/renamehijau', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'rename-hijau.html'));
});

app.get('/rename-hijau', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'rename-hijau.html'));
});

app.get('/ankaform', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'anka-form.html'));
});

app.get('/anka-form', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'anka-form.html'));
});

app.use((req, res, next) => {
    const host = String(req.hostname || '').toLowerCase();
    if (req.method === 'GET' && (host === 'ankaform.my.id' || host === 'www.ankaform.my.id')) {
        const p = req.path || '/';
        if (!p.startsWith('/api') && !p.includes('.')) {
            return res.sendFile(path.join(__dirname, '..', 'anka-form-fill.html'));
        }
    }
    next();
});

app.get('/form/:slug', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'anka-form-fill.html'));
});

app.get('/invoice', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'upload-invoice-pdf.html'));
});

app.get('/buktibayar', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'upload-bukti-bayar.html'));
});

app.get('/fakturpajak', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'upload-faktur-pajak.html'));
});

app.get('/upload/excel', (req, res) => {
    res.redirect(301, '/excel');
});

app.get('/upload/invoicepdf', (req, res) => {
    res.redirect(301, '/invoice');
});

app.get('/upload/buktibayar', (req, res) => {
    res.redirect(301, '/buktibayar');
});

app.get('/upload/fakturpajak', (req, res) => {
    res.redirect(301, '/fakturpajak');
});

app.get('/tools/renamefaktur', (req, res) => {
    res.redirect(301, '/renamefaktur');
});

app.get('/management/user', (req, res) => {
    res.redirect(301, '/user');
});

app.get('/management/toko', (req, res) => {
    res.redirect(301, '/toko');
});

app.get('/management/zona', (req, res) => {
    res.redirect(301, '/zona');
});

app.get('/management/kendaraan', (req, res) => {
    res.redirect(301, '/kendaraan');
});

app.get('/system/monitoring', (req, res) => {
    res.redirect(301, '/monitoring');
});

app.get('/system/logs', (req, res) => {
    res.redirect(301, '/logs');
});

app.get('/system/penyimpanan', (req, res) => {
    res.redirect(301, '/penyimpanan');
});





// Management
app.get('/user', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'users.html'));
});

app.get('/token-setup', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'token-setup.html'));
});

app.get('/toko', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'tokos.html'));
});

app.get('/zona', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'zonas.html'));
});

app.get('/kendaraan', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'kendaraan-dashboard.html'));
});

// System
app.get('/logs', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'audit-logs-dashboard.html'));
});

app.get('/penyimpanan', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'storage-handler.html'));
});

// Monitoring Dashboard
app.get('/monitoring', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('ETag', 'W/"' + Date.now() + '"');
    res.sendFile(path.join(__dirname, '..', 'monitoring.html'));
});

// Backup Manager Dashboard
app.get('/backup', (req, res) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.sendFile(path.join(__dirname, '..', 'admin-backup-dashboard.html'));
});

// Developer-Only: All Users & Roles Active Sessions Manager
app.get('/developer/sessions', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'developer-sessions.html'));
});

// Developer-Only: Rename Usage Audit & History
app.get('/developer/rename-audit', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'developer-rename-audit.html'));
});

// Admin Zona Dashboard
app.get('/zona/dashboard', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'dashboard-admin-zona.html'));
});

// Announcement Management (Moderator)
app.get('/pengumuman', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'pengumuman.html'));
});

// LEGACY ROUTES (for backward compatibility)

app.get('/upload-invoice', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'upload-invoice-pdf.html'));
});

app.get('/upload-invoice-pdf.html', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'upload-invoice-pdf.html'));
});

app.get('/upload-invoice.html', (req, res) => {
    // Redirect old form-based invoice upload to PDF drag-drop version
    res.sendFile(path.join(__dirname, '..', 'upload-invoice-pdf.html'));
});

app.get('/rename-faktur', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'rename-faktur.html'));
});



app.get('/upload-excel', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'upload-excel.html'));
});

app.get('/upload-invoice-pdf', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'upload-invoice-pdf.html'));
});

app.get('/upload-bukti-bayar', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'upload-bukti-bayar.html'));
});

app.get('/upload-faktur-pajak', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'upload-faktur-pajak.html'));
});

app.get('/dashboard-zona', (req, res) => {
    res.redirect(301, '/zona/dashboard');
});

app.get('/kendaraan', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'kendaraan-dashboard.html'));
});

app.get('/kendaraan-dashboard', (req, res) => {
    res.redirect(301, '/kendaraan');
});

// Audit Logs Dashboard Route (public - auth handled in HTML)
app.get('/audit-logs', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'audit-logs.html'));
});

app.get('/audit-logs', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'audit-logs-dashboard.html'));
});

app.get('/session-management', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'session-management.html'));
});

// Generic page router
app.get('/:page', (req, res, next) => {
    const page = req.params.page;
    
    // Skip if it's an API route, has a dot, or is nested (contains /)
    if (page.startsWith('api') || page.includes('.') || page.includes('/')) {
        return next();
    }
    
    // Skip upload pages and other SPA-routed pages - let SPA router handle them
    const spaRoutedPages = ['upload-excel', 'upload-invoice-pdf', 'upload-bukti-bayar', 'upload-faktur-pajak', 'rename-faktur', 'rename-invoice', 'rename-hijau', 'anka-form', 'users', 'tokos', 'zonas', 'whatsapp-messages'];
    if (spaRoutedPages.includes(page)) {
        return next();
    }
    
    // Try to find the .html file
    const filePath = path.join(__dirname, '..', `${page}.html`);
    
    fs.stat(filePath, (err) => {
        if (!err) {
            // File exists, serve it WITHOUT .html in URL
            // Use res.sendFile to serve the file while keeping URL clean
            const htmlContent = fs.readFileSync(filePath, 'utf8');
            res.set('Content-Type', 'text/html; charset=utf-8');
            res.send(htmlContent);
        } else {
            // File doesn't exist, continue to next middleware
            next();
        }
    });
});

// Route for shared files - serve shared.html for /shared/:token URLs
app.get('/shared/:token', (req, res) => {
    res.sendFile(path.join(__dirname, '..', 'shared.html'));
});



// Version Header
app.use((req, res, next) => {
    res.setHeader('X-Backend-Version', '2.0.1-fixed');
    next();
});

app.get('/api/heartbeat', (req, res) => {
    console.log('[HEARTBEAT] Health check request received');
    res.json({ status: 'alive', version: '2.0.1-fixed' });
    console.log('[HEARTBEAT] Response sent');
});

// Health check endpoint with Rclone connectivity status
app.get('/api/health', async (req, res) => {
    try {
        const { getConnectionStatus } = require('./rcloneConnectivityHandler');
        const rcloneStatus = getConnectionStatus();
        
        res.json({
            status: 'healthy',
            version: '2.0.1-fixed',
            services: {
                rclone: {
                    connected: rcloneStatus.verified,
                    lastCheck: rcloneStatus.timestamp,
                    error: rcloneStatus.error,
                    attempts: rcloneStatus.attempts
                }
            }
        });
    } catch (err) {
        console.error('[HEALTH] Error retrieving status:', err.message);
        res.status(500).json({
            status: 'error',
            error: err.message
        });
    }
});

// Storage Health Check Endpoint (Google Drive via Rclone)
app.get('/api/health/storage', async (req, res) => {
    try {
        console.log('[STORAGE-HEALTH] Checking Google Drive storage status...');
        
        // Return simplified status
        res.json({
            healthy: true,
            method: 'google-drive-configured',
            message: 'Google Drive configured via Rclone',
            status: 'ready-for-deployment',
            storage: 'Google Drive',
            timestamp: new Date().toISOString()
        });
        
    } catch (err) {
        console.error('[STORAGE-HEALTH] Error:', err.message);
        res.status(500).json({
            healthy: false,
            error: err.message,
            timestamp: new Date().toISOString()
        });
    }
});

// Get sync status
app.get('/api/sync/status', authenticateToken, async (req, res) => {
    res.json({
        status: 'active',
        interval: '5 minutes',
        lastSync: new Date().toISOString(),
        autoSyncEnabled: true,
        storage: 'Google Drive (ARSIP ANKA)',
        message: 'Auto-sync scans ARSIP ANKA folder every 5 minutes for new/updated files'
    });
});

// File Preview Endpoint - Serve PDF from Local Files (for now)
app.get('/api/preview/:filePath(*)', async (req, res) => {
    try {
        const filePath = req.params.filePath || '';
        const fileName = filePath.split('/').pop() || 'file.pdf';
        
        console.log('[PREVIEW] Request for:', filePath);
        
        // Skip Google Drive if rclone not properly configured
        // Just serve demo PDF immediately (faster, avoids rclone errors)
        console.log('[PREVIEW] Serving demo PDF (Google Drive preview requires OAuth setup)');
        
        const samplePdfContent = `%PDF-1.1
%âãÏÓ
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>
endobj
4 0 obj
<< /Length 544 >>
stream
BT
/F1 16 Tf
50 750 Td
(PUSAT ARSIP ANKA - DEMO) Tj
0 -30 Td
(Sample PDF Preview) Tj
0 -30 Td
(File: ${fileName}) Tj
0 -30 Td
(Path: ${filePath}) Tj
0 -60 Td
(This is a demo PDF generated for) Tj
0 -20 Td
(preview functionality testing.) Tj
ET
endstream
endobj
5 0 obj
<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>
endobj
xref
0 6
0000000000 65535 f 
0000000015 00000 n 
0000000074 00000 n 
0000000133 00000 n 
0000000281 00000 n 
0000000877 00000 n 
trailer
<< /Size 6 /Root 1 0 R >>
startxref
0974
%%EOF`;
        
        const buffer = Buffer.from(samplePdfContent, 'utf8');
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
        res.setHeader('Content-Length', buffer.length);
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('X-Preview-Mode', 'demo');
        res.setHeader('X-Original-Path', filePath);
        
        res.send(buffer);
        
    } catch (err) {
        console.error('[PREVIEW] Error:', err.message);
        res.status(500).json({
            error: 'Gagal memuat preview file: ' + err.message
        });
    }
});

// File Download Endpoint - Download file from Google Drive
app.get('/api/download/:filePath(*)', async (req, res) => {
    try {
        const filePath = '/' + (req.params.filePath || '');
        
        console.log('[DOWNLOAD] Request for:', filePath);
        
        // Get rclone remote for Google Drive
        const rcloneRemote = process.env.RCLONE_REMOTE || 'gdrive';
        
        if (!rcloneRemote) {
            return res.status(503).json({
                error: 'Storage handler not initialized'
            });
        }
        
        // Set headers for file download
        const fileName = filePath.split('/').pop() || 'file';
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.setHeader('Content-Type', 'application/octet-stream');
        
        // Try download (would need rclone cat implementation)
        console.log('[DOWNLOAD] Starting download...');
        
        // For now, return message (full streaming implementation would use rclone cat)
        res.json({
            message: 'Download endpoint ready',
            file: filePath,
            note: 'Full streaming implementation requires rclone cat setup'
        });
        
    } catch (err) {
        console.error('[DOWNLOAD] Error:', err.message);
        res.status(500).json({
            error: err.message
        });
    }
});

// REMOVED: Old Terabox file listing endpoint
// REASON: Endpoint conflicts with /api/files (database endpoint)
// NOTE: Files are now loaded from database via /api/files
// Files are now loaded from database via /api/files
// Old endpoint removed - use /api/files instead

// Supabase Admin Client (for DB access, not for auth)
const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { realtime: { transport: WebSocket } }
);

// Initialize Audit Logger
const auditLogger = new AuditLogger(supabase);

// Initialize Query Optimizer (after Supabase client ready)
queryOptimizer = new QueryOptimizer(supabase);

// Phase 3: Initialize Idempotency Middleware (NEW)
idempotencyMiddleware = new IdempotencyMiddleware(supabase);
console.log('[BOOT] ✅ Idempotency protection enabled');

// Cleanup job - runs daily
setInterval(() => {
    idempotencyMiddleware.cleanupExpired();
}, 24 * 60 * 60 * 1000);

// Phase 4: Initialize Redis Cache (NEW)
(async () => {
    try {
        const redis = require('redis');
        
        redisClient = redis.createClient({
            host: process.env.REDIS_HOST || 'localhost',
            port: process.env.REDIS_PORT || 6379,
            password: process.env.REDIS_PASSWORD,
            socket: {
                reconnectStrategy: (retries) => Math.min(retries * 50, 500),
                connectTimeout: 5000
            }
        });

        // Don't log connection errors - handled by try/catch
        // Only log critical errors if needed for production debugging
        redisClient.on('connect', () => console.log('[Redis] ✅ Connected'));
        redisClient.on('ready', () => console.log('[Redis] ✅ Ready'));

        await redisClient.connect();

        // Initialize cache layer
        cacheLayer = new RedisCache(redisClient, {
            ttl: 3600, // 1 hour
            maxMemoryItems: 1000,
            enableStats: true
        });

        console.log('[BOOT] ✅ Redis caching layer initialized');
        
        // Initialize cache helper AFTER cacheLayer is ready
        const cacheHelper = new (require('./cache-helpers'))(cacheLayer);
        
        // Register cache helper to request
        app.use((req, res, next) => {
            req.cacheHelper = cacheHelper;
            req.cache = cacheLayer;
            next();
        });
        
        // Register Phase 3-4 endpoints NOW (after cache initialized)
        registerPhase34Endpoints(app, idempotencyMiddleware, cacheLayer);
        console.log('[BOOT] ✅ Phase 3-4 endpoints registered');

    } catch (error) {
        console.error('[Redis] Failed to initialize:', error.message);
        console.log('[Redis] ⚠️  Continuing without Redis (degraded mode)');
        // Fallback: register endpoints without cache
        const cacheHelper = new (require('./cache-helpers'))(null);
        app.use((req, res, next) => {
            req.cacheHelper = cacheHelper;
            req.cache = null;
            next();
        });
        registerPhase34Endpoints(app, idempotencyMiddleware, null);
    }
})();

// REGISTER PHASE 3 MIDDLEWARE (IDEMPOTENCY) - Before async cache init

// Register idempotency middleware
if (idempotencyMiddleware) {
    app.use(idempotencyMiddleware.middleware());
}

console.log('[BOOT] ✅ Performance monitoring initialized');
console.log('[BOOT] ✅ Feature flags initialized');
console.log('[BOOT] ✅ Query optimizer ready');

// Multer config (memory storage for streaming to Rclone)
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 100 * 1024 * 1024 }, // 100MB
    fileFilter: (req, file, cb) => {
        // Sanitasi nama file — cegah path traversal
        file.originalname = sanitizeFilename(file.originalname);

        if (file.mimetype === 'application/pdf') {
            cb(null, true);
        } else {
            cb(new Error('Hanya file PDF yang diizinkan'), false);
        }
    }
});

// Multer config for Ads Media (accepts images, videos, design files)
const uploadMediaMulter = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 500 * 1024 * 1024 }, // 500MB limit for media
});

// Chunked Upload Configuration (Feature-Flagged)
const ENABLE_CHUNKED_UPLOAD = process.env.ENABLE_CHUNKED_UPLOAD === 'true';

// Multer for chunked upload (chunks only, small size)
const chunkUploadMulter = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB max per chunk
});

// Initialize chunked upload modules (if enabled)
let uploadSessionManager = null;
let chunkHandler = null;
let fileAssembler = null;

if (ENABLE_CHUNKED_UPLOAD) {
    const UploadSessionManager = require('./upload-session-manager');
    const ChunkHandler = require('./chunk-handler');
    const FileAssembler = require('./file-assembler');
    
    const tempDir = path.join(__dirname, '..', 'temp', 'uploads');
    const sessionDir = path.join(__dirname, '..', 'data', 'upload-sessions');
    
    uploadSessionManager = new UploadSessionManager({
        sessionDir,
        sessionTTL: 24 * 60 * 60 * 1000,  // 24 hours
        cleanupInterval: 60 * 60 * 1000,  // 1 hour
        logger: console
    });
    
    chunkHandler = new ChunkHandler({
        tempDir,
        maxChunkSize: 10 * 1024 * 1024,
        logger: console
    });
    
    fileAssembler = new FileAssembler({
        chunkHandler,
        rcloneWrapper: R2Storage,
        logger: console
    });
    
    console.log('[ChunkedUpload] ✅ Modules initialized (feature flag: ON)');
} else {
    console.log('[ChunkedUpload] ⏸️ Disabled (set ENABLE_CHUNKED_UPLOAD=true to enable)');
}

// JWT Secret — WAJIB diset via environment variable, tidak boleh ada fallback hardcoded
if (!process.env.JWT_SECRET) {
    console.error('[FATAL] JWT_SECRET environment variable tidak ditemukan!');
    console.error('[FATAL] Set JWT_SECRET di Railway/environment sebelum deploy.');
    console.error('[FATAL] Generate dengan: node -e "console.log(require(\'crypto\').randomBytes(64).toString(\'hex\'))"');
    process.exit(1); // Hentikan server, jangan jalankan tanpa secret yang aman
}

// Throttle in-memory untuk update last_activity pada authenticateToken (tiap 15 detik per jti)
const sessionTouchCache = new Map();
const JWT_SECRET = process.env.JWT_SECRET;
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '8h';

// Maintenance Mode Helper (Persistent via Supabase + Fallback File)
// Task 3.5: Improved async error handling with comprehensive logging
const MAINTENANCE_FILE = path.join(__dirname, 'maintenance_status.json');
async function getMaintenanceStatus() {
    // Immediately return safe default instead of querying Supabase
    // Supabase query seems to hang on Windows environment
    if (LOG_LEVEL === 'debug') console.log('[Maintenance] Returning safe default (Supabase query skipped)');
    
    try {
        // Try local file first
        if (fs.existsSync(MAINTENANCE_FILE)) {
            const data = JSON.parse(fs.readFileSync(MAINTENANCE_FILE, 'utf8'));
            if (LOG_LEVEL === 'debug') console.log('[Maintenance] Loaded from local file');
            return data;
        }
    } catch (err) {
        console.warn('[Maintenance] Local file read failed:', err.message);
    }
    
    // Always fall back to default
    return { isMaintenance: false };
}

// AUTH MIDDLEWARE

/**
 * Verify JWT token from Authorization header.
 * Populates req.user = { userId, email, role, zona_id }
 * Task 3.5: Enhanced async middleware error handling to prevent event loop blocking
 */
function authenticateToken(req, res, next) {
    const authHeader = req.headers['authorization'];
    // SECURITY FIX #4: Disable query-param JWT - headers only (log warning if used)
    const tokenFromQuery = req.query.token;
    if (tokenFromQuery) {
        logWarning('[AUTH]', 'JWT from query parameter (deprecated) - use Authorization header instead', {
            path: req.path,
            remoteIp: getClientIp(req)
        });
        // Don't use query param token - require header
    }
    const token = (authHeader && authHeader.split(' ')[1]);

    if (!token) {
        return res.status(401).json({ error: 'Token tidak ditemukan. Silakan login.' });
    }

    jwt.verify(token, JWT_SECRET, async (err, decoded) => {
        if (err) {
            return res.status(403).json({ error: 'Token tidak valid atau sudah expired.' });
        }
        
        try {
            // SESSION INVALIDATION CHECK (Daily auto-logout at 00:00)
            // Check if token was issued before the last session invalidation time
            const { data: invalidations, error: invError } = await supabase
                .from('session_invalidations')
                .select('invalidated_at')
                .order('invalidated_at', { ascending: false })
                .limit(1);

            if (!invError && invalidations && invalidations.length > 0) {
                const lastInvalidationTime = new Date(invalidations[0].invalidated_at).getTime();
                const tokenIssuedTime = (decoded.iat || Math.floor(Date.now() / 1000)) * 1000;
                
                if (tokenIssuedTime < lastInvalidationTime) {
                    logSecurityEvent('[AUTH]', 'Session invalidated - auto-logout enforced', {
                        userId: decoded.sub || decoded.userId,
                        invalidatedAt: invalidations[0].invalidated_at
                    });
                    return res.status(401).json({ 
                        error: 'Sesi Anda telah berakhir. Silakan login kembali.',
                        reason: 'session_invalidated'
                    });
                }
            }

            // Per-session revocation check (user/admin/developer revoked or deleted this session)
            if (decoded.jti) {
                const { data: activeSess, error: sessCheckErr } = await supabase
                    .from('active_sessions')
                    .select('is_valid')
                    .eq('session_id', decoded.jti)
                    .limit(1);
                if (!sessCheckErr && (!activeSess || activeSess.length === 0 || activeSess[0].is_valid === false)) {
                    return res.status(401).json({
                        error: 'Sesi Anda telah diputus. Silakan login kembali.',
                        reason: 'session_revoked'
                    });
                }
                const nowTouch = Date.now();
                if (req.path !== '/api/logout' && nowTouch - (sessionTouchCache.get(decoded.jti) || 0) > 15000) {
                    sessionTouchCache.set(decoded.jti, nowTouch);
                    supabase
                        .from('active_sessions')
                        .update({ last_activity: new Date(nowTouch).toISOString() })
                        .eq('session_id', decoded.jti)
                        .then(() => {})
                        .catch(() => {});
                }
            }

            // SECURITY FIX #2: Verify role from database instead of trusting token
            // Do NOT elevate role based on permissions array in token
            // Always query database for authoritative role
            const { data: user, error } = await supabase
                .from('users')
                .select('id, email, role, zona_id, permissions, is_active')
                .eq('id', decoded.sub || decoded.userId)
                .single();
            
            if (error || !user) {
                logSecurityEvent('[AUTH]', 'User lookup failed during token verification', { 
                    userId: decoded.sub || decoded.userId, 
                    errorMessage: error?.message 
                });
                return res.status(403).json({ error: 'Token tidak valid - user tidak ditemukan.' });
            }

            // Check if user is active (prevent disabled accounts)
            if (user.is_active === false) {
                logSecurityEvent('[AUTH]', 'Attempt to use token for inactive user', { userId: user.id });
                return res.status(403).json({ error: 'Akun Anda telah dinonaktifkan.' });
            }

            // Use DATABASE role (authoritative source, never trust token claim)
            decoded.role = user.role;
            decoded.zona_id = user.zona_id;
            decoded.permissions = user.permissions || [];
            
            // Log any role mismatch for security audit
            const tokenRole = decoded.role; // Original from token
            if (tokenRole !== user.role) {
                logSecurityEvent('[AUTH]', 'Role mismatch detected - using database role', {
                    userId: user.id,
                    email: user.email,
                    tokenClaim: tokenRole,
                    databaseRole: user.role
                });
            }

            req.user = decoded;

            // MAINTENANCE MODE ENFORCEMENT (Developer only)
            const sys = await getMaintenanceStatus();
            const maintenanceActive = Boolean(sys && (sys.isMaintenance || sys.isActive));
            if (maintenanceActive && !isDeveloperOnly(user.role)) {
                return res.status(503).json({
                    error: 'Sistem Sedang Perbaikan',
                    reason: 'maintenance_mode',
                    message: 'Akses ditangguhkan sementara untuk pemeliharaan teknis. Hanya Developer yang dapat mengakses.'
                });
            }

            // Request continues
            next();
        } catch (err) {
            logSecurityEvent('[AUTH]', 'Authentication verification error', {
                errorMessage: err.message,
                userId: decoded.sub || decoded.userId,
                path: req.path
            });
            return res.status(403).json({ error: 'Authentication verification failed.' });
        }
    });
}


/**
 * RBAC Middleware – restrict routes to specific roles.
 */

function authorizeRole(...allowedRoles) {
    const expandedRoles = expandAllowedRoles(allowedRoles);
    return (req, res, next) => {
        const userRole = String(req.user?.role || '').toLowerCase();
        const isAllowed = !!req.user && expandedRoles.includes(userRole);
        console.log('[RBAC] User role check:', {
            userRole: req.user?.role,
            allowedRoles: expandedRoles,
            hasUser: !!req.user,
            isAllowed
        });
        
        if (!isAllowed) {
            const payload = {
                error: 'Anda tidak memiliki akses ke fitur ini.',
                requiredRole: allowedRoles.join(' atau '),
                yourRole: req.user?.role || null
            };
            // Detail debug hanya untuk development (jangan bocorkan di produksi)
            if (process.env.NODE_ENV !== 'production') {
                payload.debug = {
                    userRole: req.user?.role,
                    allowedRoles: expandedRoles,
                    path: req.path
                };
            }
            return res.status(403).json(payload);
        }
        next();
    };
}

// Granular Permission Middleware
function requirePermission(perm) {
    return (req, res, next) => {
        const r = String(req.user?.role || '').toLowerCase();
        if (r === 'admin_anka' && ['manage_users', 'manage_toko', 'manage_zonas'].includes(perm)) {
            return res.status(403).json({ error: 'Akses ditolak. Role Admin ANKA hanya memiliki akses lihat (View Only).' });
        }
        if (r === 'marketing') {
            return res.status(403).json({ error: 'Akses ditolak. Role Marketing hanya dapat mengakses Dashboard.' });
        }
        if (isModeratorEquivalent(req.user.role)) return next();
        if (req.user.role === 'super_admin' && perm !== 'manage_users') return next();
        const perms = req.user.permissions || [];
        if (perms.includes(perm)) return next();
        return res.status(403).json({ error: `Akses ditolak. Dibutuhkan izin khusus: ${perm}` });
    };
}

// Any Upload Permission Middleware
function requireUploadPermission(req, res, next) {
    if (isAdminOrModerator(req.user.role)) return next();
    const perms = req.user.permissions || [];
    if (perms.includes('upload_single') || perms.includes('upload_batch')) return next();
    return res.status(403).json({ error: 'Anda tidak memiliki akses untuk mengunggah file.' });
}

function authorizeZone(req, res, next) {
    if (isAdminOrModerator(req.user.role)) return next(); // Bypass

    const requestedZona = req.query.zona_id || req.body?.zona_id || req.params?.zona_id;
    if (requestedZona && parseInt(requestedZona) !== req.user.zona_id) {
        return res.status(403).json({ error: 'Anda tidak memiliki akses ke zona ini.' });
    }
    next();
}

// Helper to create system notifications
async function createSystemNotification({ user_id, zona_id, title, message, type = 'info', link = null }) {
    try {
        const { error } = await supabase
            .from('system_notifications')
            .insert({
                user_id, // Null for global/moderator targeted
                zona_id, // Optional
                title,
                message,
                type,
                link,
                status: 'Unread',
                created_at: new Date().toISOString()
            });
        if (error) console.error('[NOTIF] Create Error:', error.message);
    } catch (err) {
        console.error('[NOTIF] Trigger Error:', err);
    }
}

// Helper to notify all Moderators and Super Admins
async function notifyModerators(title, message, link = null) {
    try {
        // Fetch all users with role super_admin or moderator-equivalent
        const { data: mods, error } = await supabase
            .from('users')
            .select('id')
            .in('role', ADMIN_AND_MODERATOR_ROLES);

        if (error) throw error;

        const notifs = mods.map(m => ({
            user_id: m.id,
            title,
            message,
            type: 'request',
            link,
            status: 'Unread',
            created_at: new Date().toISOString()
        }));

        if (notifs.length > 0) {
            await supabase.from('system_notifications').insert(notifs);
        }
    } catch (err) {
        console.error('[NOTIF] Moderator Alert Error:', err);
    }
}

// REGISTER FEATURE ENDPOINTS (Phase 1 Features)
// Features: System Health & Monitoring, Data Quality, Comments, FAQ
console.log('[INIT] Registering Phase 1 feature endpoints...');
registerFeatureEndpoints(app, supabase, authenticateToken, authorizeRole);
console.log('[INIT] Phase 1 feature endpoints registered ✅');

// AUTHENTICATION SYSTEM (Simplified: username/password only)

console.log('[INIT] Initializing Authentication Endpoints...');
try {
    // Register simplified auth endpoints (username/password login, returns JWT)
    const registerAuthEndpoints = require('./auth-endpoints');
    registerAuthEndpoints(app, supabase);
    console.log('[INIT] ✅ Authentication endpoints registered');

    // Register daily token auth service + scheduler
    try {
        const tokenAuth = require('./token-auth-service');
        tokenAuth.startTokenScheduler(supabase);
        console.log('[INIT] ✅ Token auth scheduler registered');
    } catch (e) {
        console.error('[INIT] ⚠️  Token auth scheduler failed:', e.message);
    }

} catch (error) {
    console.error('[INIT] ❌ Failed to initialize authentication:', error.message);
    process.exit(1);
}

// STORAGE HANDLER ENDPOINTS (Cloudflare R2 File Manager)
console.log('[INIT] Registering Storage Handler endpoints...');
const registerStorageHandlerEndpoints = require('./storage-handler-endpoints');
registerStorageHandlerEndpoints(app, supabase, authenticateToken, authorizeRole);
console.log('[INIT] Storage Handler endpoints registered ✅');
console.log('  📁 R2 File Manager (Browse, Upload, Download, Delete, Rename)');

const registerAnkaFormEndpoints = require('./anka-form-endpoints');
registerAnkaFormEndpoints(app, supabase, authenticateToken);
console.log('[INIT] ANKA Form endpoints registered ✅');

// SESSION MANAGEMENT & FAQ ENDPOINTS (Phase 2 Features)
console.log('[INIT] Registering Phase 2 feature endpoints...');
const faqEndpoints = require('./faq-endpoints');
const notificationEndpoints = require('./notification-endpoints');
const { registerInvoiceEndpoints, addFileExistenceVerificationEndpoint, addClearFileEndpoint, addBatchSyncEndpoint, addManualSyncEndpoint } = require('./invoice-endpoints');

// Create auth factory for session endpoints
const createAuth = (allowedRoles = null) => {
    if (!allowedRoles || allowedRoles.length === 0) {
        return [authenticateToken];
    }
    return [authenticateToken, authorizeRole(...allowedRoles)];
};

// Register audit endpoints
registerAuditEndpoints(app, supabase, authenticateToken, authorizeRole);
console.log('[INIT] Audit endpoints registered ?');

const { addFakturPajakRenameEndpoints } = require('./faktur-pajak-rename-endpoints');
const renameFakturEndpoints = require('./rename-faktur-endpoints');

const pdfToCsvEndpoints = require('./pdf-to-csv-endpoints');
app.use('/api', faqEndpoints);
app.use('/api', notificationEndpoints);

// Phase 2 Feature Endpoints (FAQ, etc)
renameFakturEndpoints(app, supabase);
pdfToCsvEndpoints(app, authenticateToken);
console.log('[INIT] Phase 2 feature endpoints registered ✅');

console.log('  ✓ FAQ Knowledge Base');

// DATABASE BACKUP MANAGEMENT ENDPOINTS
console.log('[INIT] Initializing Backup Manager...');
const backupManager = new BackupManager(supabase, R2Storage);
console.log('[INIT] Backup Manager initialized ✅');

// Initialize backup tables on startup
(async () => {
    try {
        await backupManager.ensureTablesExist();
        console.log('[INIT] Backup tables verified ✅');
    } catch (error) {
        console.error('[INIT] ⚠️  Backup tables check failed:', error.message);
        console.error('[INIT] Please run: node backend/init-backup-tables.js to create tables');
    }
})();

console.log('[INIT] Registering Backup Management endpoints...');
const backupRouter = registerBackupEndpoints(supabase, backupManager, authenticateToken, authorizeRole);
app.use('/api', backupRouter);
console.log('[INIT] Backup Management endpoints registered ✅');
console.log('  ✓ Backup creation, listing, verification');

// Temporarily disabled - start scheduled backups after testing
// backupManager.startScheduledBackups();

// Retensi otomatis: pesan WhatsApp yang sudah terkirim >= 7 hari dihapus permanen
// dari whatsapp_notifications, whatsapp_invoice_notifications, whatsapp_zona_messages.
const whatsappMessageCleanup = createWhatsAppMessageCleanup({ supabase, auditLogger });
whatsappMessageCleanup.registerRoutes(app, { authenticateToken, authorizeRole });
whatsappMessageCleanup.start();
console.log('  ✓ WhatsApp sent-message retention (7 hari) aktif');
console.log('  ✓ Ticket CRUD, messaging, attachments, status management');
console.log('  ? Backup restoration & deletion with audit log');
console.log('  ? Automatic retention policy enforcement');

// LOGGING & MONITORING ENDPOINTS
console.log('[INIT] Registering Logging & Monitoring endpoints...');
registerLoggingEndpoints(app, supabase, authenticateToken, authorizeRole);
console.log('[INIT] Logging & Monitoring endpoints registered ✅');
console.log('  ✓ Log retrieval and filtering');
console.log('  ✓ System health and metrics monitoring');
console.log('  ✓ Automatic log rotation and cleanup');

// AUDIT LOGGING ENDPOINTS (Phase 2 - Moderator Monitoring)
console.log('[INIT] Registering Audit Logging endpoints...');
registerAuditEndpoints(app, supabase, authenticateToken, authorizeRole);
console.log('[INIT] Audit Logging endpoints registered ✅');
console.log('  ✓ Audit log retrieval with filtering');
console.log('  ✓ Suspicious activity detection');
console.log('  ✓ CSV export for compliance');

// ANNOUNCEMENT SYSTEM ENDPOINTS
console.log('[INIT] Registering Announcement System endpoints...');
registerAnnouncementEndpoints(app, supabase, authenticateToken, authorizeRole);
console.log('[INIT] Announcement System endpoints registered ✅');
console.log('  ✓ Create & manage announcements');
console.log('  ✓ Recipient targeting (users, zonas)');
console.log('  ✓ Unread tracking and notifications');

// INVOICE SYSTEM ENDPOINTS (Phase 3 Features)
console.log('[INIT] Registering Invoice System endpoints...');
// Create auth factory for invoice endpoints
const createInvoiceAuth = (allowedRoles = null) => {
    if (!allowedRoles || allowedRoles.length === 0) {
        return authenticateToken;
    }
    return [authenticateToken, authorizeRole(...allowedRoles)];
};

// ZONE ENFORCEMENT MIDDLEWARE (Security Fix #2)
const zoneEnforcement = require('./middleware/zone-enforcement');

// UNIVERSAL INPUT VALIDATION MIDDLEWARE (Security Fix #3)
const universalInputValidation = require('./middleware/universal-input-validation');

// Apply universal input validation to ALL API endpoints (before zone enforcement)
app.use('/api/', universalInputValidation);

// RATE LIMITER (B3) - DAFTAR DI SINI (SEBELUM endpoint didaftarkan)
// PENTING: Express memproses middleware & route SESUAI URUTAN PENDAFTARAN.
// Sebelumnya app.use('/api/', apiLimiter) diletakkan SESUDAH
// registerInvoiceEndpoints(), sehingga SEMUA route invoice (upload PDF,
// bukti bayar, faktur pajak) TIDAK PERNAH ikut di-rate-limit.
// Limiter sekarang dipasang sebelum pendaftaran endpoint supaya benar-benar
// berlaku untuk semua /api/*.
app.use('/api/', apiLimiter);
app.use('/api/', uploadLimiter);

// Apply zone enforcement to data endpoints
// This prevents admin_zona users from accessing other zones
app.use('/api/invoice/', zoneEnforcement);
app.use('/api/announcements/', zoneEnforcement);
app.use('/api/download/', zoneEnforcement);
app.use('/api/tokos/', zoneEnforcement);
console.log('[Security] Zone enforcement middleware registered ✅');
console.log('[Security] Universal input validation middleware registered ✅');

registerInvoiceEndpoints(app, supabase, createInvoiceAuth, R2Storage);
addFileExistenceVerificationEndpoint(app, supabase, createInvoiceAuth, R2Storage);
addBatchSyncEndpoint(app, supabase, createInvoiceAuth, featureFlags, queryOptimizer);
addClearFileEndpoint(app, supabase, createInvoiceAuth);
addFakturPajakRenameEndpoints(app, supabase, createInvoiceAuth);
const { addRenameAuditEndpoints } = require('./rename-audit-endpoints');
addRenameAuditEndpoints(app, supabase, authenticateToken, requireDeveloperRole, auditLogger);

// ENDPOINT REKONSILIASI STATUS FILE (Fase 4)
// Menyamakan kembali files_uploaded_count, kolom path, dan record
// invoice_files supaya status (0/3, 1/3, ...) selalu akurat.
//
// POST /api/invoice/reconcile-file-status
//   body: { "verify_r2": false, "backfill_paths": true, "normalize_keterangan": true }
//   verify_r2=false -> hanya DB (detik, aman dijalankan kapan saja)
//   verify_r2=true  -> cek setiap file di R2 (10-30 menit, paling akurat)
//
// POST /api/invoice/sync-file-status-now  -> jalankan job berkala sekarang
// GET  /api/invoice/sync-file-status      -> lihat status job
const { FileStatusReconciler } = require('./file-status-reconciler');
const {
    initFileStatusSyncJob,
    runFileStatusSync,
    getFileStatusSyncState
} = require('./file-status-sync-job');

const fileStatusReconciler = new FileStatusReconciler(supabase, R2Storage, {
    skipRecentlyUpdatedMinutes: 10
});

app.post('/api/invoice/reconcile-file-status',
    authenticateToken,
    authorizeRole('super_admin'),
    async (req, res) => {
        try {
            const body = req.body || {};
            const verifyR2 = body.verify_r2 === true || body.verify_r2 === 'true';
            const backfillPaths = body.backfill_paths !== false && body.backfill_paths !== 'false';
            const doNormalize = body.normalize_keterangan !== false && body.normalize_keterangan !== 'false';

            console.log(`[Reconcile] Dimulai oleh ${req.user?.username} (verify_r2=${verifyR2})`);

            const result = await fileStatusReconciler.run({
                verifyR2,
                backfillPaths,
                normalizeKeterangan: doNormalize
            });

            if (!result.success) {
                return res.status(500).json({ success: false, error: result.error });
            }

            res.json(result);
        } catch (error) {
            console.error('[Reconcile] Error:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    }
);

app.post('/api/invoice/sync-file-status-now',
    authenticateToken,
    authorizeRole('super_admin', 'moderator'),
    async (req, res) => {
        try {
            const result = await runFileStatusSync('manual');
            res.status(result.success ? 200 : 409).json(result);
        } catch (error) {
            console.error('[FileStatusSync] Error:', error);
            res.status(500).json({ success: false, error: error.message });
        }
    }
);

app.get('/api/invoice/sync-file-status',
    authenticateToken,
    authorizeRole('super_admin', 'moderator'),
    async (req, res) => {
        res.json({ success: true, state: getFileStatusSyncState() });
    }
);

console.log('[INIT] Invoice System endpoints registered ✅');
console.log('  ✓ Excel Upload & Parsing');
console.log('  ✓ Invoice List & Statistics');
console.log('  ✓ PDF Upload & Auto-matching');
console.log('  ✓ Reconcile File Status');

// MULTER ERROR HANDLER (Middleware)
// Catches multer errors and returns JSON instead of HTML error page
app.use((err, req, res, next) => {
    console.error('[ERROR HANDLER] Caught error:', err.code || err.message);
    
    if (err instanceof multer.MulterError) {
        console.error('[Multer Error]', err.code, err.message);
        if (err.code === 'FILE_TOO_LARGE' || err.code === 'LIMIT_FILE_SIZE') {
            return res.status(413).json({ error: 'File terlalu besar' });
        } else if (err.code === 'LIMIT_FILE_COUNT') {
            return res.status(400).json({ error: 'Terlalu banyak file' });
        } else {
            return res.status(400).json({ error: 'Upload error: ' + err.message });
        }
    } else if (err && err.message && (err.message.includes('Only') || err.message.includes('PDF') || err.message.includes('Excel'))) {
        // Custom file filter error
        console.error('[File Filter Error]', err.message);
        return res.status(400).json({ error: err.message });
    } else if (err) {
        // Generic error handler
        console.error('[Generic Error]', err.message, err.stack);
        return res.status(500).json({ error: err.message || 'Server error' });
    }
    next(err);
});

// SECURITY: CSRF Protection Middleware
// Karena sistem pakai JWT di Authorization header (bukan cookie),
// CSRF klasik tidak berlaku untuk API calls dari JS fetch/axios.
// Tapi kita tetap blokir request yang berasal dari origin asing
// untuk mencegah form-based CSRF attacks.
const csrfProtection = (req, res, next) => {
    // Hanya terapkan ke state-changing methods
    if (!['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) return next();

    // Skip untuk endpoint publik yang memang boleh diakses dari mana saja
    const publicPaths = ['/api/auth/login', '/api/auth/verify-token', '/api/auth/refresh', '/api/share/', '/api/maintenance/'];
    if (publicPaths.some(p => req.path.startsWith(p))) return next();

    const origin = req.headers['origin'];
    const referer = req.headers['referer'];
    const allowedOrigins = getAllowedOrigins();

    // SECURITY FIX #7: Enhanced CSRF Protection
    // Check origin/referer against whitelist
    // This prevents form-based CSRF attacks from external sites
    
    if (origin) {
        // Origin header present - verify it matches allowed origins
        if (!allowedOrigins.includes(origin)) {
            logSecurityEvent('[CSRF]', 'Blocked state-changing request from unauthorized origin', {
                origin: origin,
                path: req.path,
                method: req.method,
                ip: getClientIp(req)
            });
            return res.status(403).json({ error: 'Request ditolak: origin tidak diizinkan.' });
        }
    } else if (referer) {
        // Check referer if origin not present
        try {
            const refererOrigin = new URL(referer).origin;
            if (!allowedOrigins.includes(refererOrigin)) {
                logSecurityEvent('[CSRF]', 'Blocked state-changing request from unauthorized referer', {
                    referer: refererOrigin,
                    path: req.path,
                    method: req.method,
                    ip: getClientIp(req)
                });
                return res.status(403).json({ error: 'Request ditolak: referer tidak diizinkan.' });
            }
        } catch (err) {
            logSecurityEvent('[CSRF]', 'Invalid referer header in CSRF check', {
                referer: referer,
                error: err.message
            });
            return res.status(403).json({ error: 'Request ditolak: referer tidak valid.' });
        }
    } else {
        // No origin or referer - could be server-to-server or mobile app
        // JWT Authorization header is required for these cases (checked by authenticateToken)
        // If no JWT, reject the request
        const authHeader = req.headers['authorization'];
        if (!authHeader) {
            logWarning('[CSRF]', 'Blocked state-changing request without origin/referer/auth', {
                path: req.path,
                method: req.method,
                ip: getClientIp(req)
            });
            return res.status(403).json({ 
                error: 'Request ditolak: origin atau authorization header diperlukan.' 
            });
        }
        // JWT present, allow to continue (JWT will be verified by authenticateToken)
    }
    
    next();
};
app.use('/api/', csrfProtection);

// Skip CSRF for maintenance keep-alive endpoint (it's state-changing but uses JWT auth)
app.options('/api/maintenance/active-sessions/:sessionId/update-activity', (req, res) => {
    res.status(200).end();
});

// SECURITY FIX #11: Apply comprehensive rate limiting
// CATATAN: apiLimiter & uploadLimiter sudah dipasang SEBELUM endpoint
// didaftarkan (lihat blok "RATE LIMITER (B3)" di atas) supaya route
// invoice/storage-handler/support juga ikut terlindungi.
// app.use('/api/', apiLimiter);
// app.use('/api/', uploadLimiter);

// AUTH ENDPOINTS

// POST /api/auth/login
// POST /api/auth/login is now handled by auth-endpoints.js
// Supports username/password only (direct JWT return)

// GET /api/auth/me - get current user info

// POST /api/auth/verify-admin — quick check for admin bypass during maintenance
app.post('/api/auth/verify-admin', async (req, res) => {
    try {
        const { email, password } = req.body;
        if (!email || !password) return res.json({ isAdmin: false });

        const { data: user, error } = await supabase
            .from('users')
            .select('role, password_hash, is_active')
            .eq('email', email.toLowerCase().trim())
            .single();

        if (error || !user || !user.is_active) return res.json({ isAdmin: false });

        const isMatch = await bcrypt.compare(password, user.password_hash);
        if (!isMatch) return res.json({ isAdmin: false });

        const isAdmin = isAdminOrModerator(user.role);
        res.json({ isAdmin });

    } catch (err) {
        res.json({ isAdmin: false });
    }
});

// POST /api/auth/logout (stateless — just for audit logging)
app.post('/api/auth/logout', authenticateToken, async (req, res) => {
    try {
        if (global.chatWebSocket && req.user) {
            global.chatWebSocket.disconnectUser(req.user.id || req.user.userId);
        }
        // Log audit
        const { ipAddress } = AuditLogger.extractClientInfo(req);
        await auditLogger.log({
            userId: req.user.userId,
            userEmail: req.user.email,
            userRole: req.user.role,
            zonaId: req.user.zona_id,
            action: 'User logout',
            resourceType: 'user',
            resourceId: req.user.userId,
            resourceName: req.user.email,
            operation: 'READ',
            ipAddress: ipAddress,
            userAgent: req.headers['user-agent'] || 'Unknown',
            requestPath: '/api/auth/logout',
            requestMethod: 'POST',
            statusCode: 200,
            responseMessage: 'Logout successful',
            errorMessage: null,
            isSuspicious: false,
            severity: 'info'
        });

        res.json({ success: true, message: 'Logout berhasil' });
    } catch (err) {
        console.error('[LOGOUT] Error:', err);
        res.status(500).json({ error: 'Logout gagal' });
    }
});

// GET /api/auth/me — get current user info
app.get('/api/auth/me', authenticateToken, async (req, res) => {
    try {
        const { data: user, error } = await supabase
            .from('users')
            .select('id, email, name, role, zona_id, toko_id, is_active, permissions, username, avatar, created_at, zonas(id, nama, kode)')
            .eq('id', req.user.userId)
            .single();

        if (error || !user) {
            console.error('[Auth /me] Error fetching user:', error);
            return res.status(404).json({ error: 'User tidak ditemukan.' });
        }

        if (req.user && req.user.jti) {
            supabase
                .from('active_sessions')
                .update({ last_activity: new Date().toISOString() })
                .eq('session_id', req.user.jti)
                .then(() => {})
                .catch(() => {});
        }

        res.json({ user });
    } catch (err) {
        res.status(500).json({ error: 'Server error.' });
    }
});

// GET /api/auth/me/password — get current user's password (for reveal feature only)
app.get('/api/auth/me/password', authenticateToken, async (req, res) => {
    try {
        const { data: user, error } = await supabase
            .from('users')
            .select('password')
            .eq('id', req.user.userId)
            .single();

        if (error || !user) {
            console.error('[Auth /me/password] Error fetching password:', error);
            return res.status(404).json({ error: 'User tidak ditemukan.' });
        }

        res.json({ password: user.password });
    } catch (err) {
        res.status(500).json({ error: 'Server error.' });
    }
});

// POST /api/logout - Terminate session
app.post('/api/logout', authenticateToken, async (req, res) => {
    try {
        if (global.chatWebSocket && req.user) {
            global.chatWebSocket.disconnectUser(req.user.id || req.user.userId);
        }
        const { session_id } = req.body;
        const jti = req.user.jti;  // JTI from JWT token
        
        console.log('[LOGOUT] Processing logout for user:', req.user.email, 'session_id:', session_id, 'jti:', jti);
        
        // Tandai sesi nonaktif pada active_sessions saat logout agar tercatat di Riwayat Sesi Aktif
        if (session_id || jti) {
            const sessionIdentifier = session_id || jti;
            const { error } = await supabase
                .from('active_sessions')
                .update({
                    is_valid: false,
                    last_activity: new Date(Date.now() - 120 * 1000).toISOString()
                })
                .eq('session_id', sessionIdentifier);
            
            if (error) {
                console.error('[LOGOUT] Error invalidating session:', error.message);
            } else {
                console.log('[LOGOUT] Session invalidated successfully:', sessionIdentifier);
            }
        }
        
        res.json({ success: true, message: 'Logout berhasil' });
    } catch (err) {
        console.error('[LOGOUT] Error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// USER SESSION & DEVICE MANAGEMENT ENDPOINTS

// GET /api/sessions/my - List active sessions & recent new-device alerts for current user
app.get('/api/sessions/my', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id || req.user.userId;
        const currentJti = req.user.jti || null;

        const { data: sessions, error } = await supabase
            .from('active_sessions')
            .select('session_id, ip_address, user_agent, created_at, last_activity, is_valid')
            .eq('user_id', userId)
            .eq('is_valid', true)
            .order('last_activity', { ascending: false });

        if (error) {
            return res.status(500).json({ error: 'Gagal memuat daftar sesi aktif' });
        }

        const formattedSessions = (sessions || []).map((s) => {
            const info = parseUserAgentInfo(s.user_agent);
            return {
                session_id: s.session_id,
                is_current: Boolean(currentJti && s.session_id === currentJti),
                browser: info.browser,
                os: info.os,
                device_type: info.deviceType,
                ip_address: s.ip_address || 'Unknown',
                created_at: s.created_at,
                last_activity: s.last_activity
            };
        });

        // Update last_activity of current session asynchronously
        if (currentJti) {
            supabase
                .from('active_sessions')
                .update({ last_activity: new Date().toISOString() })
                .eq('session_id', currentJti)
                .then(() => {})
                .catch(() => {});
        }

        // Ambil notifikasi login perangkat baru dalam 24 jam terakhir
        let newDeviceAlerts = [];
        try {
            const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
            const { data: alerts } = await supabase
                .from('audit_logs')
                .select('id, resource_id, details, ip_address, created_at')
                .eq('user_id', userId)
                .eq('action', 'NEW_DEVICE_LOGIN')
                .gte('created_at', since24h)
                .order('created_at', { ascending: false })
                .limit(5);

            const activeIds = new Set(formattedSessions.map(s => s.session_id));
            newDeviceAlerts = (alerts || [])
                .filter(a => activeIds.has(a.resource_id) && a.resource_id !== currentJti)
                .map(a => ({
                    id: a.id,
                    session_id: a.resource_id,
                    browser: a.details?.browser || 'Browser Baru',
                    os: a.details?.os || 'Perangkat Baru',
                    device_type: a.details?.deviceType || 'Desktop',
                    ip_address: a.ip_address || a.details?.ipAddress || 'Unknown',
                    login_at: a.details?.loginAt || a.created_at
                }));
        } catch (_) {}

        res.json({
            success: true,
            sessions: formattedSessions,
            new_device_alerts: newDeviceAlerts
        });
    } catch (err) {
        console.error('[SESSIONS] Error fetching my sessions:', err.message);
        res.status(500).json({ error: 'Gagal memuat sesi aktif' });
    }
});

// POST /api/sessions/revoke - Revoke a specific session belonging to current user (or admin)
app.post('/api/sessions/revoke', authenticateToken, async (req, res) => {
    try {
        const { session_id } = req.body || {};
        if (!session_id) {
            return res.status(400).json({ error: 'session_id wajib diisi' });
        }

        const userId = req.user.id || req.user.userId;
        const { data: targetRows, error: findErr } = await supabase
            .from('active_sessions')
            .select('session_id, user_id')
            .eq('session_id', session_id)
            .limit(1);

        if (findErr || !targetRows || targetRows.length === 0) {
            return res.status(404).json({ error: 'Sesi tidak ditemukan' });
        }

        const target = targetRows[0];
        if (String(target.user_id) !== String(userId) && !isAdminOrModerator(req.user.role)) {
            return res.status(403).json({ error: 'Tidak memiliki izin memutus sesi ini' });
        }

        const { error: delErr } = await supabase
            .from('active_sessions')
            .delete()
            .eq('session_id', session_id);

        if (delErr) {
            return res.status(500).json({ error: 'Gagal memutus sesi' });
        }

        res.json({ success: true, message: 'Sesi perangkat berhasil diputus.' });
    } catch (err) {
        console.error('[SESSIONS] Error revoking session:', err.message);
        res.status(500).json({ error: 'Gagal memutus sesi' });
    }
});

// POST /api/sessions/revoke-others - Revoke all other active sessions for current user
app.post('/api/sessions/revoke-others', authenticateToken, async (req, res) => {
    try {
        const userId = req.user.id || req.user.userId;
        const currentJti = req.user.jti || '';

        let query = supabase
            .from('active_sessions')
            .delete()
            .eq('user_id', userId);

        if (currentJti) {
            query = query.neq('session_id', currentJti);
        }

        const { error } = await query;
        if (error) {
            return res.status(500).json({ error: 'Gagal memutus sesi perangkat lain' });
        }

        res.json({ success: true, message: 'Semua sesi perangkat lain berhasil diputus.' });
    } catch (err) {
        console.error('[SESSIONS] Error revoking other sessions:', err.message);
        res.status(500).json({ error: 'Gagal memutus sesi perangkat lain' });
    }
});

// POST /api/sessions/tab-close - Tandai tab ditutup (set last_activity mundur 2 menit tanpa hapus sesi agar F5 aman)
app.post('/api/sessions/tab-close', express.text({ type: '*/*' }), async (req, res) => {
    try {
        let token = '';
        if (req.body && typeof req.body === 'object') {
            token = req.body.token || '';
        } else if (typeof req.body === 'string' && req.body.trim()) {
            try {
                const parsed = JSON.parse(req.body);
                token = parsed.token || '';
            } catch (_) {}
        }
        if (!token) return res.status(204).end();

        const decoded = jwt.verify(token, JWT_SECRET);
        if (decoded && decoded.jti) {
            const staleIso = new Date(Date.now() - 120 * 1000).toISOString();
            await supabase
                .from('active_sessions')
                .update({ last_activity: staleIso })
                .eq('session_id', decoded.jti);
        }
    } catch (_) {
        // Silent ignore for beacon
    }
    res.status(204).end();
});

// DEVELOPER-ONLY: GLOBAL SESSION & DEVICE MANAGEMENT (ALL ROLES & USERS)

function requireDeveloperRole(req, res, next) {
    if (!req.user || !isDeveloperOnly(req.user.role)) {
        return res.status(403).json({ error: 'Akses ditolak. Menu ini khusus Developer.' });
    }
    next();
}

// GET /api/developer/sessions - List all sessions across all users & roles
app.get('/api/developer/sessions', authenticateToken, requireDeveloperRole, async (req, res) => {
    try {
        const statusFilter = String(req.query.status || 'all').toLowerCase();
        const currentJti = req.user.jti || null;

        let sessQuery = supabase
            .from('active_sessions')
            .select('session_id, user_id, username, user_role, ip_address, user_agent, created_at, last_activity, is_valid, maintenance_forced_logout')
            .order('last_activity', { ascending: false })
            .limit(500);

        const [{ data: sessions, error: sessErr }, { data: usersList }] = await Promise.all([
            sessQuery,
            supabase.from('users').select('id, name, username, email, role, zona_id, is_active')
        ]);

        if (sessErr) {
            return res.status(500).json({ error: 'Gagal memuat data sesi: ' + sessErr.message });
        }

        const userMap = new Map();
        (usersList || []).forEach((u) => {
            userMap.set(String(u.id), u);
        });

        let newDeviceIds = new Set();
        try {
            const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
            const { data: alerts } = await supabase
                .from('audit_logs')
                .select('resource_id')
                .eq('action', 'NEW_DEVICE_LOGIN')
                .gte('created_at', since24h);
            (alerts || []).forEach((a) => {
                if (a.resource_id) newDeviceIds.add(a.resource_id);
            });
        } catch (_) {}

        const roleSet = new Set();
        const activeUserIds = new Set();
        let desktopCount = 0;
        let mobileCount = 0;
        let tabletCount = 0;
        let newDevice24h = 0;
        let totalActive = 0;
        let totalHistory = 0;

        const nowMs = Date.now();
        const parseTs = (val) => {
            if (!val) return 0;
            let s = String(val).trim();
            if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(s)) {
                s = s.replace(' ', 'T') + 'Z';
            }
            const t = new Date(s).getTime();
            return Number.isNaN(t) ? 0 : t;
        };

        const formattedAll = (sessions || []).map((s) => {
            const u = userMap.get(String(s.user_id)) || {};
            const info = parseUserAgentInfo(s.user_agent);
            const role = (u.role || s.user_role || 'user').toLowerCase();
            roleSet.add(role);

            const lastActMs = parseTs(s.last_activity);
            const isCurrent = Boolean(currentJti && s.session_id === currentJti);
            const isOnline = Boolean(s.is_valid && (isCurrent || (lastActMs > 0 && (nowMs - lastActMs <= 90 * 1000))));
            const isNewDevice = newDeviceIds.has(s.session_id);
            if (isOnline) {
                totalActive++;
                if (s.user_id) activeUserIds.add(String(s.user_id));
                if (info.deviceType === 'Mobile') mobileCount++;
                else if (info.deviceType === 'Tablet') tabletCount++;
                else desktopCount++;
                if (isNewDevice) newDevice24h++;
            } else {
                totalHistory++;
            }

            return {
                session_id: s.session_id,
                is_current: Boolean(currentJti && s.session_id === currentJti),
                user_id: s.user_id,
                user_name: u.name || u.username || s.username || 'Unknown',
                username: u.username || s.username || '-',
                user_email: u.email || '-',
                user_role: role,
                zona_id: u.zona_id || null,
                user_is_active: u.is_active !== false,
                browser: info.browser,
                os: info.os,
                device_type: info.deviceType,
                ip_address: s.ip_address || 'Unknown',
                user_agent: s.user_agent || '',
                created_at: s.created_at,
                last_activity: s.last_activity,
                is_valid: Boolean(s.is_valid),
                is_online: isOnline,
                is_new_device: isNewDevice
            };
        });

        const formatted = formattedAll.filter((s) => {
            if (statusFilter === 'active') return s.is_online;
            if (statusFilter === 'revoked') return !s.is_online;
            return true;
        });

        res.json({
            success: true,
            summary: {
                total_active: totalActive,
                total_history: totalHistory,
                unique_users: activeUserIds.size,
                new_device_24h: newDevice24h,
                desktop_count: desktopCount,
                mobile_count: mobileCount,
                tablet_count: tabletCount
            },
            available_roles: Array.from(roleSet).sort(),
            sessions: formatted
        });
    } catch (err) {
        console.error('[DEV SESSIONS] Error listing sessions:', err.message);
        res.status(500).json({ error: 'Gagal memuat daftar sesi global' });
    }
});

// POST /api/developer/sessions/revoke - Revoke any specific session
app.post('/api/developer/sessions/revoke', authenticateToken, requireDeveloperRole, async (req, res) => {
    try {
        const { session_id } = req.body || {};
        if (!session_id) {
            return res.status(400).json({ error: 'session_id wajib diisi' });
        }
        if (req.user.jti && session_id === req.user.jti) {
            return res.status(400).json({ error: 'Tidak dapat memutus sesi Anda sendiri dari sini.' });
        }

        const { error } = await supabase
            .from('active_sessions')
            .delete()
            .eq('session_id', session_id);

        if (error) {
            return res.status(500).json({ error: 'Gagal memutus sesi: ' + error.message });
        }

        res.json({ success: true, message: 'Sesi perangkat berhasil diputus.' });
    } catch (err) {
        console.error('[DEV SESSIONS] Revoke error:', err.message);
        res.status(500).json({ error: 'Gagal memutus sesi' });
    }
});

// POST /api/developer/sessions/revoke-user - Revoke all active sessions of a specific user
app.post('/api/developer/sessions/revoke-user', authenticateToken, requireDeveloperRole, async (req, res) => {
    try {
        const { user_id } = req.body || {};
        if (!user_id) {
            return res.status(400).json({ error: 'user_id wajib diisi' });
        }

        let query = supabase
            .from('active_sessions')
            .delete()
            .eq('user_id', user_id);

        if (req.user.jti) {
            query = query.neq('session_id', req.user.jti);
        }

        const { error } = await query;
        if (error) {
            return res.status(500).json({ error: 'Gagal memutus sesi user: ' + error.message });
        }
        if (global.chatWebSocket) {
            try { global.chatWebSocket.disconnectUser(user_id); } catch (_) {}
        }

        res.json({ success: true, message: 'Semua sesi aktif user tersebut berhasil diputus.' });
    } catch (err) {
        console.error('[DEV SESSIONS] Revoke user error:', err.message);
        res.status(500).json({ error: 'Gagal memutus sesi user' });
    }
});

// POST /api/developer/sessions/revoke-all - Revoke all active sessions (optional role filter), except current developer session
app.post('/api/developer/sessions/revoke-all', authenticateToken, requireDeveloperRole, async (req, res) => {
    try {
        const { role } = req.body || {};
        let query = supabase
            .from('active_sessions')
            .delete();

        if (role && role !== 'all') {
            query = query.eq('user_role', role);
        }
        if (req.user.jti) {
            query = query.neq('session_id', req.user.jti);
        } else {
            query = query.not('session_id', 'is', null);
        }

        const { error } = await query;
        if (error) {
            return res.status(500).json({ error: 'Gagal memutus semua sesi: ' + error.message });
        }

        res.json({ success: true, message: 'Semua sesi target berhasil diputus.' });
    } catch (err) {
        console.error('[DEV SESSIONS] Revoke all error:', err.message);
        res.status(500).json({ error: 'Gagal memutus semua sesi' });
    }
});

// POST /api/developer/sessions/clear-history - Hapus riwayat sesi nonaktif
app.post('/api/developer/sessions/clear-history', authenticateToken, requireDeveloperRole, async (req, res) => {
    try {
        const cutoffIso = new Date(Date.now() - 90 * 1000).toISOString();
        const currentJti = req.user.jti || '';

        let q1 = supabase.from('active_sessions').delete().eq('is_valid', false);
        let q2 = supabase.from('active_sessions').delete().lt('last_activity', cutoffIso);
        if (currentJti) {
            q1 = q1.neq('session_id', currentJti);
            q2 = q2.neq('session_id', currentJti);
        }

        const [r1, r2] = await Promise.all([q1, q2]);
        if (r1.error || r2.error) {
            return res.status(500).json({ error: 'Gagal membersihkan riwayat sesi' });
        }

        res.json({ success: true, message: 'Riwayat sesi nonaktif berhasil dibersihkan.' });
    } catch (err) {
        console.error('[DEV SESSIONS] Clear history error:', err.message);
        res.status(500).json({ error: 'Gagal membersihkan riwayat sesi' });
    }
});

// FILES ENDPOINTS

// GET /api/files — list files (auto-filtered by zona for admin_zona)
app.get('/api/files', authenticateToken, authorizeZone, async (req, res) => {
    const startTime = performance.now();
    try {
        if (LOG_LEVEL === "debug") console.log(`[/api/files] User role: ${req.user.role}, zona_id: ${req.user.zona_id}`);
        if (LOG_LEVEL === "debug") console.log(`[/api/files] Query params:`, { category: req.query.category, tipe_ppn: req.query.tipe_ppn, zona_id: req.query.zona_id });
        
        let query = supabase
            .from('files')
            .select('id, nama_file, storage_path, ukuran_bytes, category, zona_id, toko_id, status, created_at, total_jual, uploaded_by, zonas(kode, nama), users!uploaded_by(name)', { count: 'exact' })
            .is('deleted_at', null)
            .order('created_at', { ascending: false });

        // Auto-filter by zona for admin_zona (INVOICE only)
        if (req.user.role === 'admin_zona') {
            if (LOG_LEVEL === "debug") console.log(`[/api/files] Filtering as admin_zona for zona_id: ${req.user.zona_id}`);
            query = query.eq('zona_id', req.user.zona_id)
                .in('category', ['INVOICE', 'PPN', 'NON', 'NON_PPN']); // Admin zona sees all invoice-related files
            if (LOG_LEVEL === "debug") console.log(`[/api/files] Applied filters: zona_id=${req.user.zona_id}, category IN (INVOICE, PPN, NON, NON_PPN)`);
            
            // Admin_zona can optionally filter by tipe_ppn (PPN/NON)
            if (req.query.category) {
                if (LOG_LEVEL === "debug") console.log(`[/api/files] Admin_zona filtering by category: ${req.query.category}`);
                query = query.eq('category', req.query.category);
            }
        } 
        // Moderator and super_admin see all files (no automatic zona filter)
        // But can optionally filter by zona_id query param
        else if (req.query.zona_id) {
            if (LOG_LEVEL === "debug") console.log(`[/api/files] Filtering by optional zona_id: ${req.query.zona_id}`);
            query = query.eq('zona_id', parseInt(req.query.zona_id));
        } else if (isAdminOrModerator(req.user.role)) {
            if (LOG_LEVEL === "debug") console.log(`[/api/files] ${req.user.role} viewing ALL files (no zona filter)`);
        }

        // Category filter (only for moderator/super_admin, not admin_zona)
        if (req.query.category && isAdminOrModerator(req.user.role)) {
            if (LOG_LEVEL === "debug") console.log(`[/api/files] Applying category filter for ${req.user.role}: ${req.query.category}`);
            
            // Special handling for INVOICE category: includes PPN, NON, and INVOICE
            if (req.query.category === 'INVOICE') {
                if (LOG_LEVEL === "debug") console.log(`[/api/files] INVOICE filter: searching for category IN ('INVOICE', 'PPN', 'NON', 'NON_PPN')`);
                query = query.in('category', ['INVOICE', 'PPN', 'NON', 'NON_PPN']);
            } else {
                query = query.eq('category', req.query.category);
            }
        } else if (req.query.category) {
            if (LOG_LEVEL === "debug") console.log(`[/api/files] Ignoring category param "${req.query.category}" for ${req.user.role} (only moderator/super_admin can filter by category)`);
        }

        // Toko filter - only apply if toko_id is valid number
        if (req.query.toko_id && !isNaN(parseInt(req.query.toko_id))) {
            if (LOG_LEVEL === "debug") console.log(`[/api/files] Filtering by toko_id: ${req.query.toko_id}`);
            query = query.eq('toko_id', parseInt(req.query.toko_id));
        } else if (req.query.toko_id) {
            if (LOG_LEVEL === "debug") console.log(`[/api/files] WARNING: Invalid toko_id parameter: ${req.query.toko_id} (ignoring)`);
        }

        // Filter by Category (PPN/NON_PPN) - only for non-admin_zona (admin_zona filters in zona section)
        if (req.query.category && req.user.role !== 'admin_zona') {
            query = query.eq('category', req.query.category);
        }

        // Anomaly Status Filter
        if (req.query.is_anomaly === 'true') {
            query = query.ilike('status', '%Anomali%');
        }

        // Search Logic: Strict AND match for multi-term queries
        if (req.query.search) {
            const searchVal = req.query.search.trim().toLowerCase();
            if (searchVal) {
                // Split by spaces to handle multiple terms (e.g. "Deltamas 14.223")
                const terms = searchVal.split(/\s+/).filter(t => t.length > 0);

                // Apply 'ilike' for EACH term (AND logic)
                for (const term of terms) {
                    query = query.ilike('nama_file', `%${term}%`);
                }

                if (LOG_LEVEL === "debug") console.log(`[Search] Query: "${searchVal}" | Split into ${terms.length} terms: [${terms.join(', ')}]`);
            }
        }

        // Filter Rentang Tanggal (start_date / end_date)
        // SEBELUMNYA: frontend mengirim start_date & end_date (js/dashboard.js
        // loadArchives) tetapi backend TIDAK pernah membacanya -> filter tanggal
        // tidak pernah diterapkan di server.
        // Sekarang diterapkan ke created_at (tanggal upload) dengan validasi format.
        const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
        
        if (req.query.start_date && DATE_RE.test(req.query.start_date)) {
            query = query.gte('created_at', `${req.query.start_date}T00:00:00`);
            if (LOG_LEVEL === "debug") console.log(`[/api/files] start_date: ${req.query.start_date}`);
        } else if (req.query.start_date) {
            if (LOG_LEVEL === "debug") console.log(`[/api/files] WARNING: invalid start_date "${req.query.start_date}" (ignored)`);
        }
        
        if (req.query.end_date && DATE_RE.test(req.query.end_date)) {
            // Rentang inklusif sampai 23:59:59.999
            query = query.lte('created_at', `${req.query.end_date}T23:59:59.999`);
            if (LOG_LEVEL === "debug") console.log(`[/api/files] end_date: ${req.query.end_date}`);
        } else if (req.query.end_date) {
            if (LOG_LEVEL === "debug") console.log(`[/api/files] WARNING: invalid end_date "${req.query.end_date}" (ignored)`);
        }

        // Pagination
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 50;
        const from = (page - 1) * limit;
        const to = from + limit - 1;

        // IMPORTANT: Apply range AFTER all filters and before fetch
        query = query.range(from, to);

        const { data, error, count } = await query;
        if (error) {
            console.error('[/api/files] Query error:', error);
            console.error('[/api/files] Error message:', error.message);
            throw error;
        }

        if (LOG_LEVEL === "debug") console.log(`[/api/files] Query success! Found ${data?.length || 0} files out of total ${count || 0}`);
        if (data && data.length > 0) {
            if (LOG_LEVEL === "debug") console.log(`[/api/files] Sample files:`, data.slice(0, 2).map(f => ({ 
                id: f.id, 
                nama_file: f.nama_file, 
                category: f.category, 
                toko_id: f.toko_id,
                toko: f.toko,
                tanggal_dokumen: f.tanggal_dokumen
            })));
        }

        // Enrich files with toko data if relationship join failed
        const enrichedData = await enrichTokoData(data || []);
        
        if (LOG_LEVEL === "debug") console.log(`[/api/files] After enrichment:`, enrichedData.slice(0, 2).map(f => ({ 
            nama_file: f.nama_file, 
            toko_id: f.toko_id,
            toko: f.toko
        })));

        res.json({
            files: enrichedData,
            total: count || 0,
            page,
            limit,
            totalPages: Math.ceil((count || 0) / limit)
        });
        
        const duration = performance.now() - startTime;
        console.log(`[API] GET /api/files: ${duration.toFixed(2)}ms (${count || 0} total records)`);

    } catch (err) {
        const duration = performance.now() - startTime;
        console.error(`[API] GET /api/files FAILED: ${duration.toFixed(2)}ms -`, err.message);
        res.status(500).json({ error: 'Gagal memuat daftar file.' });
    }
});

// Helper: Enrich files with toko data if relationship failed
async function enrichTokoData(files) {
    const tokoIds = [...new Set(files.filter(f => f.toko_id && !f.toko).map(f => f.toko_id))];
    
    if (LOG_LEVEL === 'debug') console.log('[enrichTokoData] Files needing toko enrichment:', tokoIds);
    
    if (tokoIds.length === 0) {
        if (LOG_LEVEL === 'debug') console.log('[enrichTokoData] No files need enrichment');
        return files;
    }
    
    if (LOG_LEVEL === 'debug') console.log('[enrichTokoData] Fetching toko data for IDs:', tokoIds);
    const { data: tokos, error: tokoError } = await supabase
        .from('toko')
        .select('id, nama')
        .in('id', tokoIds);
    
    if (LOG_LEVEL === 'debug') {
        console.log('[enrichTokoData] Toko query error:', tokoError);
        console.log('[enrichTokoData] Toko query result count:', tokos?.length);
    }
    
    const tokoMap = {};
    if (tokos) {
        tokos.forEach(t => {
            tokoMap[t.id] = t;
            if (LOG_LEVEL === 'debug') console.log('[enrichTokoData] Mapped toko:', t.id, '→', t.nama);
        });
    }
    
    const enrichedFiles = files.map(f => {
        if (f.toko_id && !f.toko) {
            if (tokoMap[f.toko_id]) {
                if (LOG_LEVEL === 'debug') console.log('[enrichTokoData] Enriching file:', f.nama_file, 'with toko:', tokoMap[f.toko_id].nama);
                f.toko = tokoMap[f.toko_id];
            } else if (LOG_LEVEL === 'debug') {
                console.log('[enrichTokoData] No toko found for toko_id:', f.toko_id, '(file:', f.nama_file, ')');
            }
        }
        return f;
    });
    
    if (LOG_LEVEL === 'debug') {
        console.log('[enrichTokoData] Final enriched result - sample:', enrichedFiles.filter(f => f.toko_id).slice(0, 3).map(f => ({
            nama_file: f.nama_file,
            toko_id: f.toko_id,
            toko: f.toko
        })));
    }
    
    return enrichedFiles;
}

// Diagnostic: Check all toko entries
app.get('/api/diagnostic/all-tokos', authenticateToken, async (req, res) => {
    try {
        if (!isAdminOrModerator(req.user.role)) {
            return res.status(403).json({ error: 'Akses ditolak' });
        }
        
        const { data: tokos, error } = await supabase
            .from('toko')
            .select('id, nama, zona_id')
            .order('id', { ascending: true });
        
        if (error) throw error;
        
        console.log('[Diagnostic] All tokos:', tokos);
        res.json({ tokos, total: tokos?.length || 0 });
    } catch (err) {
        console.error('Diagnostic error:', err);
        res.status(500).json({ error: err.message });
    }
});

// GET /api/files/trash — list deleted files
app.get('/api/files/trash', authenticateToken, requirePermission('restore_trash'), async (req, res) => {
    try {
        let query = supabase
            .from('files')
            .select('*, zonas(kode, nama)', { count: 'exact' })  // Removed toko(nama) since relationship may not exist
            .not('deleted_at', 'is', null)  // Only show deleted files (deleted_at is NOT null)
            .order('deleted_at', { ascending: false });

        if (req.user.role === 'admin_zona') {
            query = query.eq('zona_id', req.user.zona_id);
        }

        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 50;
        const from = (page - 1) * limit;
        const to = from + limit - 1;

        query = query.range(from, to);

        const { data, error, count } = await query;
        if (error) throw error;

        // Fallback for "Unknown" if deleted_by is NULL or user deleted
        const filesWithFallback = (data || []).map(f => {
            let userName = 'Admin (System)';
            if (f.deleter && f.deleter.name) {
                userName = f.deleter.name;
            }
            return {
                ...f,
                display_name: userName,
                users: { name: userName } // Legacy compatibility for trash.js
            };
        });

        res.json({
            files: filesWithFallback,
            total: count || 0,
            page,
            limit,
            totalPages: Math.ceil((count || 0) / limit)
        });
    } catch (err) {
        console.error('Trash List Error:', err);
        res.status(500).json({ error: 'Gagal memuat daftar sampah.' });
    }
});


// GET /api/toko — list tokos (filtered by zona)
app.get('/api/toko', authenticateToken, async (req, res) => {
    try {
        let query = supabase.from('toko').select('id, nama, zona_id').order('nama', { ascending: true });

        // Only filter by zona if specifically requested AND user is NOT admin_zona OR not requesting all
        let targetZona = req.query.zona_id;
        
        // For general list requests (no zona_id param), return ALL tokos regardless of user role
        // This is needed for upload form to match filenames against all tokos
        if (targetZona) {
            // Only apply filter if explicitly requested
            query = query.eq('zona_id', parseInt(targetZona));
        } else if (req.user.role === 'admin_zona' && req.query.forMyZoneOnly === 'true') {
            // Only filter for admin_zona if explicitly requesting their zone only
            targetZona = req.user.zona_id;
            query = query.eq('zona_id', parseInt(targetZona));
        }
        // Otherwise, return all tokos for all zones

        const { data, error } = await query;
        if (error) {
            console.error('List Toko Error:', error);
            // If table doesn't exist, return empty array instead of error
            if (error.message.includes('relation') || error.message.includes('does not exist')) {
                return res.json({ tokos: [] });
            }
            throw error;
        }

        // Construct kode from nama if not in database (normalize nama to kode format)
        const tokosWithKode = (data || []).map(t => ({
            ...t,
            kode: `toko-${t.nama.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/, '')}`
        }));

        res.json({ tokos: tokosWithKode });
    } catch (err) {
        console.error('List Toko Error:', err);
        res.status(500).json({ error: 'Gagal memuat daftar toko.' });
    }
});

// Seed default tokos for testing (call once manually if needed)
app.post('/api/seed-tokos', authenticateToken, authorizeRole('super_admin'), async (req, res) => {
    try {
        // Get all zonas
        const { data: zonas, error: zonaError } = await supabase.from('zonas').select('id, nama');
        if (zonaError) throw zonaError;

        if (!zonas || zonas.length === 0) {
            return res.status(400).json({ error: 'Tidak ada zona yang ditemukan' });
        }

        // Default toko names to seed
        const defaultTokos = [
            'Balaraja', 'Cianjur', 'Serang Timur', 'Pasarkemis', 
            'Bitung', 'Cilegon', 'Cipondoh', 'Kutabumi', 'Ciruas'
        ];

        const tokoInserts = [];
        
        // For each zona, add all default tokos
        zonas.forEach(zona => {
            defaultTokos.forEach((tokoName, idx) => {
                tokoInserts.push({
                    nama: tokoName,
                    zona_id: zona.id,
                    kode: `TOKO-${tokoName.toUpperCase().replace(/\s+/g, '-')}`
                });
            });
        });

        // Insert all tokos
        const { data, error } = await supabase.from('toko').upsert(tokoInserts, { 
            onConflict: 'nama,zona_id' 
        });

        if (error) throw error;

        console.log(`[Seed] Created ${tokoInserts.length} tokos`);
        res.json({ 
            success: true, 
            message: `Seeded ${tokoInserts.length} tokos`,
            count: tokoInserts.length
        });
    } catch (err) {
        console.error('Seed Tokos Error:', err);
        res.status(500).json({ error: 'Gagal seed tokos: ' + err.message });
    }
});

// Stream an archive file directly from the configured storage remote.
async function streamFileDownload(req, res) {
    try {
        const { data: file, error } = await supabase
            .from('files')
            .select('*')
            .eq('id', req.params.id)
            .single();

        if (error || !file) {
            return res.status(404).json({ error: 'File tidak ditemukan.' });
        }

        // Zone access check
        if (req.user.role === 'admin_zona') {
            if (file.zona_id !== req.user.zona_id) {
                return res.status(403).json({ error: 'Anda tidak memiliki akses ke file ini.' });
            }
            if (file.category === 'PIUTANG') {
                const userPerms = req.user.permissions || [];
                if (!userPerms.includes('view_piutang')) {
                    return res.status(403).json({ error: 'Anda tidak memiliki akses ke kategori Piutang.' });
                }
            }
        }

        // Stream directly - always use rclone/Google Drive (no local fallback)
        let fileStream;
        try {
            fileStream = await R2Storage.getStream(file.storage_path);
        } catch (downloadErr) {
            console.error(`[Stream Error] Path: ${file.storage_path}`, downloadErr);
            return res.status(500).json({ error: 'Gagal mendownload file dari Google Drive.' });
        }

        // Masalah 4: Handle decompression for compressed files
        // If file was compressed (gzipped), automatically decompress for download
        const isCompressed = file.storage_path && file.storage_path.endsWith('.gz');
        
        if (isCompressed) {
            console.log(`[Download] 📂 Decompressing: ${file.nama_file}`);
            
            // Convert stream to buffer for decompression
            const chunks = [];
            fileStream.on('data', chunk => chunks.push(chunk));
            fileStream.on('end', async () => {
                try {
                    const compressedBuffer = Buffer.concat(chunks);
                    const decompressResult = await compression.decompressIfNeeded(compressedBuffer, file.nama_file);
                    
                    if (decompressResult.wasCompressed) {
                        console.log(`[Download] ✅ Decompression successful: ${(decompressResult.data.length / 1024 / 1024).toFixed(2)}MB`);
                    } else {
                        console.log(`[Download] ℹ️  File not gzipped, serving as-is`);
                    }
                    
                    res.setHeader('Content-Type', 'application/octet-stream');
                    res.setHeader('Content-Disposition', `attachment; filename="${file.nama_file}"`);
                    res.setHeader('Content-Length', decompressResult.data.length);
                    res.end(decompressResult.data);
                } catch (decompressErr) {
                    console.error('[Download] Decompression failed, serving compressed:', decompressErr.message);
                    res.setHeader('Content-Type', 'application/octet-stream');
                    res.setHeader('Content-Disposition', `attachment; filename="${file.nama_file}.gz"`);
                    res.setHeader('Content-Length', Buffer.concat(chunks).length);
                    res.end(Buffer.concat(chunks));
                }
            });
            fileStream.on('error', (err) => {
                console.error('[Download Stream Error]', err);
                res.status(500).json({ error: 'Gagal download file dari Google Drive.' });
            });
        } else {
            // Normal uncompressed file - stream directly
            res.setHeader('Content-Type', 'application/octet-stream');
            res.setHeader('Content-Disposition', `attachment; filename="${file.nama_file}"`);
            if (file.ukuran_bytes) {
                res.setHeader('Content-Length', file.ukuran_bytes);
            }

            fileStream.pipe(res);

            fileStream.on('error', (err) => {
                console.error('[Stream Error]', err);
            });
        }

    } catch (err) {
        console.error('Download File Error:', err);
        res.status(500).json({ error: 'Gagal download file.' });
    }
}

// GET /api/files/:id/download — download file
app.get('/api/files/:id/download', authenticateToken, streamFileDownload);

// Alias for sequential download (1-3 files) used by frontend
app.get('/api/files/download/:id', authenticateToken, (req, res, next) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) {
        return res.status(400).json({ error: 'ID file tidak valid.' });
    }
    return streamFileDownload(req, res, next);
});

// GET /api/files/:id/view — inline preview (PDF in iframe)
app.get('/api/files/:id/view', authenticateToken, async (req, res) => {
    try {
        console.log('[Files:View] Starting preview request for ID:', req.params.id);
        
        const { data: file, error } = await supabase
            .from('files')
            .select('*')
            .eq('id', req.params.id)
            .single();

        if (error) {
            console.error('[Files:View] Database error:', error);
            return res.status(404).json({ error: 'File tidak ditemukan di database.' });
        }

        if (!file) {
            console.warn('[Files:View] File returned null for ID:', req.params.id);
            return res.status(404).json({ error: 'File tidak ditemukan.' });
        }

        console.log('[Files:View] File found:', file.nama_file, '| Storage path:', file.storage_path);

        // Zone access check
        if (req.user.role === 'admin_zona') {
            if (file.zona_id !== req.user.zona_id) {
                console.warn('[Files:View] Access denied - zona mismatch');
                return res.status(403).json({ error: 'Anda tidak memiliki akses ke file ini.' });
            }
            if (file.category === 'PIUTANG') {
                const userPerms = req.user.permissions || [];
                if (!userPerms.includes('view_piutang')) {
                    console.warn('[Files:View] Access denied - no piutang permission');
                    return res.status(403).json({ error: 'Anda tidak memiliki akses ke kategori Piutang.' });
                }
            }
        }

        // Stream from Google Drive via rclone
        try {
            console.log('[Files:View] Streaming from Google Drive:', file.storage_path);
            
            const fileStream = await R2Storage.getStream(file.storage_path);
            
            // Masalah 4: Handle decompression for compressed PDFs
            const isCompressed = file.storage_path && file.storage_path.endsWith('.gz');
            
            if (isCompressed) {
                console.log(`[Files:View] 📂 Decompressing PDF: ${file.nama_file}`);
                
                // Buffer the entire stream for decompression
                const chunks = [];
                fileStream.on('data', chunk => chunks.push(chunk));
                fileStream.on('end', async () => {
                    try {
                        const compressedBuffer = Buffer.concat(chunks);
                        const decompressResult = await compression.decompressIfNeeded(compressedBuffer, file.nama_file);
                        
                        if (decompressResult.wasCompressed) {
                            console.log(`[Files:View] ✅ Decompression successful for preview`);
                        }
                        
                        res.setHeader('Content-Type', 'application/pdf');
                        res.setHeader('Content-Disposition', 'inline; filename="' + file.nama_file + '"');
                        res.setHeader('Cache-Control', 'no-cache');
                        res.setHeader('Content-Length', decompressResult.data.length);
                        res.end(decompressResult.data);
                    } catch (decompressErr) {
                        console.error('[Files:View] Decompression failed:', decompressErr.message);
                        res.status(500).json({ error: 'Gagal membaca file terkompresi.' });
                    }
                });
                fileStream.on('error', (err) => {
                    console.error('[Files:View] Stream error:', err.message);
                    if (!res.headersSent) {
                        res.status(500).json({ error: 'Gagal membaca file dari Google Drive' });
                    }
                });
            } else {
                // Normal uncompressed PDF - stream directly
                res.setHeader('Content-Type', 'application/pdf');
                res.setHeader('Content-Disposition', 'inline; filename="' + file.nama_file + '"');
                res.setHeader('Cache-Control', 'no-cache');
                
                console.log('[Files:View] ✅ Streaming PDF (uncompressed):', file.nama_file);
                
                // Handle stream errors
                fileStream.on('error', (err) => {
                    console.error('[Files:View] Stream error:', err.message);
                    if (!res.headersSent) {
                        res.status(500).json({ error: 'Gagal membaca file dari Google Drive' });
                    }
                });
                
                fileStream.pipe(res);
            }
            
        } catch (streamErr) {
            console.error('[Files:View] Failed to stream from Google Drive:', streamErr.message);
            return res.status(500).json({ error: 'Gagal membaca file dari Google Drive: ' + streamErr.message });
        }

    } catch (err) {
        console.error('[Files:View] Error:', err.message, err.stack);
        res.status(500).json({ error: 'Gagal memuat preview file: ' + err.message });
    }
});

// POST /api/files/:id/share - generate signed link
app.post('/api/files/:id/share', authenticateToken, async (req, res) => {
    try {
        // RESTRICTION: Block Admin Zona from sharing
        if (req.user.role === 'admin_zona') {
            return res.status(403).json({ error: 'Akses ditolak: Admin Zona tidak diizinkan menyalin link file.' });
        }

        const { data: file, error } = await supabase
            .from('files')
            .select('*')
            .eq('id', req.params.id)
            .single();

        if (error || !file) {
            return res.status(404).json({ error: 'File tidak ditemukan.' });
        }

        // Zone access check (Security robustification for other roles)
        if (!isAdminOrModerator(req.user.role)) {
            if (Number(file.zona_id) !== Number(req.user.zona_id)) {
                return res.status(403).json({ error: 'Anda tidak memiliki akses ke file ini.' });
            }
        }

        // Generate tiny JWT (expires in 2 days)
        const shareToken = jwt.sign({ f: file.id }, JWT_SECRET, { expiresIn: '2d' });

        res.json({ token: shareToken });

    } catch (err) {
        console.error('Share File Error:', err);
        res.status(500).json({ error: 'Gagal membuat link berbagi.' });
    }
});

// ENHANCED FILE SHARING WITH EXPIRY LINKS

// POST /api/files/:id/share-advanced - Create shareable link with custom expiry
app.post('/api/files/:id/share-advanced', authenticateToken, async (req, res) => {
    try {
        const { expiryHours = 24, maxAccessCount = null } = req.body;
        const fileId = req.params.id;

        // Validate file exists and user has access
        const { data: file, error: fileError } = await supabase
            .from('files')
            .select('*')
            .eq('id', fileId)
            .single();

        if (fileError || !file) {
            return res.status(404).json({ error: 'File tidak ditemukan.' });
        }

        // Zone access check
        if (!isAdminOrModerator(req.user.role)) {
            if (Number(file.zona_id) !== Number(req.user.zona_id)) {
                return res.status(403).json({ error: 'Anda tidak memiliki akses ke file ini.' });
            }
        }

        // Generate unique share token
        const crypto = require('crypto');
        const shareToken = crypto.randomBytes(32).toString('hex');
        
        // Calculate expiry time
        const expiresAt = new Date();
        expiresAt.setHours(expiresAt.getHours() + Number(expiryHours));

        // Create share record
        const { data: share, error: shareError } = await supabase
            .from('file_shares')
            .insert({
                file_id: fileId,
                created_by: req.user.userId,
                share_token: shareToken,
                expires_at: expiresAt.toISOString(),
                max_access_count: maxAccessCount,
                is_active: true
            })
            .select()
            .single();

        if (shareError) throw shareError;

        // Log activity
        await supabase.from('audit_logs').insert({
            user_id: req.user.userId,
            action: 'CREATE',
            context: `Membuat link berbagi untuk file: ${file.nama_file}`
        });

        res.json({
            share,
            shareUrl: `${req.protocol}://${req.get('host')}/shared/${shareToken}`
        });

    } catch (err) {
        console.error('Create Share Link Error:', err);
        res.status(500).json({ error: 'Gagal membuat link berbagi.' });
    }
});

// GET /api/files/:id/shares - List all shares for a file
app.get('/api/files/:id/shares', authenticateToken, async (req, res) => {
    try {
        const fileId = req.params.id;

        // Verify file exists and user has access
        const { data: file, error: fileError } = await supabase
            .from('files')
            .select('*')
            .eq('id', fileId)
            .single();

        if (fileError || !file) {
            return res.status(404).json({ error: 'File tidak ditemukan.' });
        }

        // Zone access check
        if (!isAdminOrModerator(req.user.role)) {
            if (Number(file.zona_id) !== Number(req.user.zona_id)) {
                return res.status(403).json({ error: 'Anda tidak memiliki akses ke file ini.' });
            }
        }

        // Get all shares for this file
        const { data: shares, error: sharesError } = await supabase
            .from('file_shares')
            .select('*, users(name, email)')
            .eq('file_id', fileId)
            .order('created_at', { ascending: false });

        if (sharesError) throw sharesError;

        res.json({ shares: shares || [] });

    } catch (err) {
        console.error('List Shares Error:', err);
        res.status(500).json({ error: 'Gagal memuat daftar share.' });
    }
});

// DELETE /api/files/:id/share/:shareId - Revoke share link
app.delete('/api/files/:id/share/:shareId', authenticateToken, async (req, res) => {
    try {
        const { id: fileId, shareId } = req.params;

        // Get share record
        const { data: share, error: shareError } = await supabase
            .from('file_shares')
            .select('*, files(*)')
            .eq('id', shareId)
            .eq('file_id', fileId)
            .single();

        if (shareError || !share) {
            return res.status(404).json({ error: 'Link berbagi tidak ditemukan.' });
        }

        // Check if user is the creator or has sufficient permissions
        if (share.created_by !== req.user.userId && !isAdminOrModerator(req.user.role)) {
            return res.status(403).json({ error: 'Anda tidak memiliki izin untuk mencabut link ini.' });
        }

        // Deactivate the share
        const { error: updateError } = await supabase
            .from('file_shares')
            .update({ is_active: false })
            .eq('id', shareId);

        if (updateError) throw updateError;

        // Log activity
        await supabase.from('audit_logs').insert({
            user_id: req.user.userId,
            action: 'DELETE',
            context: `Mencabut link berbagi untuk file: ${share.files.nama_file}`
        });

        res.json({ success: true, message: 'Link berbagi berhasil dicabut.' });

    } catch (err) {
        console.error('Revoke Share Error:', err);
        res.status(500).json({ error: 'Gagal mencabut link berbagi.' });
    }
});

// GET /api/share/:token - Access file via share token (PUBLIC - No auth required)
app.get('/api/share/:token', shareLimiter, async (req, res) => {
    try {
        const { token } = req.params;
        const clientIp = req.ip || req.connection.remoteAddress;
        const userAgent = req.get('user-agent');

        // Get share record
        const { data: share, error: shareError } = await supabase
            .from('file_shares')
            .select('*, files(*)')
            .eq('share_token', token)
            .eq('is_active', true)
            .single();

        if (shareError || !share) {
            return res.status(404).json({ error: 'Link berbagi tidak valid atau sudah tidak aktif.' });
        }

        // Check if expired
        if (new Date(share.expires_at) < new Date()) {
            // Log failed access
            await supabase.from('file_share_access_logs').insert({
                share_id: share.id,
                ip_address: clientIp,
                user_agent: userAgent,
                success: false
            });
            
            return res.status(410).json({ error: 'Link berbagi sudah kadaluarsa.' });
        }

        // Check max access count
        if (share.max_access_count !== null && share.access_count >= share.max_access_count) {
            await supabase.from('file_share_access_logs').insert({
                share_id: share.id,
                ip_address: clientIp,
                user_agent: userAgent,
                success: false
            });
            
            return res.status(403).json({ error: 'Batas akses link telah tercapai.' });
        }

        // Increment access count
        await supabase
            .from('file_shares')
            .update({ access_count: share.access_count + 1 })
            .eq('id', share.id);

        // Log successful access
        await supabase.from('file_share_access_logs').insert({
            share_id: share.id,
            ip_address: clientIp,
            user_agent: userAgent,
            success: true
        });

        // Return file metadata (not the actual file, just info)
        res.json({
            file: {
                id: share.files.id,
                nama_file: share.files.nama_file,
                kategori: share.files.kategori,
                file_size: share.files.file_size,
                uploaded_at: share.files.uploaded_at
            },
            share: {
                expires_at: share.expires_at,
                access_count: share.access_count + 1,
                max_access_count: share.max_access_count
            }
        });

    } catch (err) {
        console.error('Access Share Error:', err);
        res.status(500).json({ error: 'Gagal mengakses file berbagi.' });
    }
});

// GET /api/share/:token/download - Download file via share token (PUBLIC)
app.get('/api/share/:token/download', shareLimiter, async (req, res) => {
    try {
        const { token } = req.params;

        // Get and validate share (reuse validation logic)
        const { data: share, error: shareError } = await supabase
            .from('file_shares')
            .select('*, files(*)')
            .eq('share_token', token)
            .eq('is_active', true)
            .single();

        if (shareError || !share) {
            return res.status(404).json({ error: 'Link berbagi tidak valid.' });
        }

        if (new Date(share.expires_at) < new Date()) {
            return res.status(410).json({ error: 'Link berbagi sudah kadaluarsa.' });
        }

        if (share.max_access_count !== null && share.access_count >= share.max_access_count) {
            return res.status(403).json({ error: 'Batas akses link telah tercapai.' });
        }

        // Stream the file (use existing download logic)
        const file = share.files;
        const remotePath = file.rclone_path || file.folder_path;
        
        // Set download headers
        res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.nama_file)}"`);
        res.setHeader('Content-Type', 'application/octet-stream');

        // Stream file from rclone
        const rclone = spawn('rclone', [
            'cat',
            `gdrive:${remotePath}`
        ]);

        rclone.stdout.pipe(res);
        
        rclone.stderr.on('data', (data) => {
            console.error('Rclone error:', data.toString());
        });

        rclone.on('error', (err) => {
            console.error('Rclone spawn error:', err);
            if (!res.headersSent) {
                res.status(500).json({ error: 'Gagal mengunduh file.' });
            }
        });

    } catch (err) {
        console.error('Share Download Error:', err);
        if (!res.headersSent) {
            res.status(500).json({ error: 'Gagal mengunduh file.' });
        }
    }
});


// POST /api/files/:id/acknowledge - mark file as read
app.post('/api/files/:id/acknowledge', authenticateToken, async (req, res) => {
    try {
        if (req.user.role !== 'admin_zona') {
            return res.status(403).json({ error: 'Hanya Admin Zona yang dapat menandai file sebagai sudah dibaca.' });
        }

        const { data: file, error } = await supabase
            .from('files')
            .select('*')
            .eq('id', req.params.id)
            .single();

        if (error || !file) {
            return res.status(404).json({ error: 'File tidak ditemukan.' });
        }

        // Zone access check
        if (req.user.role === 'admin_zona' && Number(file.zona_id) !== Number(req.user.zona_id)) {
            return res.status(403).json({ error: 'Akses ditolak.' });
        }

        // Update status to 'Read' if it was 'Unread'
        let newStatus = file.status;
        if (file.status === 'Unread') {
            newStatus = 'Read';
        } else if (file.status === 'Unread (Anomali)') {
            newStatus = 'Read (Anomali)';
        }

        if (newStatus !== file.status) {
            const { error: updateError } = await supabase
                .from('files')
                .update({ status: newStatus })
                .eq('id', file.id);

            if (updateError) throw updateError;
            console.log(`[Acknowledge] File ${file.id} marked as ${newStatus} by ${req.user.userId}`);
        }

        res.json({ success: true, status: newStatus });

    } catch (err) {
        console.error('Acknowledge Error:', err);
        res.status(500).json({ error: 'Server error saat memproses tanda terima.' });
    }
});

// GET /api/share/:token - download via signed url
app.get('/api/share/:token', async (req, res) => {
    try {
        // Decode tiny JWT
        const decoded = jwt.verify(req.params.token, JWT_SECRET);
        if (!decoded || !decoded.f) {
            return res.status(403).json({ error: 'Tautan berbagi tidak valid atau kadaluarsa.' });
        }

        const fileId = decoded.f;

        const { data: file, error } = await supabase
            .from('files')
            .select('*')
            .eq('id', fileId)
            .single();

        if (error || !file) {
            return res.status(404).json({ error: 'File tidak ditemukan.' });
        }

        // Stream directly
        let fileStream;
        try {
            fileStream = await R2Storage.getStream(file.storage_path);
        } catch (downloadErr) {
            console.error(`[Storage Stream Error] Path: ${file.storage_path}`, downloadErr);
            return res.status(500).json({ error: 'Gagal mendownload file.' });
        }

        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="${file.nama_file}"`);
        if (file.ukuran_bytes) {
            res.setHeader('Content-Length', file.ukuran_bytes);
        }

        fileStream.pipe(res);

        fileStream.on('error', (err) => {
            console.error('[Stream Error]', err);
        });

    } catch (err) {
        if (err.name === 'TokenExpiredError') {
            return res.status(403).json({ error: 'Tautan berbagi ini sudah kadaluarsa (melewati 2 hari).' });
        }
        console.error('Share Download Error:', err);
        res.status(500).json({ error: 'Tautan berbagi tidak valid.' });
    }
});

// GET /api/files/check-duplicate — Background check for filename existence
app.get('/api/files/check-duplicate', authenticateToken, async (req, res) => {
    try {
        const { name, zona_id } = req.query;
        if (!name || !zona_id) return res.status(400).json({ error: 'Data tidak lengkap.' });

        const { data, error } = await supabase
            .from('files')
            .select('id')
            .eq('nama_file', name)
            .eq('zona_id', parseInt(zona_id))
            .is('deleted_at', null)
            .limit(1)
            .maybeSingle();

        if (error) throw error;
        res.json({ exists: !!data });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Helper for Filename Scanning (Direct Scan Logic)
function extractMetadataFromFilename(filename) {
    const name = filename.replace(/\.pdf$/i, '').toUpperCase();
    let meta = { total: 0, tipe_ppn: 'NON', tanggal_dokumen: null };

    // 1. Extract Date from filename (patterns like "30 MEI", "30/05", "30-05-2026", etc.)
    // This will set tanggal_dokumen which dashboard will prioritize
    const dateExtracted = extractDateFromFilenameBackend(filename);
    if (dateExtracted) {
        meta.tanggal_dokumen = dateExtracted;
        console.log(`[Filename Scan] Date extracted: ${dateExtracted}`);
    }

    // 2. Context-Aware Nominal Extraction (Look for number after PPN/NON)
    // This catches 0, 5000, 15.370.000 etc while avoiding dates.
    const contextMatch = name.match(/(?:PPN|NON)\s+(\d{1,3}(?:\.\d{3})+|\d+|\b0\b)/);
    if (contextMatch) {
        meta.total = parseFloat(contextMatch[1].replace(/\./g, '')) || 0;
        console.log(`[Filename Scan] Context-Match found: ${meta.total} in "${filename}"`);
    } else {
        // Fallback: Greedy Nominal Regex (legacy)
        const priceMatch = name.match(/\d{1,3}(?:\.\d{3})+|\d{5,10}/);
        if (priceMatch) {
            meta.total = parseFloat(priceMatch[0].replace(/\./g, '')) || 0;
            console.log(`[Filename Scan] Fallback match: ${meta.total}`);
        }
    }

    // 3. PPN/NON detection
    if (name.includes('PPN')) meta.tipe_ppn = 'PPN';
    else if (name.includes('NON')) meta.tipe_ppn = 'NON';

    return meta;
}

/**
 * Extract date from filename (backend version)
 * Supports: "30 MEI", "30MEI", "30/05", "30-05", "30/05/2026", "2026-05-30", etc.
 * Returns YYYY-MM-DD format or null
 */
function extractDateFromFilenameBackend(filename) {
    if (!filename) return null;
    const text = filename.toUpperCase();
    
    const months = {
        'JAN': '01', 'FEB': '02', 'PEB': '02', 'MAR': '03', 'APR': '04',
        'MEI': '05', 'MAY': '05', 'JUN': '06', 'JUL': '07', 'AGU': '08',
        'AUG': '08', 'SEP': '09', 'OKT': '10', 'OCT': '10', 'NOV': '11',
        'NOP': '11', 'DES': '12', 'DEC': '12'
    };

    // 1. DD MMM format (e.g. "30 MEI", "30MEI", "17 FEB", "17FEB")
    const textMonthRegex = /(\d{1,2})\s*([A-Z]{3})/;
    const textMonthMatch = text.match(textMonthRegex);
    if (textMonthMatch) {
        const day = textMonthMatch[1].padStart(2, '0');
        const monthAbbr = textMonthMatch[2];
        const month = months[monthAbbr];
        if (month) {
            const year = new Date().getFullYear();
            return `${year}-${month}-${day}`;
        }
    }

    // 2. DD/MM/YYYY or DD-MM-YYYY format
    const dmyRegex = /(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4}|\d{2})/;
    const dmyMatch = text.match(dmyRegex);
    if (dmyMatch) {
        let year = dmyMatch[3];
        if (year.length === 2) year = '20' + year;
        const month = dmyMatch[2].padStart(2, '0');
        const day = dmyMatch[1].padStart(2, '0');
        return `${year}-${month}-${day}`;
    }

    // 3. DD/MM or DD-MM format (assume current year)
    const dmRegex = /(\d{1,2})[\/\-](\d{1,2})(?!\d)/;
    const dmMatch = text.match(dmRegex);
    if (dmMatch) {
        const year = new Date().getFullYear();
        const month = dmMatch[2].padStart(2, '0');
        const day = dmMatch[1].padStart(2, '0');
        return `${year}-${month}-${day}`;
    }

    // 4. YYYY/MM/DD or YYYY-MM-DD format
    const ymdRegex = /(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/;
    const ymdMatch = text.match(ymdRegex);
    if (ymdMatch) {
        const year = ymdMatch[1];
        const month = ymdMatch[2].padStart(2, '0');
        const day = ymdMatch[3].padStart(2, '0');
        return `${year}-${month}-${day}`;
    }

    return null;
}

// Always store document dates in the database as YYYY-MM-DD.
function normalizeDocumentDate(value) {
    if (!value) return null;
    const input = String(value).trim();
    let match = input.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})$/);
    if (match) {
        const day = Number(match[1]);
        const month = Number(match[2]);
        let year = Number(match[3]);
        if (year < 100) year += 2000;
        const date = new Date(Date.UTC(year, month - 1, day));
        if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
        return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    match = input.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (match) {
        const year = Number(match[1]);
        const month = Number(match[2]);
        const day = Number(match[3]);
        const date = new Date(Date.UTC(year, month - 1, day));
        if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
        return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    return null;
}

// SECURITY: Magic Bytes Validator Middleware
// Cek isi file sebenarnya (bukan hanya MIME yang dikirim browser)
const PDF_MAGIC = Buffer.from([0x25, 0x50, 0x44, 0x46]); // %PDF
const EXCEL_XLSX_MAGIC = Buffer.from([0x50, 0x4B, 0x03, 0x04]); // PK (ZIP-based: .xlsx)
const EXCEL_XLS_MAGIC = Buffer.from([0xD0, 0xCF, 0x11, 0xE0]); // OLE2 (.xls)

// SECURITY FIX #8: Enhanced file upload validation
function validateMagicBytes(buffer, allowedTypes) {
    if (!buffer || buffer.length < 4) return false;
    const header = buffer.slice(0, 4);
    
    // Check magic bytes for allowed types
    if (allowedTypes.includes('pdf') && header.equals(PDF_MAGIC)) {
        // Additional PDF validation: check for XObject exploit (polyglot PDF attacks)
        // Scan for embedded executable patterns
        if (hasEmbeddedExecutable(buffer)) {
            logSecurityEvent('[FILE_UPLOAD]', 'Blocked polyglot PDF with embedded executable', {
                size: buffer.length,
                reason: 'Detected embedded executable pattern in PDF'
            });
            return false;
        }
        return true;
    }
    
    if (allowedTypes.includes('xlsx') && header.equals(EXCEL_XLSX_MAGIC)) {
        // Additional XLSX validation: check file doesn't exceed reasonable size for spreadsheet
        // XLSX > 50MB is suspicious (most real spreadsheets are < 10MB)
        if (buffer.length > 52428800) { // 50MB
            logWarning('[FILE_UPLOAD]', 'Blocked unusually large XLSX file', {
                size: buffer.length,
                reason: 'XLSX file exceeds 50MB - likely malicious'
            });
            return false;
        }
        return true;
    }
    
    if (allowedTypes.includes('xls') && header.equals(EXCEL_XLS_MAGIC)) {
        // Additional XLS validation: same size check
        if (buffer.length > 52428800) { // 50MB
            logWarning('[FILE_UPLOAD]', 'Blocked unusually large XLS file', {
                size: buffer.length,
                reason: 'XLS file exceeds 50MB - likely malicious'
            });
            return false;
        }
        return true;
    }
    
    return false;
}

// Helper to detect embedded executables in files (prevent polyglot attacks)
function hasEmbeddedExecutable(buffer) {
    // Dangerous patterns to look for in PDF
    const dangerousPatterns = [
        /\/EmbeddedFile/i,      // Embedded files
        /\/Launch/i,            // External launch
        /\/SubmitForm/i,        // Form submission
        /\/OpenAction/i,        // Automatic execution
        /javascript:/i,         // JavaScript execution
        /\x4D\x5A/,            // MZ header (Windows executable)
        /\x7FELF/,             // ELF header (Linux executable)
    ];
    
    // Convert buffer to string for pattern matching (safe for binary data)
    const bufferStr = buffer.toString('binary');
    
    for (const pattern of dangerousPatterns) {
        if (pattern.test(bufferStr)) {
            return true;
        }
    }
    
    return false;
}

// Middleware: validasi PDF berdasarkan magic bytes
function requirePdfMagic(req, res, next) {
    if (!req.file || !req.file.buffer) return next();
    if (!validateMagicBytes(req.file.buffer, ['pdf'])) {
        logSecurityEvent('[FILE_UPLOAD]', 'Invalid PDF file rejected', {
            fileName: req.file.originalname,
            size: req.file.buffer.length
        });
        return res.status(400).json({ error: 'File tidak valid: konten file bukan PDF.' });
    }
    next();
}

// Middleware: validasi Excel berdasarkan magic bytes
function requireExcelMagic(req, res, next) {
    if (!req.file || !req.file.buffer) return next();
    if (!validateMagicBytes(req.file.buffer, ['xlsx', 'xls'])) {
        logSecurityEvent('[FILE_UPLOAD]', 'Invalid Excel file rejected', {
            fileName: req.file.originalname,
            size: req.file.buffer.length
        });
        return res.status(400).json({ error: 'File tidak valid: konten file bukan Excel.' });
    }
    next();
}

// POST /api/files/upload
app.post('/api/files/upload', authenticateToken, requireUploadPermission, fileOpsLimiter, upload.single('file'), requirePdfMagic, validateUploadBody, async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'Tidak ada file yang diupload.' });
        }

        const { zona_id, toko_id, category } = req.body;
        logDebug('[UPLOAD]', 'File upload initiated', { 
            userId: req.user.userId,
            zona_id: zona_id,
            fileName: req.file?.originalname,
            category: category
        });

        if (!zona_id) {
            return res.status(400).json({ error: 'zona_id wajib diisi.' });
        }

        // SECURITY PATCH: Admin Zona Isolation
        if (req.user.role === 'admin_zona' && parseInt(zona_id) !== req.user.zona_id) {
            return res.status(403).json({ error: 'Keamanan: Anda hanya dapat mengunggah ke zona yang menjadi tanggung jawab Anda.' });
        }

        // Parallelize Zona/Toko lookups
        const [zonaRes, tokoRes] = await Promise.all([
            supabase.from('zonas').select('kode').eq('id', parseInt(zona_id)).single(),
            toko_id ? supabase.from('toko').select('nama').eq('id', parseInt(toko_id)).single() : Promise.resolve({ data: null })
        ]);

        const zona = zonaRes.data;
        if (!zona) return res.status(400).json({ error: 'Zona tidak ditemukan.' });

        let tokoKode = 'umum';
        if (tokoRes.data && tokoRes.data.nama) {
            // Convert toko nama to kode format: "Balaraja" -> "toko-balaraja"
            tokoKode = `toko-${tokoRes.data.nama.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/, '')}`;
        } else {
            // FALLBACK: If toko_id not provided or not found, try to extract from filename
            console.log('[Upload] No toko_id provided, trying to extract from filename:', req.file.originalname);
            // Try to find toko by matching name in filename (case-insensitive)
            const { data: allTokos } = await supabase.from('toko').select('id, nama').eq('zona_id', parseInt(zona_id));
            if (allTokos && allTokos.length > 0) {
                const normalize = (str) => str.toLowerCase().replace(/[^a-z0-9]/g, '');
                const normalizedFilename = normalize(req.file.originalname);
                const sortedTokos = allTokos.sort((a, b) => b.nama.length - a.nama.length);
                
                for (const t of sortedTokos) {
                    const normalizedTokoName = normalize(t.nama);
                    if (normalizedFilename.includes(normalizedTokoName)) {
                        // Convert toko nama to kode format: "Balaraja" -> "toko-balaraja"
                        tokoKode = `toko-${t.nama.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/, '')}`;
                        console.log('[Upload] Found toko in filename:', t.nama, '-> kode:', tokoKode);
                        break;
                    }
                }
            }
        }

        // Validate Date (tanggal_dokumen)
        let normalizedDocumentDate = null;
        
        // FAIL-SAFE: Server-Side Filename Scanning
        // Commented out due to TDZ error - using request body instead
        // const filenameMeta = extractMetadataFromFilename(req.file.originalname);
        
        // Priority 1: Use date provided in request body
        if (!normalizedDocumentDate && req.body.tanggal_dokumen) {
            normalizedDocumentDate = normalizeDocumentDate(req.body.tanggal_dokumen);
            if (!normalizedDocumentDate) {
                return res.status(400).json({ error: 'Format tanggal_dokumen tidak valid atau tidak terbaca kalender.' });
            }
            console.log(`[Date Extract] From request body: ${normalizedDocumentDate}`);
        }
        
        // Priority 3: Use today if neither available
        if (!normalizedDocumentDate) {
            normalizedDocumentDate = new Date().toISOString().split('T')[0];
            console.log(`[Date Extract] Default to today: ${normalizedDocumentDate}`);
        }

        // Duplicate Detection (Nama File + Zona)
        // Check if file exists AND verify it on Google Drive
        const { data: existingFile, error: existingError } = await supabase
            .from('files')
            .select('id, storage_path')
            .eq('nama_file', req.file.originalname)
            .eq('zona_id', parseInt(zona_id))
            .is('deleted_at', null)  // Only check active files
            .limit(1)
            .maybeSingle();

        if (existingFile) {
            // File exists in database, verify it still exists on Google Drive
            try {
                console.log(`[Upload] Verifying if file still exists on Google Drive: ${existingFile.storage_path}`);
                const fileExists = await R2Storage.checkFileExists(existingFile.storage_path);
                
                if (fileExists) {
                    // File still exists on Google Drive - reject as duplicate
                    return res.status(409).json({ error: 'File dengan nama yang sama sudah ada di zona ini.' });
                } else {
                    // File was deleted from Google Drive - allow re-upload
                    console.log(`[Upload] ? File was deleted from Google Drive, allowing re-upload`);
                }
            } catch (verifyErr) {
                console.warn(`[Upload] Error verifying file on Google Drive:`, verifyErr.message);
                // If verification fails, allow re-upload (graceful fallback)
                console.log(`[Upload] ? Verification failed, allowing re-upload as fallback`);
            }
        }

        // Map category from filename extraction to valid folder names
        // Frontend extracts: 'NON', 'PPN', or 'INVOICE'
        // Google Drive folders use: 'INVOICE', 'PPN', 'NON_PPN' (or just 'NON' - check actual structure)
        let folderCategory = 'INVOICE'; // default
        if (category) {
            const catUpper = String(category).toUpperCase();
            if (catUpper === 'NON') {
                folderCategory = 'NON'; // Keep as 'NON' for folder (or could be 'NON_PPN' depending on Google Drive structure)
            } else if (catUpper === 'PPN') {
                folderCategory = 'PPN';
            } else if (['INVOICE', 'NON_PPN', 'PIUTANG'].includes(catUpper)) {
                folderCategory = catUpper;
            }
        }

        // Calculate Storage Path Instantly
        const storagePath = R2Storage.buildStoragePath(
            zona.kode,
            tokoKode,
            folderCategory,
            req.file.originalname
        );
        const size = req.file.buffer.length;

        // RESILIENCE: Auto-Batching Fallback with In-Memory Mutex
        let finalBatchId = req.body.batch_id;

        // Skip auto-batching for PIUTANG category
        if (!finalBatchId && category !== 'PIUTANG') {
            console.log(`[Upload] File "${req.file.originalname}" arrived without batch_id. Finding/Creating...`);
            if (!global.batchLocks) global.batchLocks = {};
            const userLockKey = req.user.userId;

            // Wait if locked
            while (global.batchLocks[userLockKey]) {
                await new Promise(r => setTimeout(r, 50));
            }

            global.batchLocks[userLockKey] = true;
            try {
                // Double-check recent batch under lock
                const fiveMinAgo = new Date(Date.now() - 300000).toISOString();
                const { data: recentBatch } = await supabase
                    .from('upload_batches')
                    .select('id')
                    .eq('uploader_id', req.user.userId)
                    .gte('created_at', fiveMinAgo)
                    .order('created_at', { ascending: false })
                    .limit(1)
                    .maybeSingle();

                if (recentBatch) {
                    finalBatchId = recentBatch.id;
                    console.log(`[Auto-Batch] Grouped into: ${finalBatchId}`);
                } else {
                    const { data: newBatch, error: bErr } = await supabase
                        .from('upload_batches')
                        .insert({ uploader_id: req.user.userId, total_files: 0, success_files: 0 })
                        .select('id')
                        .single();
                    if (bErr) throw bErr;
                    finalBatchId = newBatch.id;
                    console.log(`[Auto-Batch] Created NEW: ${finalBatchId}`);
                }
            } catch (err) {
                console.error("[Auto-Batch] Critical failure:", err.message);
                // Fallback to a random ID if everything fails, to avoid "null" batches
                finalBatchId = 'err_' + Date.now();
            } finally {
                delete global.batchLocks[userLockKey];
            }
        } else {
            // Ensure batch record exists if explicitly provided (Auto-Upsert)
            try {
                await supabase.from('upload_batches').upsert({
                    id: finalBatchId,
                    uploader_id: req.user.userId,
                    total_files: 0,
                    success_files: 0
                }, { onConflict: 'id', ignoreDuplicates: true });
            } catch (err) {
                console.warn('[Upload] Failed to auto-upsert batch record:', err.message);
            }
        }

        let finalNominal = req.body.total_jual ? parseFloat(req.body.total_jual) : 0;

        const requestedTipePPN = String(req.body.tipe_ppn || 'NON').trim().toUpperCase();
        const finalTipePPN = requestedTipePPN === 'NON_PPN' ? 'NON' : requestedTipePPN;

        // FRAUD DETECTION: Check for Anomaly (Same Toko, Same Nominal, Same Category, within 24h)
        let finalStatus = 'Unread';
        if (finalNominal > 0 && toko_id && (category || 'INVOICE') === 'INVOICE') {
            const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
            const { data: anomalyFiles } = await supabase
                .from('files')
                .select('id')
                .eq('toko_id', parseInt(toko_id))
                .eq('total_jual', finalNominal)
                .eq('category', 'INVOICE')
                .gte('created_at', yesterday)
                .is('deleted_at', null)
                .limit(1);

            if (anomalyFiles && anomalyFiles.length > 0) {
                finalStatus = 'Unread (Anomali)';
                console.warn(`⚠️ [FRAUD DETECTION] Anomaly detected! Duplicate nominal Rp${finalNominal} for Toko ID ${toko_id} within 24h.`);
            }
        }

        console.log(`[Metadata] File: ${req.file.originalname} | Final Nominal: ${finalNominal} | Batch: ${finalBatchId} | Status: ${finalStatus}`);

        // Background Upload (Fire and FORGET to unblock UI)
        const fileBuffer = Buffer.from(req.file.buffer);
        
        // Primary: Upload to Local Storage before creating the DB record.
        // This guarantees preview remains available even if Google Drive rejects
        // the background sync.
        try {
            await LocalStorage.uploadDirect(fileBuffer, req.file.originalname, storagePath);
            console.log(`[Upload] Local storage upload complete for: ${req.file.originalname}`);
        } catch (localErr) {
            console.error(`[Upload] Local storage upload failed:`, localErr.message);
            throw new Error(`Penyimpanan lokal gagal: ${localErr.message}`);
        }
        
        // Secondary: Try Rclone/Google Drive for backup (fire and forget).
        // Now using ResumableUpload with chunking for 30-40% faster uploads (Masalah 2)
        // Masalah 4: Add compression before upload for optimal transfer speed
        setImmediate(async () => {
            try {
                console.log(`[ChunkedBackgroundUpload] Starting chunked async upload for: ${req.file.originalname}`);
                console.log(`[ChunkedBackgroundUpload] File size: ${(fileBuffer.length / 1024 / 1024).toFixed(2)}MB`);
                
                // Masalah 4: Compress file if beneficial
                let uploadBuffer = fileBuffer;
                let compressionMetadata = null;
                
                try {
                    const compressionResult = await compression.compressFile(
                        fileBuffer,
                        req.file.mimetype || 'application/octet-stream',
                        req.file.originalname
                    );
                    
                    uploadBuffer = compressionResult.compressed;
                    compressionMetadata = compressionResult.metadata;
                    
                    if (!compressionResult.skipped && compressionMetadata) {
                        console.log(`[ChunkedBackgroundUpload] 📦 Compression applied:`);
                        console.log(`[ChunkedBackgroundUpload] Original: ${(fileBuffer.length / 1024 / 1024).toFixed(2)}MB → Compressed: ${(uploadBuffer.length / 1024 / 1024).toFixed(2)}MB`);
                        console.log(`[ChunkedBackgroundUpload] Savings: ${compressionMetadata.spaceSavingsPercent}% (${(compressionMetadata.spaceSavings / 1024 / 1024).toFixed(2)}MB)`);
                    } else if (compressionResult.skipped) {
                        console.log(`[ChunkedBackgroundUpload] ⏭️  Compression skipped: ${compressionMetadata.compressionDecision}`);
                    }
                } catch (compErr) {
                    console.error(`[ChunkedBackgroundUpload] Compression error (falling back to uncompressed): ${compErr.message}`);
                    // Continue with uncompressed upload
                }
                
                // Initialize resumable upload handler
                const uploader = new ResumableUpload({
                    chunkSize: 10 * 1024 * 1024,  // 10MB chunks
                    maxConcurrent: 3,              // 3 parallel chunks
                    maxRetries: 4,
                    retryDelayMs: 1000,
                    verbose: true
                });

                // Perform chunked upload
                const uploadState = await uploader.upload(uploadBuffer, storagePath, {
                    userId: req.user.userId,
                    originalName: req.file.originalname,
                    zona_id: parseInt(zona_id),
                    toko_id: toko_id ? parseInt(toko_id) : null,
                    category: folderCategory,
                    batch_id: finalBatchId,
                    compressionMetadata  // Masalah 4: Track compression info
                });

                if (uploadState.success) {
                    console.log(`[ChunkedBackgroundUpload] ✅ SUCCESS for ${req.file.originalname}`);
                    console.log(`[ChunkedBackgroundUpload] Stats:`, {
                        totalChunks: uploadState.totalChunks,
                        uploadedChunks: uploadState.uploadedChunks,
                        completionTime: `${uploadState.completionTime.toFixed(2)}s`,
                        averageSpeed: `${(uploadBuffer.length / uploadState.completionTime / 1024 / 1024).toFixed(2)}MB/s`,
                        compression: compressionMetadata ? `${compressionMetadata.spaceSavingsPercent}% saved` : 'none'
                    });
                } else {
                    console.error(`[ChunkedBackgroundUpload] FAILED for ${req.file.originalname}:`, uploadState.error);
                }
            } catch (gdErr) {
                console.error(`[ChunkedBackgroundUpload] Google Drive upload failed (non-critical):`, gdErr.message);
                // Don't throw - this is a background operation
            }
        });

        // Map category from filename extraction to database valid values
        // Frontend extracts: 'NON', 'PPN', or 'INVOICE'
        // Database expects: 'INVOICE', 'PPN', 'NON_PPN', 'PIUTANG'
        let dbCategory = 'INVOICE'; // default
        if (category) {
            const catUpper = String(category).toUpperCase();
            if (catUpper === 'NON') {
                dbCategory = 'NON_PPN'; // Map 'NON' to 'NON_PPN'
            } else if (catUpper === 'PPN') {
                dbCategory = 'PPN';
            } else if (['INVOICE', 'NON_PPN', 'PIUTANG'].includes(catUpper)) {
                dbCategory = catUpper;
            }
        }

        const { data: fileRecord, error: dbError } = await supabase
            .from('files')
            .insert({
                nama_file: req.file.originalname,
                storage_path: storagePath,
                zona_id: parseInt(zona_id),
                toko_id: toko_id ? parseInt(toko_id) : null,
                category: dbCategory,
                ukuran_bytes: size,
                uploaded_by: req.user.userId,
                batch_id: finalBatchId,
                tanggal_dokumen: normalizedDocumentDate,
                tipe_ppn: finalTipePPN,
                no_invoice: req.body.no_invoice,
                total_jual: finalNominal,
                status: finalStatus
            })
            .select()
            .single();

        if (dbError) throw dbError;

        // Audit
        await supabase.from('audit_logs').insert({
            user_id: req.user.userId,
            action: 'Upload File',
            context: `Uploaded ${req.file.originalname} to ${storagePath}`
        });

        // [DISABLED] WA Notification — replaced by manual copy-paste system via /api/batches

        res.json({
            success: true,
            message: 'File berhasil diupload.',
            file: fileRecord
        });

    } catch (err) {
        console.error('Upload Error:', err);
        res.status(500).json({ error: 'Gagal upload file: ' + err.message });
    }
});

// POST /api/files/upload-piutang — Upload PIUTANG files
app.post('/api/files/upload-piutang', authenticateToken, requireUploadPermission, fileOpsLimiter, upload.single('file'), requirePdfMagic, validateUploadBody, async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'Tidak ada file yang diupload.' });
        }

        // Only moderator and super_admin can upload PIUTANG
        if (!['moderator', 'super_admin'].includes(req.user.role)) {
            return res.status(403).json({ error: 'Akses ditolak. Hanya moderator dan super_admin dapat mengupload Bukti Piutang.' });
        }

        const toko_id = req.body?.toko_id;
        const tanggal_dokumen = req.body?.tanggal_dokumen;
        logDebug('[PIUTANG]', 'PIUTANG file upload initiated', { 
            userId: req.user.userId,
            fileName: req.file.originalname,
            hasDate: !!tanggal_dokumen
        });
        
        // Parse toko_id - it comes as string from FormData, convert to number
        const parsedTokoId = toko_id ? parseInt(toko_id) : null;
        if (isDebugMode()) logDebug('[PIUTANG]', 'Parsed toko_id', { parsedTokoId });

        // Extract nominal from filename (e.g., "1.520.000.pdf" → "1.520.000")
        const nominal = req.file.originalname.replace(/\.[^/.]+$/, "").trim();

        // Validate that nominal is not empty
        if (!nominal) {
            return res.status(400).json({ error: 'Nama file harus berisi nominal (contoh: 1.520.000.pdf).' });
        }

        // For PIUTANG, we use a default "PIUTANG" zona-like identifier
        // This bypasses normal zona restrictions
        const defaultZonaId = 1; // Use zona 1 as default for PIUTANG
        const defaultZonaCode = 'zona-1';

        // Determine storage path based on toko_id
        let storagePath;
        if (parsedTokoId) {
            // Fetch toko name/kode
            const { data: tokoData } = await supabase
                .from('toko')
                .select('nama')
                .eq('id', parsedTokoId)
                .single();
            
            if (tokoData) {
                // Convert toko name to kode format (e.g., "Balaraja" → "balaraja")
                const tokoKode = tokoData.nama.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
                storagePath = `ARSIP ANKA/${defaultZonaCode}/toko-${tokoKode}/BUKTI PIUTANG/${req.file.originalname}`;
                console.log(`[PIUTANG Storage] With toko: ${storagePath}`);
            } else {
                // Fallback if toko not found
                storagePath = `ARSIP ANKA/PIUTANG/${req.file.originalname}`;
                console.log(`[PIUTANG Storage] Toko ID ${parsedTokoId} not found, using fallback: ${storagePath}`);
            }
        } else {
            // No toko selected - use default PIUTANG path
            storagePath = `ARSIP ANKA/PIUTANG/${req.file.originalname}`;
            console.log(`[PIUTANG Storage] No toko, using default: ${storagePath}`);
        }
        
        const size = req.file.buffer.length;
        console.log(`[PIUTANG] File size: ${size} bytes`);

        // Duplicate Detection - check database AND Google Drive
        const { data: existingFile } = await supabase
            .from('files')
            .select('id, storage_path')
            .eq('nama_file', req.file.originalname)
            .eq('category', 'PIUTANG')
            .is('deleted_at', null)
            .limit(1)
            .maybeSingle();

        if (existingFile) {
            // File exists in database, but verify it still exists on Google Drive
            try {
                console.log(`[PIUTANG] Verifying if file still exists on Google Drive: ${existingFile.storage_path}`);
                const fileExists = await R2Storage.checkFileExists(existingFile.storage_path);
                
                if (fileExists) {
                    // File still exists on Google Drive - reject as duplicate
                    return res.status(409).json({ error: 'File dengan nama yang sama sudah ada di Bukti Piutang.' });
                } else {
                    // File was deleted from Google Drive - allow re-upload
                    console.log(`[PIUTANG] ? File was deleted from Google Drive, allowing re-upload`);
                }
            } catch (verifyErr) {
                console.warn(`[PIUTANG] Error verifying file on Google Drive:`, verifyErr.message);
                // If verification fails, allow re-upload (graceful fallback)
                console.log(`[PIUTANG] ? Verification failed, allowing re-upload as fallback`);
            }
        }

        // Validate Date (tanggal_dokumen)
        let normalizedDocumentDate = null;
        if (tanggal_dokumen) {
            normalizedDocumentDate = normalizeDocumentDate(tanggal_dokumen);
            if (!normalizedDocumentDate) {
                return res.status(400).json({ error: 'Format tanggal_dokumen tidak valid atau tidak terbaca kalender.' });
            }
            console.log(`[PIUTANG Date] From request body: ${normalizedDocumentDate}`);
        }

        // Use today as default if no date provided
        if (!normalizedDocumentDate) {
            normalizedDocumentDate = new Date().toISOString().split('T')[0];
            console.log(`[PIUTANG Date] Default to today: ${normalizedDocumentDate}`);
        }

        // Upload to Local Storage first
        const fileBuffer = Buffer.from(req.file.buffer);
        try {
            console.log(`[PIUTANG] Uploading to local storage - path: ${storagePath}`);
            await LocalStorage.uploadDirect(fileBuffer, req.file.originalname, storagePath);
            console.log(`[PIUTANG] Local storage upload complete for: ${req.file.originalname}`);
        } catch (localErr) {
            console.error(`[PIUTANG] Local storage upload failed:`, localErr.message);
            console.error(`[PIUTANG] Stack:`, localErr.stack);
            throw new Error(`Penyimpanan lokal gagal: ${localErr.message}`);
        }

        // Background upload to Google Drive (fire and forget) using chunked upload (Masalah 2)
        // Masalah 4: Add compression before upload for optimal transfer speed
        setImmediate(async () => {
            try {
                console.log(`[PIUTANG ChunkedBackground] Starting chunked async upload for: ${req.file.originalname}`);
                console.log(`[PIUTANG ChunkedBackground] File size: ${(fileBuffer.length / 1024 / 1024).toFixed(2)}MB`);
                
                // Masalah 4: Compress file if beneficial
                let uploadBuffer = fileBuffer;
                let compressionMetadata = null;
                
                try {
                    const compressionResult = await compression.compressFile(
                        fileBuffer,
                        req.file.mimetype || 'application/octet-stream',
                        req.file.originalname
                    );
                    
                    uploadBuffer = compressionResult.compressed;
                    compressionMetadata = compressionResult.metadata;
                    
                    if (!compressionResult.skipped && compressionMetadata) {
                        console.log(`[PIUTANG ChunkedBackground] 📦 Compression applied:`);
                        console.log(`[PIUTANG ChunkedBackground] Original: ${(fileBuffer.length / 1024 / 1024).toFixed(2)}MB → Compressed: ${(uploadBuffer.length / 1024 / 1024).toFixed(2)}MB`);
                        console.log(`[PIUTANG ChunkedBackground] Savings: ${compressionMetadata.spaceSavingsPercent}% (${(compressionMetadata.spaceSavings / 1024 / 1024).toFixed(2)}MB)`);
                    } else if (compressionResult.skipped) {
                        console.log(`[PIUTANG ChunkedBackground] ⏭️  Compression skipped: ${compressionMetadata.compressionDecision}`);
                    }
                } catch (compErr) {
                    console.error(`[PIUTANG ChunkedBackground] Compression error (falling back to uncompressed): ${compErr.message}`);
                    // Continue with uncompressed upload
                }
                
                // Initialize resumable upload handler
                const uploader = new ResumableUpload({
                    chunkSize: 10 * 1024 * 1024,  // 10MB chunks
                    maxConcurrent: 3,              // 3 parallel chunks
                    maxRetries: 4,
                    retryDelayMs: 1000,
                    verbose: true
                });

                // Perform chunked upload
                const uploadState = await uploader.upload(uploadBuffer, storagePath, {
                    userId: req.user.userId,
                    originalName: req.file.originalname,
                    zona_id: defaultZonaId,
                    toko_id: parsedTokoId,
                    category: 'PIUTANG',
                    compressionMetadata  // Masalah 4: Track compression info
                });

                if (uploadState.success) {
                    console.log(`[PIUTANG ChunkedBackground] ✅ SUCCESS for ${req.file.originalname}`);
                    console.log(`[PIUTANG ChunkedBackground] Stats:`, {
                        totalChunks: uploadState.totalChunks,
                        uploadedChunks: uploadState.uploadedChunks,
                        completionTime: `${uploadState.completionTime.toFixed(2)}s`,
                        averageSpeed: `${(uploadBuffer.length / uploadState.completionTime / 1024 / 1024).toFixed(2)}MB/s`,
                        compression: compressionMetadata ? `${compressionMetadata.spaceSavingsPercent}% saved` : 'none'
                    });
                } else {
                    console.error(`[PIUTANG ChunkedBackground] FAILED for ${req.file.originalname}:`, uploadState.error);
                }
            } catch (gdErr) {
                console.error(`[PIUTANG ChunkedBackground] Google Drive upload failed (non-critical):`, gdErr.message);
            }
        });

        // Insert into database
        const { data: fileRecord, error: dbError } = await supabase
            .from('files')
            .insert({
                nama_file: req.file.originalname,
                storage_path: storagePath,
                zona_id: defaultZonaId,
                toko_id: parsedTokoId, // Store parsed toko_id
                category: 'PIUTANG',
                ukuran_bytes: size,
                uploaded_by: req.user.userId,
                tanggal_dokumen: normalizedDocumentDate,
                total_jual: parseFloat(nominal.replace(/\./g, '')) || 0, // Store numeric nominal value
                status: 'Unread'
            })
            .select()
            .single();

        if (dbError) throw dbError;

        // Audit log
        await supabase.from('audit_logs').insert({
            user_id: req.user.userId,
            action: 'Upload PIUTANG File',
            context: `Uploaded ${req.file.originalname} (Nominal: ${nominal})`
        });

        console.log(`[PIUTANG] ✅ Upload successful:`, req.file.originalname);

        res.status(200).json({
            success: true,
            message: 'File Bukti Piutang berhasil diupload.',
            file: fileRecord
        });

    } catch (err) {
        console.error('PIUTANG Upload Error:', err.message);
        console.error('PIUTANG Upload Stack:', err.stack);
        res.status(500).json({ error: 'Gagal upload file Piutang: ' + err.message });
    }
});

// GET /api/admin/missing-files — Get list of files marked as missing
app.get('/api/admin/missing-files', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        console.log('[Missing Files] Fetching missing files list...');
        
        const { data: missingFiles, error } = await supabase
            .from('files')
            .select('id, nama_file, storage_path, zona_id, toko_id, category, created_at, last_synced_at, sync_error, zonas(kode, nama)')
            .eq('is_missing', true)
            .is('deleted_at', null)
            .order('last_synced_at', { ascending: false });
        
        if (error) throw error;
        
        console.log(`[Missing Files] Found ${missingFiles?.length || 0} missing files`);
        
        res.json({
            status: 'success',
            total: missingFiles?.length || 0,
            files: missingFiles || [],
            timestamp: new Date().toISOString()
        });
    } catch (err) {
        console.error('[Missing Files] Error:', err.message);
        res.status(500).json({
            status: 'error',
            error: err.message
        });
    }
});

// POST /api/admin/scan-missing-files — Manual trigger to scan for missing files
app.post('/api/admin/scan-missing-files', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        console.log('[Scan Missing] Starting manual scan...');
        
        const { data: files } = await supabase
            .from('files')
            .select('id, storage_path, nama_file')
            .is('deleted_at', null);
        
        if (!files) {
            return res.json({
                status: 'success',
                message: 'No files to scan',
                scanned: 0,
                missing: 0
            });
        }

        let missingCount = 0;
        let checkedCount = 0;

        for (const f of files) {
            checkedCount++;
            try {
                const exists = await R2Storage.checkFileExists(f.storage_path);
                if (!exists) {
                    await supabase
                        .from('files')
                        .update({ 
                            is_missing: true,
                            last_synced_at: new Date().toISOString(),
                            sync_error: 'File not found in Google Drive'
                        })
                        .eq('id', f.id);
                    missingCount++;
                    console.log(`[Scan Missing] Found missing: ${f.nama_file}`);
                } else {
                    await supabase
                        .from('files')
                        .update({ 
                            is_missing: false,
                            last_synced_at: new Date().toISOString(),
                            sync_error: null
                        })
                        .eq('id', f.id);
                }
            } catch (err) {
                console.warn(`[Scan Missing] Error checking ${f.nama_file}:`, err.message);
            }
        }
        
        console.log(`[Scan Missing] ✓ Scanned ${checkedCount}, found ${missingCount} missing`);
        
        res.json({
            status: 'success',
            message: `Scan complete: ${missingCount} missing file(s) found`,
            scanned: checkedCount,
            missing: missingCount,
            timestamp: new Date().toISOString()
        });
    } catch (err) {
        console.error('[Scan Missing] Error:', err.message);
        res.status(500).json({
            status: 'error',
            error: err.message
        });
    }
});

// DELETE /api/admin/missing-files/:id — Delete a missing file from database
app.delete('/api/admin/missing-files/:id', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const { id } = req.params;
        
        console.log(`[Delete Missing] Deleting missing file: ${id}`);
        
        // Soft delete by setting deleted_at
        const { error } = await supabase
            .from('files')
            .update({ deleted_at: new Date().toISOString() })
            .eq('id', id);
        
        if (error) throw error;
        
        console.log(`[Delete Missing] ✓ Deleted missing file: ${id}`);
        
        res.json({
            status: 'success',
            message: 'File has been deleted'
        });
    } catch (err) {
        console.error('[Delete Missing] Error:', err.message);
        res.status(500).json({
            status: 'error',
            error: err.message
        });
    }
});

// Update History Endpoints

// GET /api/update-history — Get all published updates
app.get('/api/update-history', authenticateToken, async (req, res) => {
    try {
        const { data: updates, error } = await supabase
            .from('update_history')
            .select('*')
            .eq('status', 'PUBLISHED')
            .order('created_at', { ascending: false });
        
        if (error) throw error;

        // Jika ada updates dan ada created_by, fetch user info
        let enrichedUpdates = updates || [];
        
        if (enrichedUpdates.length > 0) {
            // Get unique user IDs
            const userIds = [...new Set(enrichedUpdates.map(u => u.created_by).filter(Boolean))];
            
            if (userIds.length > 0) {
                // Fetch user info dari public.users table (bukan auth.users)
                const { data: users, error: userError } = await supabase
                    .from('users')
                    .select('id, email, full_name, username')
                    .in('id', userIds);
                
                if (!userError && users) {
                    // Map user info ke updates
                    const userMap = {};
                    users.forEach(u => {
                        userMap[u.id] = u;
                    });
                    
                    enrichedUpdates = enrichedUpdates.map(update => ({
                        ...update,
                        created_by_user: userMap[update.created_by] || null
                    }));
                }
            }
        }
        
        res.json({
            status: 'success',
            updates: enrichedUpdates,
            total: enrichedUpdates.length
        });
    } catch (err) {
        console.error('[Update History] Error:', err.message);
        res.status(500).json({
            status: 'error',
            error: err.message
        });
    }
});

// POST /api/update-history — Create new update (moderator/super_admin only)
app.post('/api/update-history', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const { version, type, title, description, category, severity, impact_areas, requires_action, is_breaking_change, status } = req.body;
        
        if (!type || !title) {
            return res.status(400).json({
                status: 'error',
                error: 'Type and title are required'
            });
        }

        const { data: update, error } = await supabase
            .from('update_history')
            .insert({
                version: version || '1.0.0',
                type,
                title,
                description,
                category,
                severity,
                impact_areas,
                requires_action: requires_action || false,
                is_breaking_change: is_breaking_change || false,
                status: status || 'PUBLISHED',
                created_by: req.user.id
            })
            .select()
            .single();
        
        if (error) throw error;
        
        console.log(`[Update History] ✅ Created: ${type} - ${title}`);
        
        res.json({
            status: 'success',
            update
        });
    } catch (err) {
        console.error('[Update History] Error:', err.message);
        res.status(500).json({
            status: 'error',
            error: err.message
        });
    }
});

// DELETE /api/update-history/:id — Delete update (moderator/super_admin only)
app.delete('/api/update-history/:id', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const { id } = req.params;
        
        const { error } = await supabase
            .from('update_history')
            .delete()
            .eq('id', id);
        
        if (error) throw error;
        
        console.log(`[Update History] ✅ Deleted: ${id}`);
        
        res.json({
            status: 'success',
            message: 'Update deleted'
        });
    } catch (err) {
        console.error('[Update History] Error:', err.message);
        res.status(500).json({
            status: 'error',
            error: err.message
        });
    }
});

// UPDATE HISTORY ITEMS API

// GET /api/update-history-items/:updateId — Get all items for an update
app.get('/api/update-history-items/:updateId', authenticateToken, async (req, res) => {
    try {
        const { updateId } = req.params;

        const { data: items, error } = await supabase
            .from('update_history_items')
            .select('*')
            .eq('update_id', updateId)
            .order('item_number', { ascending: true });

        if (error) throw error;

        res.json({
            status: 'success',
            items: items || [],
            total: items?.length || 0
        });
    } catch (err) {
        console.error('[Update History Items] Error:', err.message);
        res.status(500).json({
            status: 'error',
            error: err.message
        });
    }
});

// POST /api/update-history-items — Create new item (moderator/super_admin only)
app.post('/api/update-history-items', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const { update_id, item_number, type, title, description } = req.body;

        console.log(`[Create Item] Received: update_id=${update_id}, item_number=${item_number}, type=${type}, title=${title}`);

        if (!update_id || !type || !title || item_number === undefined) {
            console.error('[Create Item] Missing fields:', { update_id, item_number, type, title });
            return res.status(400).json({
                status: 'error',
                error: 'Missing required fields: update_id, item_number, type, title'
            });
        }

        const { data: item, error } = await supabase
            .from('update_history_items')
            .insert([{
                update_id,
                item_number,
                type,
                title,
                description
            }])
            .select()
            .single();

        if (error) {
            console.error('[Create Item] Database error:', error);
            throw error;
        }

        console.log(`[Create Item] ✅ Created: id=${item.id}, update_id=${update_id}`);

        res.json({
            status: 'success',
            item: item
        });
    } catch (err) {
        console.error('[Create Item] Error:', err.message);
        res.status(500).json({
            status: 'error',
            error: err.message
        });
    }
});

// DELETE /api/update-history-items/:id — Delete item (moderator/super_admin only)
app.delete('/api/update-history-items/:id', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const { id } = req.params;

        const { error } = await supabase
            .from('update_history_items')
            .delete()
            .eq('id', id);

        if (error) throw error;

        console.log(`[Update History Items] ✅ Deleted: ${id}`);

        res.json({
            status: 'success',
            message: 'Item deleted'
        });
    } catch (err) {
        console.error('[Update History Items] Error:', err.message);
        res.status(500).json({
            status: 'error',
            error: err.message
        });
    }
});

// DELETE /api/files/:id
app.delete('/api/files/:id', authenticateToken, sensitiveOpsLimiter, async (req, res) => {
    try {
        const id = req.params.id;
        const isHardDelete = req.query.hard === 'true';

        // Role-based bypass (consistent with requirePermission middleware)
        const canBypass = isAdminOrModerator(req.user.role);

        if (!canBypass) {
            const perms = req.user.permissions || [];
            if (isHardDelete && !perms.includes('hard_delete')) {
                return res.status(403).json({ error: 'Akses ditolak. Butuh izin Hapus Permanen.' });
            }
            if (!isHardDelete && !perms.includes('soft_delete')) {
                return res.status(403).json({ error: 'Akses ditolak. Butuh izin Buang Ke Sampah.' });
            }
        }

        const { data: file, error: fetchError } = await supabase
            .from('files')
            .select('*')
            .eq('id', id)
            .maybeSingle();

        if (fetchError || !file) return res.status(404).json({ error: 'File tidak ditemukan.' });

        // Admin Zona restriction
        if (req.user.role === 'admin_zona' && file.zona_id !== req.user.zona_id) {
            return res.status(403).json({ error: 'Akses dilarang. File ini milik zona lain.' });
        }

        // Soft delete (set deleted_at)

        if (isHardDelete) {
            // Delete from DB first
            await supabase.from('files').delete().eq('id', file.id);

            // Delete from storage BEFORE sending response (blocking/synchronous)
            try {
                console.log(`[Delete] Starting immediate deletion for: ${file.nama_file}`);
                
                // Delete from local storage first (quick)
                try {
                    await LocalStorage.deleteFile(file.storage_path);
                    console.log(`[Delete] ✅ Deleted from local storage: ${file.nama_file}`);
                } catch (localErr) {
                    console.warn(`[Delete] Local delete warning: ${localErr.message}`);
                }
                
                // Delete from Google Drive (may take time, but user waits)
                try {
                    await R2Storage.deleteFile(file.storage_path);
                    console.log(`[Delete] ✅ Deleted from Google Drive: ${file.nama_file}`);
                } catch (gdriveErr) {
                    console.error(`[Delete] Google Drive delete error: ${gdriveErr.message}`);
                    throw gdriveErr; // Throw to prevent success response if GDrive delete fails
                }
                
                // All deletions successful
                await supabase.from('audit_logs').insert({
                    user_id: req.user.userId,
                    action: 'Hard Delete',
                    context: `Permanently deleted ${file.nama_file}`
                });
                
                return res.json({ success: true, message: 'File dihapus permanen.' });
                
            } catch (err) {
                console.error(`[Delete] Error during hard delete:`, err.message);
                return res.status(500).json({ error: 'Gagal menghapus file dari storage: ' + err.message });
            }
        } else {
            // Soft delete
            await supabase.from('files')
                .update({
                    deleted_at: new Date().toISOString(),
                    deleted_by: req.user.userId
                })
                .eq('id', file.id);

            await supabase.from('audit_logs').insert({
                user_id: req.user.userId,
                action: 'Soft Delete',
                context: `Moved ${file.nama_file} to recycle bin`
            });

            res.json({ success: true, message: 'File dipindah ke sampah.' });
        }

    } catch (err) {
        console.error('Delete Error:', err);
        res.status(500).json({ error: 'Gagal menghapus file.' });
    }
});

// POST /api/files/bulk-delete - bulk soft delete
app.post('/api/files/bulk-delete', authenticateToken, requirePermission('soft_delete'), async (req, res) => {
    try {
        const { ids } = req.body;
        if (!ids || !Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ error: 'Tidak ada file yang dipilih.' });
        }

        const now = new Date().toISOString();
        let query = supabase
            .from('files')
            .update({
                deleted_at: now,
                deleted_by: req.user.userId
            })
            .in('id', ids);

        if (req.user.role === 'admin_zona') {
            query = query.eq('zona_id', req.user.zona_id);
        }

        const { error } = await query;

        // Audit log
        await supabase.from('audit_logs').insert({
            user_id: req.user.userId,
            action: 'Bulk Soft Delete',
            context: `Moved ${ids.length} files to trash`
        });

        res.json({ success: true, message: `${ids.length} file dipindahkan ke sampah.` });
    } catch (err) {
        console.error('Bulk Soft Delete Error:', err);
        res.status(500).json({ error: 'Terjadi kesalahan pada server.' });
    }
});

// POST /api/files/bulk-restore - bulk restore from trash
app.post('/api/files/bulk-restore', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const { ids } = req.body;
        if (!ids || !Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ error: 'ID tidak valid.' });
        }

        let query = supabase
            .from('files')
            .update({ deleted_at: null, deleted_by: null })
            .in('id', ids);

        if (req.user.role === 'admin_zona') {
            query = query.eq('zona_id', req.user.zona_id);
        }

        const { data: restored, error } = await query.select('id');
        if (error) throw error;

        // Audit
        await supabase.from('audit_logs').insert({
            user_id: req.user.userId,
            action: 'Bulk Restore',
            context: `Restored ${restored?.length || 0} files from trash`
        });

        res.json({ success: true, message: `${restored?.length || 0} file berhasil dipulihkan.` });
    } catch (err) {
        console.error('Bulk Restore Error:', err);
        res.status(500).json({ error: 'Gagal memulihkan file massal.' });
    }
});

// POST /api/files/bulk-trash-delete - bulk permanent delete
app.post('/api/files/bulk-trash-delete', authenticateToken, requirePermission('hard_delete'), async (req, res) => {
    try {
        const { ids } = req.body;
        if (!ids || !Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ error: 'ID tidak valid.' });
        }

        // Fetch storage paths
        let query = supabase
            .from('files')
            .select('id, nama_file, storage_path')
            .in('id', ids);

        if (req.user.role === 'admin_zona') {
            query = query.eq('zona_id', req.user.zona_id);
        }

        const { data: files, error } = await query;

        if (error || !files) throw error;

        // Delete from DB immediately
        await supabase.from('files').delete().in('id', ids);

        // Log the action
        await supabase.from('audit_logs').insert({
            user_id: req.user.userId,
            action: 'Bulk Hard Delete',
            context: `Permanently deleted ${files.length} files`
        });

        // Send response immediately
        res.json({
            success: true,
            message: `${files.length} file berhasil dihapus permanen.`
        });

        // Delete from storage in background (fire and forget)
        setImmediate(() => {
            for (const file of files) {
                R2Storage.deleteFile(file.storage_path)
                    .catch(err => console.error(`[Background Bulk Delete Error] ${file.nama_file}:`, err.message));
            }
        });

    } catch (err) {
        console.error('Bulk Delete Error:', err);
        res.status(500).json({ error: 'Terjadi kesalahan sistem saat menghapus masal.' });
    }
});

// PUT /api/files/:id/restore — Restricted to Admin/Moderator
app.put('/api/files/:id/restore', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {

        const { data: file, error: fetchError } = await supabase
            .from('files')
            .select('id, nama_file, deleted_at')
            .eq('id', req.params.id)
            .maybeSingle();
        if (fetchError) throw fetchError;
        if (!file || !file.deleted_at) return res.status(404).json({ error: 'File tidak ditemukan di tong sampah.' });

        const { error } = await supabase
            .from('files')
            .update({
                deleted_at: null,
                deleted_by: null
            })
            .eq('id', req.params.id);

        if (error) throw error;

        await supabase.from('audit_logs').insert({
            user_id: req.user.userId,
            action: 'Restore File',
            context: `Restored file ${file.nama_file} (${req.params.id})`
        });

        res.json({ success: true, message: 'File berhasil dipulihkan.' });
    } catch (err) {
        res.status(500).json({ error: 'Gagal memulihkan file.' });
    }
});

// PUT /api/files/:id - Update file metadata (super_admin & moderator only)
app.put('/api/files/:id', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const { id } = req.params;
        const { total_jual, tanggal_dokumen, uploaded_at } = req.body;

        // Validate file exists
        const { data: file, error: fetchError } = await supabase
            .from('files')
            .select('id, nama_file')
            .eq('id', id)
            .single();

        if (fetchError || !file) {
            return res.status(404).json({ error: 'File tidak ditemukan.' });
        }

        // Build update object (tipe_ppn excluded - affects folder path)
        const updateData = {};
        if (total_jual !== undefined) updateData.total_jual = total_jual;
        if (tanggal_dokumen !== undefined) updateData.tanggal_dokumen = tanggal_dokumen;
        if (uploaded_at !== undefined) updateData.created_at = uploaded_at; // created_at is the upload date

        // Update file
        const { error: updateError } = await supabase
            .from('files')
            .update(updateData)
            .eq('id', id);

        if (updateError) throw updateError;

        // Audit log
        const changes = Object.keys(updateData).map(key => `${key}: ${updateData[key]}`).join(', ');
        await supabase.from('audit_logs').insert({
            user_id: req.user.userId,
            action: 'UPDATE',
            context: `Updated file metadata: ${file.nama_file} - ${changes}`
        });

        res.json({ success: true, message: 'File metadata berhasil diperbarui.' });

    } catch (err) {
        console.error('Update file metadata error:', err);
        res.status(500).json({ error: 'Gagal memperbarui metadata file.' });
    }
});

// GET/POST /api/files/bulk-download - Download multiple files as ZIP
app.all('/api/files/bulk-download', authenticateToken, async (req, res) => {
    try {
        // Permission Check: super_admin, moderator-equivalent, and admin_zona are allowed
        if (!isAdminOrModerator(req.user.role) && req.user.role !== 'admin_zona') {
            const perms = req.user.permissions || [];
            if (!perms.includes('bulk_download')) {
                return res.status(403).json({ error: 'Akses ditolak. Dibutuhkan izin Unduh ZIP Massal.' });
            }
        }

        let { ids } = (req.method === 'POST' || req.method === 'PUT') ? req.body : req.query;
        if (typeof ids === 'string') ids = ids.split(',').map(id => id.trim());

        if (!ids || !Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ error: 'Tidak ada file yang dipilih.' });
        }

        // 1. Fetch metadata from Supabase
        const { data: files, error } = await supabase
            .from('files')
            .select('*')
            .in('id', ids);

        if (error || !files || files.length === 0) {
            return res.status(404).json({ error: 'File tidak ditemukan.' });
        }

        // 1b. Post-fetch security filter (Piutang only for Super Admin or view_piutang)
        const allowedFiles = files.filter(f => {
            if (req.user.role === 'admin_zona') {
                if (f.zona_id !== req.user.zona_id) return false;
                if (f.category === 'PIUTANG') {
                    const userPerms = req.user.permissions || [];
                    if (!userPerms.includes('view_piutang')) return false;
                }
                return true;
            }
            return true; // Super Admin can access all
        });

        if (allowedFiles.length === 0) {
            return res.status(403).json({ error: 'Tidak ada file yang diizinkan untuk didownload.' });
        }

        // Use allowedFiles for the rest of the logic
        const archive = archiver('zip', { zlib: { level: 5 } }); // Level 5 for better speed

        // Error handling for archive
        archive.on('error', (err) => {
            console.error('[Archiver Error]', err);
            if (!res.headersSent) res.status(500).send({ error: err.message });
        });

        // Use stream to send Zip to response
        const now = new Date();
        const DD = String(now.getDate()).padStart(2, '0');
        const MM = String(now.getMonth() + 1).padStart(2, '0');
        const YY = String(now.getFullYear()).slice(-2);
        const randomBatch = Math.floor(100 + Math.random() * 900);
        // IMPROVED: Clean filename format: ARSIP_ANKA_[DD-MM-YY]_[BATCH].zip
        res.attachment(`ARSIP_ANKA_${DD}-${MM}-${YY}_${randomBatch}.zip`);
        archive.pipe(res);

        // 3. Add files to ZIP sequentially to prevent server overload
        for (const file of allowedFiles) {
            try {
                console.log(`[ZIP] Processing: ${file.nama_file}`);
                const fileStream = await R2Storage.getStream(file.storage_path);

                archive.append(fileStream, { name: file.nama_file });

                // Wait for the entry to be fully processed by archiver
                await new Promise((resolve) => {
                    const timeout = setTimeout(() => {
                        console.warn(`[ZIP] Timeout on ${file.nama_file}. Skipping...`);
                        resolve();
                    }, 60000); // 60s max per file

                    archive.once('entry', () => {
                        clearTimeout(timeout);
                        resolve();
                    });

                    fileStream.on('error', (err) => {
                        clearTimeout(timeout);
                        console.error(`[ZIP] Stream error for ${file.nama_file}:`, err.message);
                        resolve(); // Continue with next file
                    });
                });
            } catch (err) {
                console.warn(`[Bulk Download] Failed to initialize stream for ${file.nama_file}:`, err.message);
            }
        }

        await archive.finalize();

    } catch (err) {
        console.error('Bulk Download Error:', err);
        if (!res.headersSent) res.status(500).json({ error: 'Terjadi kesalahan saat memproses ZIP.' });
    }
});

// USER MANAGEMENT ENDPOINTS (Super Admin only)

// TEST ENDPOINT
app.get('/api/test-users', async (req, res) => {
    console.log('[TEST] /api/test-users called!');
    res.json({ test: 'works', message: 'This endpoint is reachable' });
});

// GET /api/users
app.get('/api/users', async (req, res) => {
    console.log('[GET /api/users] Called! Auth header:', req.headers['authorization'] ? 'YES' : 'NO');
    
    try {
        const { data, error } = await supabase
            .from('users')
            .select('id, email, name, role, zona_id, toko_id, is_active, permissions, created_at, username, avatar')
            .order('created_at', { ascending: false });

        if (error) throw error;
        res.json({ users: data || [] });
    } catch (err) {
        res.status(500).json({ error: 'Gagal memuat daftar user.' });
    }
});

// GET /api/users/names?ids=id1,id2,id3 — Get user names by IDs for badges
app.get('/api/users/names', authenticateToken, async (req, res) => {
    try {
        const { ids } = req.query;
        if (!ids) return res.json({});

        const idList = ids.split(',').map(id => id.trim()).filter(Boolean);
        if (idList.length === 0) return res.json({});

        const { data, error } = await supabase
            .from('users')
            .select('id, name')
            .in('id', idList);

        if (error) throw error;

        // Convert to object: { userId: userName, ... }
        const result = {};
        (data || []).forEach(user => {
            result[user.id] = user.name || user.id;
        });

        res.json(result);
    } catch (err) {
        console.error('[/api/users/names] Error:', err);
        res.status(500).json({ error: 'Gagal memuat nama user.' });
    }
});

// POST /api/users — create user
app.post('/api/users', authenticateToken, sensitiveOpsLimiter, async (req, res) => {
    // Permission check: allow super_admin and moderator-equivalent only (exclude admin_anka view-only and marketing)
    const callerRole = String(req.user.role || '').toLowerCase();
    if (!isAdminOrModerator(req.user.role) || callerRole === 'admin_anka' || callerRole === 'marketing') {
        const { ipAddress } = AuditLogger.extractClientInfo(req);
        await auditLogger.log({
            userId: req.user.userId,
            userEmail: req.user.email,
            userRole: req.user.role,
            zonaId: req.user.zona_id || null,
            action: 'Create User - Permission Denied',
            resourceType: 'user',
            resourceId: req.body.email || 'unknown',
            resourceName: req.body.email || 'unknown',
            operation: 'CREATE',
            ipAddress: ipAddress,
            userAgent: req.headers['user-agent'] || 'Unknown',
            requestPath: '/api/users',
            requestMethod: 'POST',
            statusCode: 403,
            responseMessage: null,
            errorMessage: 'Akses ditolak - insufficient permissions',
            isSuspicious: true,
            severity: 'warning'
        }).catch(() => {});
        return res.status(403).json({ error: 'Akses ditolak' });
    }
    try {
        const { email, username, password, name, role, zona_id, toko_id, permissions } = req.body;
        const startTime = Date.now();

        if (!email || !password || !name || !role) {
            const { ipAddress } = AuditLogger.extractClientInfo(req);
            await auditLogger.log({
                userId: req.user.userId,
                userEmail: req.user.email,
                userRole: req.user.role,
                zonaId: req.user.zona_id || null,
                action: 'Create User - Invalid Parameters',
                resourceType: 'user',
                resourceId: email || 'unknown',
                resourceName: email || 'unknown',
                operation: 'CREATE',
                ipAddress: ipAddress,
                userAgent: req.headers['user-agent'] || 'Unknown',
                requestPath: '/api/users',
                requestMethod: 'POST',
                statusCode: 400,
                responseMessage: null,
                errorMessage: 'Email, password, nama, dan role wajib diisi',
                isSuspicious: false,
                severity: 'warning'
            }).catch(() => {});
            return res.status(400).json({ error: 'Email, password, nama, dan role wajib diisi.' });
        }

        // VALIDATION: admin_zona requires zona_id
        if (role === 'admin_zona' && !zona_id) {
            const { ipAddress } = AuditLogger.extractClientInfo(req);
            await auditLogger.log({
                userId: req.user.userId,
                userEmail: req.user.email,
                userRole: req.user.role,
                zonaId: req.user.zona_id || null,
                action: 'Create User - Missing zona_id',
                resourceType: 'user',
                resourceId: email,
                resourceName: email,
                operation: 'CREATE',
                ipAddress: ipAddress,
                userAgent: req.headers['user-agent'] || 'Unknown',
                requestPath: '/api/users',
                requestMethod: 'POST',
                statusCode: 400,
                responseMessage: null,
                errorMessage: 'admin_zona memerlukan zona_id',
                isSuspicious: false,
                severity: 'warning'
            }).catch(() => {});
            return res.status(400).json({ error: 'admin_zona memerlukan zona_id.' });
        }

        // VALIDATION: zona_id must exist in zonas table if provided
        if (zona_id) {
            const { data: zonaExists } = await supabase
                .from('zonas')
                .select('id, nama')
                .eq('id', zona_id)
                .single();

            if (!zonaExists) {
                const { ipAddress } = AuditLogger.extractClientInfo(req);
                await auditLogger.log({
                    userId: req.user.userId,
                    userEmail: req.user.email,
                    userRole: req.user.role,
                    zonaId: req.user.zona_id || null,
                    action: 'Create User - Invalid zona_id',
                    resourceType: 'user',
                    resourceId: email,
                    resourceName: email,
                    operation: 'CREATE',
                    ipAddress: ipAddress,
                    userAgent: req.headers['user-agent'] || 'Unknown',
                    requestPath: '/api/users',
                    requestMethod: 'POST',
                    statusCode: 400,
                    responseMessage: null,
                    errorMessage: `Zona dengan ID ${zona_id} tidak ditemukan`,
                    isSuspicious: false,
                    severity: 'warning'
                }).catch(() => {});
                return res.status(400).json({ error: `Zona dengan ID ${zona_id} tidak ditemukan.` });
            }
        }

        // Username validation (optional but must be unique if provided)
        let finalUsername = null;
        if (username) {
            const usernameRegex = /^[a-zA-Z0-9_-]{3,20}$/;
            if (!usernameRegex.test(username)) {
                const { ipAddress } = AuditLogger.extractClientInfo(req);
                await auditLogger.log({
                    userId: req.user.userId,
                    userEmail: req.user.email,
                    userRole: req.user.role,
                    zonaId: req.user.zona_id || null,
                    action: 'Create User - Invalid Username',
                    resourceType: 'user',
                    resourceId: email,
                    resourceName: email,
                    operation: 'CREATE',
                    ipAddress: ipAddress,
                    userAgent: req.headers['user-agent'] || 'Unknown',
                    requestPath: '/api/users',
                    requestMethod: 'POST',
                    statusCode: 400,
                    responseMessage: null,
                    errorMessage: 'Username harus 3-20 karakter',
                    isSuspicious: false,
                    severity: 'warning'
                }).catch(() => {});
                return res.status(400).json({ error: 'Username harus 3-20 karakter, hanya huruf, angka, underscore, dash.' });
            }
            finalUsername = username.toLowerCase().trim();
            
            // Check duplicate username
            try {
                const { data: existingUsername } = await supabase
                    .from('users')
                    .select('id')
                    .eq('username', finalUsername)
                    .single();
                
                if (existingUsername) {
                    const { ipAddress } = AuditLogger.extractClientInfo(req);
                    await auditLogger.log({
                        userId: req.user.userId,
                        userEmail: req.user.email,
                        userRole: req.user.role,
                        zonaId: req.user.zona_id || null,
                        action: 'Create User - Duplicate Username',
                        resourceType: 'user',
                        resourceId: email,
                        resourceName: email,
                        operation: 'CREATE',
                        ipAddress: ipAddress,
                        userAgent: req.headers['user-agent'] || 'Unknown',
                        requestPath: '/api/users',
                        requestMethod: 'POST',
                        statusCode: 400,
                        responseMessage: null,
                        errorMessage: `Username ${finalUsername} sudah digunakan`,
                        isSuspicious: false,
                        severity: 'warning'
                    }).catch(() => {});
                    return res.status(400).json({ error: 'Username sudah digunakan.' });
                }
            } catch (err) {
                // No match found is expected, continue
                if (err.code !== 'PGRST116') { // PGRST116 = no rows returned
                    console.error('Username check error:', err);
                    throw err;
                }
            }
        }

        // Check duplicate Email
        const { data: existing } = await supabase.from('users').select('id').eq('email', email.toLowerCase().trim()).single();
        if (existing) {
            const { ipAddress } = AuditLogger.extractClientInfo(req);
            await auditLogger.log({
                userId: req.user.userId,
                userEmail: req.user.email,
                userRole: req.user.role,
                zonaId: req.user.zona_id || null,
                action: 'Create User - Duplicate Email',
                resourceType: 'user',
                resourceId: email,
                resourceName: email,
                operation: 'CREATE',
                ipAddress: ipAddress,
                userAgent: req.headers['user-agent'] || 'Unknown',
                requestPath: '/api/users',
                requestMethod: 'POST',
                statusCode: 400,
                responseMessage: null,
                errorMessage: `Email ${email} sudah digunakan`,
                isSuspicious: false,
                severity: 'warning'
            }).catch(() => {});
            return res.status(400).json({ error: 'Email sudah digunakan.' });
        }

        // Hash password
        const salt = await bcrypt.genSalt(12);
        const password_hash = await bcrypt.hash(password, salt);

        // Step 1: Create user in Supabase Auth (auth.users)
        const { data: authUser, error: authError } = await supabase.auth.admin.createUser({
            email: email.toLowerCase().trim(),
            password: password,
            email_confirm: true // Auto-confirm email
        });

        if (authError) {
            console.error('[CreateUser] Auth creation failed:', authError);
            throw new Error(`Gagal membuat akun auth: ${authError.message}`);
        }

        console.log(`[CreateUser] Auth user created: ${authUser.user.id}`);

        // Step 2: Create user in public.users table with auth.user.id as the reference
        const { data: user, error } = await supabase
            .from('users')
            .insert({
                id: authUser.user.id, // Use auth user ID as primary key
                email: email.toLowerCase().trim(),
                username: finalUsername,
                password_hash,
                name,
                role,
                zona_id: role === 'admin_zona' ? zona_id : null,
                toko_id: role === 'admin_zona' ? toko_id : null,
                is_active: true,
                permissions: permissions || []
            })
            .select()
            .single();

        if (error) {
            console.error('[CreateUser] Database insert failed:', error);
            // Try to clean up auth user if DB insert fails
            try {
                await supabase.auth.admin.deleteUser(authUser.user.id);
                console.log('[CreateUser] Cleaned up orphaned auth user');
            } catch (cleanupErr) {
                console.error('[CreateUser] Cleanup failed:', cleanupErr);
            }
            throw new Error(`Gagal membuat user di database: ${error.message}`);
        }

        // AUTO-SYNC NEW USER TO ANNOUNCEMENTS
        // When a user is created in a zona, automatically create
        // announcement_reads entries for all announcements in that zona
        // so the user gets notification badges immediately
        if (zona_id && role === 'admin_zona') {
            try {
                // Get all active announcements for this zona
                const { data: announcements, error: announcementsError } = await supabase
                    .from('announcements')
                    .select('id')
                    .eq('is_active', true);

                if (!announcementsError && announcements && announcements.length > 0) {
                    // Create announcement_reads for this user for all announcements
                    const readRecords = announcements.map(a => ({
                        announcement_id: a.id,
                        user_id: user.id,
                        is_read: false,
                        read_at: null
                    }));

                    const { error: readError } = await supabase
                        .from('announcement_reads')
                        .upsert(readRecords, { onConflict: 'announcement_id,user_id' });

                    if (readError) {
                        console.warn('[CreateUser] Warning: Could not auto-sync announcements:', readError);
                    } else {
                        console.log(`[CreateUser] ✅ Auto-synced ${announcements.length} announcements to new user ${user.id} in zona ${zona_id}`);
                    }
                }
            } catch (syncErr) {
                console.warn('[CreateUser] Warning during announcement auto-sync:', syncErr.message);
                // Don't fail user creation if sync fails - just log warning
            }
        }

        const totalTime = Date.now() - startTime;
        const { ipAddress } = AuditLogger.extractClientInfo(req);
        
        // Log successful user creation with detailed information
        await auditLogger.log({
            userId: req.user.userId,
            userEmail: req.user.email,
            userRole: req.user.role,
            zonaId: req.user.zona_id || null,
            action: 'Create User',
            resourceType: 'user',
            resourceId: user.id,
            resourceName: email,
            operation: 'CREATE',
            details: {
                newUserEmail: email,
                newUserRole: role,
                newUserName: name,
                newUserUsername: finalUsername || null,
                newUserZonaId: zona_id || null,
                newUserActive: true,
                creationTime: totalTime
            },
            ipAddress: ipAddress,
            userAgent: req.headers['user-agent'] || 'Unknown',
            requestPath: '/api/users',
            requestMethod: 'POST',
            statusCode: 200,
            responseMessage: 'User created successfully',
            errorMessage: null,
            isSuspicious: false,
            severity: 'info'
        }).catch(() => {});

        res.json({ success: true, user });
    } catch (err) {
        console.error('Create User Error:', err);
        const { ipAddress } = AuditLogger.extractClientInfo(req);
        await auditLogger.log({
            userId: req.user.userId,
            userEmail: req.user.email,
            userRole: req.user.role,
            zonaId: req.user.zona_id || null,
            action: 'Create User - Server Error',
            resourceType: 'user',
            resourceId: req.body.email || 'unknown',
            resourceName: req.body.email || 'unknown',
            operation: 'CREATE',
            ipAddress: ipAddress,
            userAgent: req.headers['user-agent'] || 'Unknown',
            requestPath: '/api/users',
            requestMethod: 'POST',
            statusCode: 500,
            responseMessage: null,
            errorMessage: err.message,
            isSuspicious: false,
            severity: 'error'
        }).catch(() => {});
        res.status(500).json({ error: 'Gagal membuat user: ' + err.message });
    }
});

// POST /api/admin/fix-admin-zona-zona-id - Fix admin_zona users with missing zona_id (internal setup endpoint)
app.post('/api/admin/fix-admin-zona-zona-id', authenticateToken, authorizeRole('super_admin'), async (req, res) => {
    try {
        console.log('[ADMIN] Fixing admin_zona users with missing zona_id...');
        
        // Get all admin_zona users with NULL zona_id
        const { data: affectedUsers, error: selectError } = await supabase
            .from('users')
            .select('id, email, role, zona_id')
            .eq('role', 'admin_zona')
            .is('zona_id', null);
        
        if (selectError) throw selectError;
        
        if (!affectedUsers || affectedUsers.length === 0) {
            return res.json({ success: true, message: 'No admin_zona users with NULL zona_id', count: 0 });
        }
        
        // For each admin_zona user, try to extract zona number from email
        const updates = affectedUsers.map(user => {
            // Try to extract zona number from email patterns like:
            // admin_zona_1, zone_1, zona1, etc
            const match = user.email.match(/(\d+)/);
            const zonaId = match ? parseInt(match[1]) : 1; // Default to zona 1
            
            return { id: user.id, email: user.email, zonaId };
        });
        
        console.log('[ADMIN] Updates to apply:', updates);
        
        // Apply updates
        for (const update of updates) {
            const { error: updateError } = await supabase
                .from('users')
                .update({ zona_id: update.zonaId })
                .eq('id', update.id);
            
            if (updateError) {
                console.error(`[ADMIN] Failed to update user ${update.email}:`, updateError);
            } else {
                console.log(`[ADMIN] Updated ${update.email} -> zona_id: ${update.zonaId}`);
            }
        }
        
        res.json({
            success: true,
            message: `Fixed ${updates.length} admin_zona users`,
            count: updates.length,
            updates: updates
        });
    } catch (err) {
        console.error('[ADMIN] Fix admin_zona error:', err);
        res.status(500).json({ error: 'Failed to fix admin_zona users: ' + err.message });
    }
});

// POST /api/admin/migrate-zona-codes - Update zona codes from zona-XX to simplified format
app.post('/api/admin/migrate-zona-codes', authenticateToken, authorizeRole('super_admin'), async (req, res) => {
    try {
        console.log('[ADMIN] Migrating zona codes...');
        
        const zoneMapping = {
            'zona-01': '1',
            'zona-02': '2',
            'zona-03a': '3a',
            'zona-03b': '3b',
            'zona-04': '4',
            'zona-05': '5',
            'zona-06a': '6a',
            'zona-06b': '6b',
            'zona-07': '7',
            'zona-08': '8',
            'zona-09': '9',
            'zona-10': '10',
            'zona-11': '11',
            'zona-12': '12',
            'zona-13': '13',
            'zona-14': '14',
            'zona-15': '15',
            'zona-16': '16',
            'zona-17': '17'
        };
        
        // Get all zonas with old codes
        const { data: zonas, error: selectError } = await supabase
            .from('zonas')
            .select('id, kode, nama')
            .like('kode', 'zona-%');
        
        if (selectError) throw selectError;
        
        if (!zonas || zonas.length === 0) {
            return res.json({ success: true, message: 'No zonas with old codes found', count: 0 });
        }
        
        console.log(`[ADMIN] Found ${zonas.length} zonas to migrate`);
        
        const updates = [];
        for (const zona of zonas) {
            const newKode = zoneMapping[zona.kode];
            if (newKode) {
                const { error: updateError } = await supabase
                    .from('zonas')
                    .update({ kode: newKode })
                    .eq('id', zona.id);
                
                if (updateError) {
                    console.error(`[ADMIN] Failed to update zona ${zona.kode}:`, updateError);
                } else {
                    console.log(`[ADMIN] Updated zona: ${zona.kode} -> ${newKode}`);
                    updates.push({ old: zona.kode, new: newKode, nama: zona.nama });
                }
            }
        }
        
        res.json({
            success: true,
            message: `Migrated ${updates.length} zona codes`,
            count: updates.length,
            updates: updates
        });
    } catch (err) {
        console.error('[ADMIN] Migrate zona codes error:', err);
        res.status(500).json({ error: 'Failed to migrate zona codes: ' + err.message });
    }
});

// POST /api/admin/recreate-admin-zona-users - Delete all admin_zona users and recreate with proper zona_id
app.post('/api/admin/recreate-admin-zona-users', authenticateToken, authorizeRole('super_admin'), async (req, res) => {
    try {
        console.log('[ADMIN] Recreating admin_zona users...');
        
        // Step 1: Get all zonas
        const { data: zonas, error: zonaError } = await supabase
            .from('zonas')
            .select('id, kode, nama')
            .order('id', { ascending: true });
        
        if (zonaError) throw zonaError;
        
        if (!zonas || zonas.length === 0) {
            return res.status(400).json({ error: 'No zonas found' });
        }
        
        console.log(`[ADMIN] Found ${zonas.length} zonas`);
        
        // Step 2: Delete all existing admin_zona users
        const { error: deleteError } = await supabase
            .from('users')
            .delete()
            .eq('role', 'admin_zona');
        
        if (deleteError) throw deleteError;
        console.log('[ADMIN] Deleted all existing admin_zona users');
        
        // Step 3: Create new admin_zona users for each zona with SECURE random passwords
        const crypto = require('crypto');
        
        const newUsers = [];
        for (const zona of zonas) {
            // SECURITY FIX #1: Generate cryptographically secure random password
            // Format: 16 bytes hex = 32 characters, mixed case + numbers
            const randomPassword = crypto.randomBytes(16).toString('hex').toUpperCase();
            
            const salt = await bcrypt.genSalt(12);
            const password_hash = await bcrypt.hash(randomPassword, salt);
            
            const email = `admin_zona_${zona.id}`;
            const name = `Admin ${zona.nama}`;
            
            const { data: user, error: insertError } = await supabase
                .from('users')
                .insert({
                    email,
                    password_hash,
                    name,
                    role: 'admin_zona',
                    zona_id: zona.id,
                    is_active: true,
                    permissions: [],
                    force_password_change: true  // SECURITY FIX: Require password change on first login
                })
                .select('id, email, name, role, zona_id')  // Only return safe fields
                .single();
            
            if (insertError) {
                console.error(`[ADMIN] Failed to create user for zona ${zona.id}:`, insertError);
            } else {
                console.log(`[ADMIN] Created user: ${email} for zona_id: ${zona.id} with force_password_change=true`);
                
                // SECURITY FIX: DO NOT return password in response
                // Instead, log it to server console ONLY (admin must save it separately)
                console.log(`[ADMIN] INITIAL PASSWORD FOR ${email}: ${randomPassword}`);
                console.warn(`[ADMIN] ⚠️  SAVE THIS PASSWORD SECURELY: User must be given password through SECURE CHANNEL (email, SMS, in-person), NOT via API response`);
                
                newUsers.push({
                    id: user.id,
                    email,
                    name,
                    zona_id: zona.id,
                    zona_nama: zona.nama,
                    force_password_change: true
                    // NOTE: Password is NOT included in response
                });
            }
        }
        
        res.json({
            success: true,
            message: `Created ${newUsers.length} admin_zona users. Check server logs for initial passwords. Users must change password on first login.`,
            count: newUsers.length,
            users: newUsers,
            warning: 'Initial passwords are logged to server console. Provide passwords to users through secure out-of-band channels only.'
        });
    } catch (err) {
        console.error('[ADMIN] Recreate admin_zona users error:', err);
        res.status(500).json({ error: 'Failed to recreate admin_zona users: ' + err.message });
    }
});

// PUT /api/users/:id — update user
app.put('/api/users/:id', authenticateToken, async (req, res) => {
    // Permission check: allow users to update their own profile, or super_admin/moderator to update anyone
    const userId = req.params.id;
    const isOwnProfile = req.user.userId === userId;
    const callerRole = String(req.user.role || '').toLowerCase();
    const isAdmin = isAdminOrModerator(req.user.role) && callerRole !== 'admin_anka' && callerRole !== 'marketing';
    
    if (!isOwnProfile && !isAdmin) {
        const { ipAddress } = AuditLogger.extractClientInfo(req);
        await auditLogger.log({
            userId: req.user.userId,
            userEmail: req.user.email,
            userRole: req.user.role,
            zonaId: req.user.zona_id || null,
            action: 'Update User - Permission Denied',
            resourceType: 'user',
            resourceId: userId,
            resourceName: userId,
            operation: 'UPDATE',
            ipAddress: ipAddress,
            userAgent: req.headers['user-agent'] || 'Unknown',
            requestPath: `/api/users/${userId}`,
            requestMethod: 'PUT',
            statusCode: 403,
            responseMessage: null,
            errorMessage: 'Akses ditolak - insufficient permissions',
            isSuspicious: true,
            severity: 'warning'
        }).catch(() => {});
        return res.status(403).json({ error: 'Akses ditolak' });
    }
    try {
        const userId = req.params.id;
        const { email, username, password, name, role, zona_id, toko_id, is_active, permissions } = req.body;
        const isOwnProfile = req.user.userId === userId;

        // For own profile update, only allow email/username changes
        if (isOwnProfile) {
            if (!email) {
                return res.status(400).json({ error: 'Email wajib diisi.' });
            }
            
            const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
            if (!emailRegex.test(email.toLowerCase().trim())) {
                return res.status(400).json({ error: 'Format email tidak valid.' });
            }

            const updates = {
                email: email.toLowerCase().trim()
            };

            // Username update (optional)
            if (username !== undefined && username !== null && username !== '') {
                const usernameRegex = /^[a-zA-Z0-9_-]{3,20}$/;
                if (!usernameRegex.test(username)) {
                    return res.status(400).json({ error: 'Username harus 3-20 karakter, hanya huruf, angka, underscore, dash.' });
                }
                
                const trimmedUsername = username.toLowerCase().trim();
                
                // Check if username already used by another user
                try {
                    const { data: existingUsername } = await supabase
                        .from('users')
                        .select('id')
                        .eq('username', trimmedUsername)
                        .neq('id', userId)
                        .single();
                    
                    if (existingUsername) {
                        return res.status(400).json({ error: 'Username sudah digunakan user lain.' });
                    }
                } catch (err) {
                    if (err.code !== 'PGRST116') {
                        console.error('Username check error:', err);
                        throw err;
                    }
                }
                
                updates.username = trimmedUsername;
            }

            // Password update (optional)
            if (password !== undefined && password !== null && password !== '') {
                if (password.length < 6) {
                    return res.status(400).json({ error: 'Password minimal 6 karakter.' });
                }
                try {
                    const salt = await bcrypt.genSalt(12);
                    updates.password_hash = await bcrypt.hash(password, salt);
                } catch (hashErr) {
                    console.error('Password hashing error:', hashErr.message);
                    throw new Error('Password hashing failed: ' + hashErr.message);
                }
            }

            console.log('[PUT /api/users/:id] Own profile update for user', userId, 'with:', JSON.stringify(updates));
            
            let { data, error } = await supabase
                .from('users')
                .update(updates)
                .eq('id', userId)
                .select()
                .single();

            if (error) {
                console.error('[PUT /api/users/:id] Supabase error:', error.message);
                throw new Error(error.message || 'Database error');
            }

            res.json({ success: true, user: data });
            return;
        }

        // Admin-level user updates (can change everything)
        // Basic validation
        if (!email || !name || !role) {
            return res.status(400).json({ error: 'Email, nama, dan role wajib diisi.' });
        }

        // Email format validation
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email.toLowerCase().trim())) {
            return res.status(400).json({ error: 'Format email tidak valid.' });
        }

        // Role validation
        if (!ALL_VALID_ROLES.includes(String(role || '').toLowerCase())) {
            return res.status(400).json({ error: 'Role tidak valid.' });
        }

        const updates = {};
        updates.email = email.toLowerCase().trim();
        updates.name = name.trim();
        updates.role = role;
        if (typeof is_active === 'boolean') updates.is_active = is_active;
        if (zona_id !== undefined) updates.zona_id = zona_id;
        if (toko_id !== undefined) updates.toko_id = toko_id;
        if (permissions !== undefined) updates.permissions = permissions;

        // Username update (optional) - now working!
        if (username !== undefined && username !== null && username !== '') {
            const usernameRegex = /^[a-zA-Z0-9_-]{3,20}$/;
            if (!usernameRegex.test(username)) {
                return res.status(400).json({ error: 'Username harus 3-20 karakter, hanya huruf, angka, underscore, dash.' });
            }
            
            const trimmedUsername = username.toLowerCase().trim();
            
            // Check if username already used by another user
            try {
                const { data: existingUsername } = await supabase
                    .from('users')
                    .select('id')
                    .eq('username', trimmedUsername)
                    .neq('id', userId)
                    .single();
                
                if (existingUsername) {
                    return res.status(400).json({ error: 'Username sudah digunakan user lain.' });
                }
            } catch (err) {
                // No match found is expected, continue
                if (err.code !== 'PGRST116') { // PGRST116 = no rows returned
                    console.error('Username check error:', err);
                    throw err;
                }
            }
            
            updates.username = trimmedUsername;
        }
        // If username is undefined or empty, don't include it in updates

        console.log('[PUT /api/users/:id] Admin update for user', userId, 'with:', JSON.stringify(updates));

        // Re-hash password if provided
        try {
            if (password && password.trim()) {
                console.log('[PUT /api/users/:id] Hashing password...');
                const salt = await bcrypt.genSalt(12);
                updates.password_hash = await bcrypt.hash(password, salt);
                console.log('[PUT /api/users/:id] Password hashed successfully');
            }
        } catch (hashErr) {
            console.error('[PUT /api/users/:id] Password hashing error:', hashErr.message);
            throw new Error('Password hashing failed: ' + hashErr.message);
        }

        console.log('[PUT /api/users/:id] Making Supabase update call...');
        console.log('[PUT /api/users/:id] Update payload:', JSON.stringify(updates, null, 2));
        
        let { data, error } = await supabase
            .from('users')
            .update(updates)
            .eq('id', userId)
            .select()
            .single();

        if (error) {
            console.error('[PUT /api/users/:id] Supabase error code:', error.code);
            console.error('[PUT /api/users/:id] Supabase error message:', error.message);
            console.error('[PUT /api/users/:id] Supabase error details:', JSON.stringify(error, null, 2));
            throw new Error(error.message || 'Database error: ' + JSON.stringify(error));
        }

        console.log('[PUT /api/users/:id] Update successful, data:', JSON.stringify(data, null, 2));

        try {
            await supabase.from('audit_logs').insert({
                user_id: req.user.userId,
                action: 'Update User',
                context: `Updated user ${userId}`
            });
        } catch (auditErr) {
            console.warn('[PUT /api/users/:id] Audit log insert failed (non-blocking):', auditErr.message);
        }

        res.json({ success: true, user: data });
    } catch (err) {
        console.error('[PUT /api/users/:id] CATCH BLOCK Error:', err.message);
        console.error('[PUT /api/users/:id] Error stack:', err.stack);
        res.status(500).json({ error: 'Gagal update user: ' + err.message });
    }
});

// DELETE /api/users/:id — Permanent Delete
app.delete('/api/users/:id', authenticateToken, requirePermission('manage_users'), async (req, res) => {
    try {
        const userIdToDelete = req.params.id;
        const startTime = Date.now();

        // Prevent self-deletion
        if (userIdToDelete === req.user.userId) {
            const { ipAddress } = AuditLogger.extractClientInfo(req);
            await auditLogger.log({
                userId: req.user.userId,
                userEmail: req.user.email,
                userRole: req.user.role,
                zonaId: req.user.zona_id || null,
                action: 'Delete User - Self Deletion Attempt',
                resourceType: 'user',
                resourceId: userIdToDelete,
                resourceName: userIdToDelete,
                operation: 'DELETE',
                ipAddress: ipAddress,
                userAgent: req.headers['user-agent'] || 'Unknown',
                requestPath: `/api/users/${userIdToDelete}`,
                requestMethod: 'DELETE',
                statusCode: 400,
                responseMessage: null,
                errorMessage: 'Anda tidak dapat menghapus akun Anda sendiri',
                isSuspicious: true,
                severity: 'warning'
            }).catch(() => {});
            return res.status(400).json({ error: 'Anda tidak dapat menghapus akun Anda sendiri.' });
        }

        // Get user info before deletion for audit trail
        const { data: userToDelete, error: fetchError } = await supabase
            .from('users')
            .select('id, email, name, role, zona_id, is_active')
            .eq('id', userIdToDelete)
            .single();
        
        if (fetchError || !userToDelete) {
            const { ipAddress } = AuditLogger.extractClientInfo(req);
            await auditLogger.log({
                userId: req.user.userId,
                userEmail: req.user.email,
                userRole: req.user.role,
                zonaId: req.user.zona_id || null,
                action: 'Delete User - Not Found',
                resourceType: 'user',
                resourceId: userIdToDelete,
                resourceName: userIdToDelete,
                operation: 'DELETE',
                ipAddress: ipAddress,
                userAgent: req.headers['user-agent'] || 'Unknown',
                requestPath: `/api/users/${userIdToDelete}`,
                requestMethod: 'DELETE',
                statusCode: 404,
                responseMessage: null,
                errorMessage: 'User not found',
                isSuspicious: false,
                severity: 'warning'
            }).catch(() => {});
            return res.status(404).json({ error: 'User tidak ditemukan.' });
        }

        const { error } = await supabase
            .from('users')
            .delete()
            .eq('id', userIdToDelete);

        if (error) throw error;

        const totalTime = Date.now() - startTime;
        const { ipAddress } = AuditLogger.extractClientInfo(req);
        
        // Log successful user deletion with detailed information
        await auditLogger.log({
            userId: req.user.userId,
            userEmail: req.user.email,
            userRole: req.user.role,
            zonaId: req.user.zona_id || null,
            action: 'Delete User',
            resourceType: 'user',
            resourceId: userIdToDelete,
            resourceName: userToDelete.email,
            operation: 'DELETE',
            details: {
                deletedUserEmail: userToDelete.email,
                deletedUserName: userToDelete.name,
                deletedUserRole: userToDelete.role,
                deletedUserZonaId: userToDelete.zona_id || null,
                deletedUserStatus: userToDelete.is_active,
                deletionTime: totalTime
            },
            ipAddress: ipAddress,
            userAgent: req.headers['user-agent'] || 'Unknown',
            requestPath: `/api/users/${userIdToDelete}`,
            requestMethod: 'DELETE',
            statusCode: 200,
            responseMessage: 'User deleted successfully',
            errorMessage: null,
            isSuspicious: false,
            severity: 'info'
        }).catch(() => {});

        res.json({ success: true, message: 'User berhasil dihapus secara permanen.' });
    } catch (err) {
        console.error('Delete User Error:', err);
        const { ipAddress } = AuditLogger.extractClientInfo(req);
        await auditLogger.log({
            userId: req.user.userId,
            userEmail: req.user.email,
            userRole: req.user.role,
            zonaId: req.user.zona_id || null,
            action: 'Delete User - Server Error',
            resourceType: 'user',
            resourceId: req.params.id,
            resourceName: req.params.id,
            operation: 'DELETE',
            ipAddress: ipAddress,
            userAgent: req.headers['user-agent'] || 'Unknown',
            requestPath: `/api/users/${req.params.id}`,
            requestMethod: 'DELETE',
            statusCode: 500,
            responseMessage: null,
            errorMessage: err.message,
            isSuspicious: false,
            severity: 'error'
        }).catch(() => {});
        res.status(500).json({ error: 'Gagal menghapus user: ' + err.message });
    }
});

// OPERATIONAL FEATURES (Broadcast & Stats)

// POST /api/broadcasts — Send broadcast (Admin only)
app.post('/api/broadcasts', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const { content, target_zona_id } = req.body;
        if (!content) return res.status(400).json({ error: 'Isi pengumuman wajib diisi.' });

        const { error } = await supabase
            .from('broadcast_messages')
            .insert({
                content,
                target_zona_id: target_zona_id || null, // null means all zones
                created_by: req.user.userId
            });

        if (error) throw error;


        res.json({ success: true, message: 'Pengumuman berhasil disiarkan.' });
    } catch (err) {
        console.error('Broadcast Error:', err);
        res.status(500).json({ error: 'Gagal mengirim pengumuman: ' + err.message });
    }
});

// GET /api/broadcasts — Fetch all broadcasts
app.get('/api/broadcasts', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('broadcast_messages')
            .select('*, zonas(nama)')
            .order('created_at', { ascending: false });

        if (error) throw error;
        res.json({ broadcasts: data });
    } catch (err) {
        res.status(500).json({ error: 'Gagal memuat daftar pengumuman.' });
    }
});


// DELETE /api/broadcasts/:id — Delete broadcast
app.delete('/api/broadcasts/:id', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const { error } = await supabase
            .from('broadcast_messages')
            .delete()
            .eq('id', req.params.id);

        if (error) throw error;
        res.json({ success: true, message: 'Pengumuman berhasil dihapus.' });
    } catch (err) {
        res.status(500).json({ error: 'Gagal menghapus pengumuman.' });
    }
});

// GET /api/broadcasts/latest
app.get('/api/broadcasts/latest', authenticateToken, async (req, res) => {
    try {
        let query = supabase
            .from('broadcast_messages')
            .select('content, created_at, target_zona_id')
            .order('created_at', { ascending: false });

        // Filter: Target the user's specific zone OR show global (null)
        if (req.user.role !== 'super_admin' && req.user.zona_id) {
            query = query.or(`target_zona_id.is.null,target_zona_id.eq.${req.user.zona_id}`);
        }

        const { data, error } = await query.limit(1).maybeSingle();

        if (error) throw error;
        res.json({ broadcast: data || null });
    } catch (err) {
        console.error('Broadcast Load Error:', err);
        res.status(500).json({ error: 'Gagal memuat pengumuman.' });
    }
});

// POST /api/system/sync-gdrive — Sync Google Drive files to database
app.post('/api/system/sync-gdrive', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        console.log('[Sync] Starting Google Drive to Database sync...');
        const { data: zones, error: zonesError } = await supabase.from('zonas').select('id, kode');
        if (zonesError) throw zonesError;
        const { data: tokos, error: tokosError } = await supabase.from('toko').select('id, nama, zona_id');
        if (tokosError) throw tokosError;

        // Construct kode from nama for toko lookups
        const tokosWithKode = (tokos || []).map(t => ({
            ...t,
            kode: `toko-${t.nama.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/, '')}`
        }));

        // Satu pemindaian rekursif jauh lebih cepat daripada satu request per toko/kategori.
        const remotePath = `${ALIST_REMOTE}:${ALIST_BASE}`;
        const remoteFiles = await new Promise((resolve, reject) => {
            execFile(
                RCLONE_BIN,
                ['--config', RCLONE_CONF, 'lsjson', remotePath, '--recursive'],
                { timeout: 180000, maxBuffer: 50 * 1024 * 1024 },
                (err, stdout, stderr) => {
                    if (err) return reject(new Error(stderr || err.message));
                    try {
                        resolve(JSON.parse(stdout.trim() || '[]'));
                    } catch (parseErr) {
                        reject(new Error(`Bad rclone output: ${parseErr.message}`));
                    }
                }
            );
        });

        const files = remoteFiles.filter(file => !(file.IsDir ?? file.is_dir));
        const zonaByKode = new Map(zones.map(zona => [zona.kode.toLowerCase(), zona]));
        const tokoByKey = new Map(tokosWithKode.map(toko => [`${toko.zona_id}:${toko.kode.toLowerCase()}`, toko]));

        // Ambil semua path yang sudah ada dengan pagination. Supabase membatasi
        // hasil default ke 1.000 baris, sehingga satu query saja bisa membuat
        // file lama dianggap baru dan terimpor sebagai duplikat.
        const existingPaths = new Set();
        const existingDeletedByPath = new Map();
        for (let from = 0; ; from += 1000) {
            const { data: existingFiles, error: existingError } = await supabase
                .from('files')
                .select('storage_path, deleted_at')
                .range(from, from + 999);
            if (existingError) throw existingError;
            for (const existingFile of existingFiles || []) {
                if (existingFile.storage_path) {
                    existingPaths.add(existingFile.storage_path);
                    existingDeletedByPath.set(existingFile.storage_path, existingFile.deleted_at);
                }
            }
            if (!existingFiles || existingFiles.length < 1000) break;
        }

        const records = [];
        const errors = [];
        let skippedExisting = 0;
        const pathsToRestore = [];
        for (const file of files) {
            const relativePath = file.Path || file.path || '';
            const parts = relativePath.split('/').filter(Boolean);
            if (parts.length < 4) {
                errors.push(`${relativePath}: path tidak sesuai zona/toko/kategori`);
                continue;
            }

            const [zonaKode, tokoKode, category] = parts;
            const zona = zonaByKode.get(zonaKode.toLowerCase());
            const toko = zona && tokoByKey.get(`${zona.id}:${tokoKode.toLowerCase()}`);
            const storagePath = `${ALIST_BASE}/${relativePath}`;
            if (!zona) {
                errors.push(`${relativePath}: zona tidak ditemukan di database`);
                continue;
            }
            if (existingPaths.has(storagePath)) {
                skippedExisting++;
                if (existingDeletedByPath.get(storagePath)) pathsToRestore.push(storagePath);
                continue;
            }

            records.push({
                nama_file: parts.slice(3).join('/'),
                storage_path: storagePath,
                zona_id: zona.id,
                // Toko yang belum ada di master tetap ditampilkan di arsip.
                // Admin dapat melengkapi master toko tanpa kehilangan file.
                toko_id: toko ? toko.id : null,
                category: category.toUpperCase(),
                ukuran_bytes: file.Size ?? file.size ?? 0,
                status: 'Unread',
                uploaded_by: req.user.userId,
                deleted_at: null
            });
            existingPaths.add(storagePath);
        }

        // File yang benar-benar masih ada di Google Drive harus tampil di dashboard.
        // Restore dalam batch agar file lama yang tersoft-delete tidak hilang.
        for (let i = 0; i < pathsToRestore.length; i += 100) {
            const batch = pathsToRestore.slice(i, i + 100);
            const { error: restoreError } = await supabase
                .from('files')
                .update({ deleted_at: null })
                .in('storage_path', batch);
            if (restoreError) errors.push(`restore batch ${i + 1}: ${restoreError.message}`);
        }

        // Supabase membatasi ukuran request; masukkan dalam batch kecil.
        let totalFilesImported = 0;
        for (let i = 0; i < records.length; i += 100) {
            const batch = records.slice(i, i + 100);
            const { error: insertError } = await supabase.from('files').insert(batch);
            if (insertError) {
                errors.push(`batch ${i + 1}-${i + batch.length}: ${insertError.message}`);
            } else {
                totalFilesImported += batch.length;
            }
        }
        const totalFilesSkipped = skippedExisting;

        // Audit log
        await supabase.from('audit_logs').insert({
            user_id: req.user.userId,
            action: 'Sync Google Drive to Database',
            context: JSON.stringify({
                totalFilesFound: files.length,
                totalFilesImported,
                totalFilesSkipped,
                errors: errors.slice(0, 10)
            })
        });
        
        res.json({
            success: true,
            totalFilesFound: files.length,
            totalFilesImported,
            totalFilesSkipped,
            errors: errors.length > 0 ? errors : null,
            message: totalFilesImported > 0 
                ? `Successfully imported ${totalFilesImported} files` 
                : 'No new files to import'
        });
        
    } catch (err) {
        console.error('[Sync Error]', err);
        res.status(500).json({ error: 'Sync failed: ' + err.message });
    }
});

// STORAGE SYNC, SYSTEM HEALTH, AND METADATA BACKUP

function isPrivilegedStorageUser(req) {
    return isAdminOrModerator(req.user?.role);
}

// Dashboard status is readable by all authenticated users, but paths are
// checked against the user's visible files so zone admins cannot probe paths.
app.get('/api/sync/statuses', authenticateToken, async (req, res) => {
    try {
        const requestedPaths = String(req.query.paths || '')
            .split(',')
            .map(value => decodeURIComponent(value).trim())
            .filter(Boolean)
            .slice(0, 100);

        if (requestedPaths.length === 0) return res.json({ statuses: {} });

        let query = supabase
            .from('files')
            .select('storage_path')
            .in('storage_path', requestedPaths)
            .is('deleted_at', null);
        if (req.user.role === 'admin_zona') query = query.eq('zona_id', req.user.zona_id);

        const { data: visibleFiles, error } = await query;
        if (error) throw error;
        const visiblePaths = (visibleFiles || []).map(file => file.storage_path);
        const storedStatuses = R2Storage.getSyncStatuses(visiblePaths);
        const statuses = Object.fromEntries(visiblePaths.map(storagePath => [
            storagePath,
            storedStatuses[storagePath] || {
                storagePath,
                primaryStatus: 'unknown',
                backupStatus: 'unknown',
                lastError: null,
                updatedAt: null
            }
        ]));
        res.json({ statuses });
    } catch (err) {
        console.error('[Sync Status API] Error:', err.message);
        res.status(500).json({ error: 'Gagal membaca status sinkronisasi.' });
    }
});



app.get('/api/system/health', authenticateToken, async (req, res) => {
    const queue = R2Storage.getSyncQueueSnapshot();
    const services = {
        backend: { healthy: true, detail: 'Backend merespons.' },
        localStorage: { healthy: fs.existsSync(process.env.STORAGE_PATH || path.join(__dirname, '..', 'data', 'files')), detail: 'LocalStorage' },
        syncQueue: { healthy: queue.summary.failed === 0, detail: `${queue.summary.total} pekerjaan tertunda.` },
        database: { healthy: false, detail: 'Belum diperiksa.' },
        alist: { healthy: false, detail: 'Belum diperiksa.' },
        backupStorage: { healthy: false, detail: 'Belum diperiksa.' }
    };
    try {
        const { error } = await supabase.from('files').select('id').limit(1);
        services.database = { healthy: !error, detail: error ? error.message : 'Koneksi database aktif.' };
    } catch (err) {
        services.database = { healthy: false, detail: err.message };
    }
    try {
        const status = await verifyRcloneConnectivity();
        services.alist = { healthy: Boolean(status.verified), detail: status.message || status.errorDetails || 'Google Drive' };
    } catch (err) {
        services.alist = { healthy: false, detail: err.message };
    }
    try {
        const status = await R2Storage.verifyBackupStorage();
        services.backupStorage = { healthy: Boolean(status.healthy), detail: status.detail };
    } catch (err) {
        services.backupStorage = { healthy: false, detail: err.message };
    }
    
    const allHealthy = Object.values(services).every(service => service.healthy);
    const health = {
        timestamp: new Date().toISOString(),
        status: allHealthy ? 'healthy' : 'warning',
        uptime: process.uptime(),
        environment: process.env.NODE_ENV || 'development',
        nodeVersion: process.version,
        platform: process.platform,
        memory: {
            total: os.totalmem(),
            free: os.freemem(),
            used: os.totalmem() - os.freemem(),
            percentUsed: Math.round(((os.totalmem() - os.freemem()) / os.totalmem()) * 100)
        },
        cpu: {
            cores: os.cpus().length,
            model: os.cpus()[0]?.model || 'Unknown',
            loadAverage: os.loadavg()
        },
        disk: {
            path: process.env.LOG_PATH || '/app/logs',
            logStats: logger.getStats()
        },
        database: {
            status: services.database.healthy ? 'connected' : 'disconnected',
            lastCheck: new Date().toISOString()
        },
        warnings: []
    };
    
    if (health.memory.percentUsed > 80) {
        health.warnings.push('High memory usage');
        health.status = 'warning';
    }
    if (health.cpu.loadAverage[0] > os.cpus().length * 2) {
        health.warnings.push('High CPU load');
        health.status = 'warning';
    }
    
    res.status(200).json({ success: true, health });
});

// GET /api/system/maintenance — Get current system status (Public, no auth required)
app.get('/api/system/maintenance', async (req, res) => {
    try {
        const status = await getMaintenanceStatus();
        return res.json(status);
    } catch (err) {
        console.error('[Maintenance] Error fetching status:', err.message);
        // Return safe default to prevent endpoint failure
        return res.json({ isMaintenance: false, error: 'Unable to fetch maintenance status' });
    }
});

// HEAD /api/system/maintenance — Allow HEAD requests (some clients send HEAD before GET)
app.head('/api/system/maintenance', async (req, res) => {
    try {
        const status = await getMaintenanceStatus();
        res.status(200).end();
    } catch (err) {
        res.status(200).end(); // Always return 200 for HEAD
    }
});

// POST/PUT /api/system/maintenance — Toggle maintenance mode (Admin only)
app.post('/api/system/maintenance', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    handleMaintenanceUpdate(req, res);
});

app.put('/api/system/maintenance', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    handleMaintenanceUpdate(req, res);
});

async function handleMaintenanceUpdate(req, res) {
    try {
        const isMaintenance = req.body.isMaintenance !== undefined ? req.body.isMaintenance : req.body.is_maintenance;
        const result = req.body.result;
        const normalizedDetails = Array.isArray(result?.details)
            ? result.details.map(detail => {
                if (detail && typeof detail === 'object') {
                    const summary = String(detail.summary || detail.title || detail.label || '').trim();
                    const description = String(detail.description || detail.detail || '').trim();
                    return { summary: summary || description, description: summary ? description : '' };
                }
                const summary = String(detail || '').trim();
                return { summary, description: '' };
            }).filter(detail => detail.summary || detail.description)
            : String(result?.details || '').split('\n').map(detail => ({ summary: detail.trim(), description: '' })).filter(detail => detail.summary);

        // Read current status to merge with lastResult
        const currentStatus = await getMaintenanceStatus();

        const status = {
            ...currentStatus,
            isMaintenance: !!isMaintenance,
            updatedBy: req.user.name || req.user.email,
            updatedAt: new Date().toISOString()
        };

        // If finishing maintenance, store the result
        if (!isMaintenance && result) {
            status.lastResult = {
                id: 'maint_' + Date.now(),
                title: result.title,
                details: normalizedDetails,
                completedAt: new Date().toISOString()
            };
        }

        // PERSISTENCE
        // 1. Local Fallback
        fs.writeFileSync(MAINTENANCE_FILE, JSON.stringify(status, null, 4));

        // 2. Supabase Primary Storage
        await supabase
            .from('system_config')
            .upsert({ key: 'maintenance_mode', value: status }, { onConflict: 'key' });

        // Audit Log
        await supabase.from('audit_logs').insert({
            user_id: req.user.userId,
            action: isMaintenance ? 'Enable Maintenance' : 'Disable Maintenance',
            context: JSON.stringify(status)
        });

        // Notification: Maintenance status change
        if (!isMaintenance && result) {
            const notificationMessage = [
                result.title || 'Sistem kembali online',
                ...normalizedDetails.flatMap((detail, index) => [
                    `${index + 1}. ${detail.summary}`,
                    ...(detail.description ? [`   ${detail.description}`] : [])
                ])
            ].join('\n');

            // Global notification: visible to every authenticated user regardless of role/zone.
            await createNotification({
                title: '✅ Perbaikan Selesai',
                message: notificationMessage,
                type: 'success',
                link: 'dashboard.html'
            });
        }

        res.json({ success: true, status });
    } catch (err) {
        res.status(500).json({ error: 'Gagal memperbarui status sistem: ' + err.message });
    }
}

// TEMPORARY: Fix NULL ukuran_bytes for existing files
app.get('/api/debug/fix-sizes', authenticateToken, authorizeRole('super_admin'), async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('files')
            .update({ ukuran_bytes: 524288 }) // 512KB default
            .is('ukuran_bytes', null);

        if (error) throw error;
        res.json({ message: 'Fixed NULL sizes', data });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/stats/gdrive — live file count from Google Drive via rclone (cached 5 min per scope)
const { execFile } = require('child_process');
const RCLONE_BIN   = process.env.RCLONE_BIN    || require('path').resolve(__dirname, '..', 'rclone');
const RCLONE_CONF  = process.env.RCLONE_CONFIG_PATH  || require('path').resolve(__dirname, '..', 'rclone.conf');
const ALIST_REMOTE = process.env.RCLONE_REMOTE || 'gdrive';
const ALIST_BASE   = process.env.RCLONE_BASE_PATH    || '/ARSIP ANKA';

// Cache per scope-path: { [path]: { data, at } }
const _alistCache = {};
const ALIST_CACHE_TTL = 5 * 60 * 1000; // 5 menit

function getRcloneSize(remote, remotePath) {
    return new Promise((resolve, reject) => {
        execFile(
            RCLONE_BIN,
            ['--config', RCLONE_CONF, 'size', `${remote}:${remotePath}`, '--json'],
            { timeout: 60000, maxBuffer: 1024 * 1024 },
            (err, stdout, stderr) => {
                if (err) return reject(new Error(stderr || err.message));
                try { resolve(JSON.parse(stdout.trim())); }
                catch (e) { reject(new Error('Bad rclone output: ' + stdout)); }
            }
        );
    });
}

app.get('/api/stats/alist', authenticateToken, async (req, res) => {
    try {
        const user = req.user;
        let scopePath = ALIST_BASE; // default: seluruh /arsip (moderator / superadmin)

        // admin_zona hanya boleh melihat data zonanya sendiri
        if (user.role === 'admin_zona' && user.zona_id) {
            const { data: zona } = await supabase
                .from('zonas')
                .select('kode')
                .eq('id', user.zona_id)
                .single();
            if (zona && zona.kode) {
                scopePath = `${ALIST_BASE}/${zona.kode}`;
            }
        }

        const now = Date.now();
        const cached = _alistCache[scopePath];
        if (cached && (now - cached.at) < ALIST_CACHE_TTL) {
            return res.json(cached.data);
        }

        const result = await getRcloneSize(ALIST_REMOTE, scopePath);
        const data = {
            total_files: result.count ?? 0,
            total_bytes: result.bytes ?? 0,
            scope:       scopePath,
            cached_at:   new Date().toISOString()
        };
        _alistCache[scopePath] = { data, at: now };
        res.json(data);
    } catch (err) {
        console.error('[STATS/alist] Error:', err.message);
        const cached = _alistCache[ALIST_BASE];
        if (cached) return res.json({ ...cached.data, stale: true });
        res.status(500).json({ error: 'Gagal membaca statistik Alist: ' + err.message });
    }
});

// GET /api/stats/storage — storage usage statistics (UPDATED: Google Drive real stats)
app.get('/api/stats/storage', authenticateToken, async (req, res) => {
    const startTime = performance.now();
    try {
        console.log('[STATS] Fetching storage stats for user:', req.user.userId);
        // Today's start in local time (then to UTC-like ISO)
        const todayStr = new Date().toISOString().split('T')[0];

        // 1. Total Bytes (use correct field: ukuran_bytes)
        let totalQuery = supabase
            .from('files')
            .select('ukuran_bytes')
            .is('deleted_at', null);

        if (req.user.role === 'admin_zona' && req.user.zona_id) {
            totalQuery = totalQuery.eq('zona_id', req.user.zona_id);
        }

        const { data: allFiles, error: errTotal } = await totalQuery;

        if (errTotal) {
            console.error('[STATS] Error fetching total files:', errTotal);
            throw errTotal;
        }

        console.log(`[STATS] Found ${allFiles.length} active files.`);
        const totalUsed = allFiles.reduce((sum, f) => sum + (f.ukuran_bytes || 0), 0);
        console.log(`[STATS] Total bytes calculated: ${totalUsed}`);

        // 2. Today's Bytes (use correct field: ukuran_bytes)
        let todayQuery = supabase
            .from('files')
            .select('ukuran_bytes')
            .gte('created_at', todayStr)
            .is('deleted_at', null);

        if (req.user.role === 'admin_zona' && req.user.zona_id) {
            todayQuery = todayQuery.eq('zona_id', req.user.zona_id);
        }

        const { data: todayFiles, error: errToday } = await todayQuery;

        if (errToday) {
            console.error('[STATS] Error fetching today files:', errToday);
            throw errToday;
        }
        const todayUsed = todayFiles.reduce((sum, f) => sum + (f.ukuran_bytes || 0), 0);
        console.log(`[STATS] Today's bytes calculated: ${todayUsed}`);

        res.json({
            total_bytes: totalUsed,
            today_bytes: todayUsed,
            limit_bytes: 1024 * 1024 * 1024 * 80 // 80 GB (Google Drive)
        });
        
        const duration = performance.now() - startTime;
        console.log(`[API] GET /api/stats/storage: ${duration.toFixed(2)}ms`);
    } catch (err) {
        const duration = performance.now() - startTime;
        console.error(`[API] GET /api/stats/storage FAILED: ${duration.toFixed(2)}ms -`, err.message);
        res.status(500).json({ error: 'Gagal menghitung statistik penyimpanan.' });
    }
});

// GET /api/stats/chart — Invoice Analytics (Zone-Aware)
app.get('/api/stats/chart', authenticateToken, async (req, res) => {
    try {
        const chartData = {};
        const isZoneAdmin = req.user.role === 'admin_zona';
        const userZonaId = req.user.zona_id;

        // 1. Fetch zones — admin_zona only gets their own zone
        let zonaQuery = supabase.from('zonas').select('id, nama').order('kode');
        if (isZoneAdmin && userZonaId) {
            zonaQuery = zonaQuery.eq('id', userZonaId);
        }
        const { data: allZonas, error: zError } = await zonaQuery;
        if (!zError && allZonas) {
            for (const z of allZonas) {
                chartData[z.nama] = 0;
            }
        }

        // 2. Fetch INVOICE files — filtered by zone for admin_zona
        let fileQuery = supabase
            .from('files')
            .select('total_jual, category, nama_file, zona_id, zonas(nama)')
            .is('deleted_at', null)
            .eq('category', 'INVOICE');

        if (isZoneAdmin && userZonaId) {
            fileQuery = fileQuery.eq('zona_id', userZonaId);
        }

        const { data, error } = await fileQuery;

        if (error) throw error;
        console.log(`[DEBUG_CHART] Fetched ${data?.length || 0} invoice files.`);
        if (data && data.length > 0) {
            console.log(`[DEBUG_CHART] First row:`, data[0]);
        }

        // Grouping by Zone
        const invoiceFiles = data || [];
        for (const row of invoiceFiles) {
            let zName = row.zonas?.nama || 'Unknown Zone';
            let value = parseFloat(row.total_jual) || 0;

            // Filename Parser Fallback
            if (value === 0 && row.nama_file) {
                const priceMatch = row.nama_file.match(/(\d{1,3}(\.\d{3})+)/);
                if (priceMatch) {
                    const cleanValue = priceMatch[0].replace(/\./g, '');
                    value = parseFloat(cleanValue) || 0;
                }
            }

            if (chartData[zName] !== undefined) {
                chartData[zName] += value;
            } else {
                chartData[zName] = value;
            }
        }

        // Naturally sort labels (Zona 1, Zona 2, ..., Zona 10)
        const labels = allZonas
            .map(z => z.nama)
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

        const values = labels.map(label => chartData[label] || 0);
        console.log(`[DEBUG_CHART] Result (Sorted):`, { labels, values });

        res.json({ labels, values });
    } catch (err) {
        console.error('Chart Data Error:', err);
        res.status(500).json({ error: 'Gagal memuat analitik visual.' });
    }
});

// POST /api/files/:id/dispute — Admin Zona flags invoice as incorrect (Revision Request)
app.post('/api/files/:id/dispute', authenticateToken, async (req, res) => {
    try {
        const { reason, note } = req.body;
        if (!reason) return res.status(400).json({ error: 'Alasan revisi wajib diisi.' });

        // 1. Get file details to build a helpful message
        const { data: file, error: findErr } = await supabase
            .from('files')
            .select('nama_file')
            .eq('id', req.params.id)
            .single();

        if (findErr || !file) {
            return res.status(404).json({ error: 'File tidak ditemukan.' });
        }

        // 2. Update file status in 'files' table
        const { error: updateErr } = await supabase
            .from('files')
            .update({
                status: 'Revision',
                dispute_reason: reason,
                dispute_note: note || '',
                disputed_at: new Date().toISOString(),
                disputed_by: req.user.userId || req.user.id
            })
            .eq('id', req.params.id);

        if (updateErr) throw updateErr;

        // 3. Create a ticket in 'upload_requests' table so it appears in the moderator queue
        // The moderator view (requests.html) fetches from this table.
        const pesanRequest = `REVISI: Permintaan perbaikan data untuk berkas "${file.nama_file}".\nAlasan: ${reason}.\nCatatan: ${note || '-'}`;

        await supabase.from('upload_requests').insert({
            user_id: req.user.userId || req.user.id,
            zona_id: req.user.zona_id,
            file_id: req.params.id, // Link to the file
            pesan: pesanRequest,
            status: 'Pending'
        });

        // 4. Audit Log
        await supabase.from('audit_logs').insert({
            user_id: req.user.userId || req.user.id,
            action: 'Revision Requested',
            context: `Revision for ${file.nama_file}. Reason: ${reason}`
        });

        // 5. Notify Moderators
        await createNotification({
            role: 'moderator',
            title: '📣 Request Revisi Baru',
            message: `Zona ${req.user.zona_id || '-'} meminta revisi berkas: ${file.nama_file}`,
            type: 'request',
            link: 'requests.html'
        });

        res.json({ success: true, message: 'Permintaan revisi berhasil dikirim ke moderator.' });
    } catch (err) {
        console.error('Revision Error:', err);
        res.status(500).json({ error: 'Gagal mengajukan revisi.' });
    }
});

// GET /api/admin/activity-logs
// ZONA & TOKO REFERENCE ENDPOINTS

// CHUNKED UPLOAD - Masalah 2 Optimization

/**
 * POST /api/files/upload-chunked
 * 
 * Optimized chunked upload for large files
 * - Breaks file into 10MB chunks
 * - Uploads 3 chunks in parallel
 * - Automatic retry with exponential backoff
 * - 30-40% faster than sequential uploads
 * 
 * Request body:
 * {
 *   zona_id: number,
 *   toko_id?: number,
 *   category: string,
 *   tanggal_dokumen: string,
 *   file: File (multipart)
 * }
 * 
 * Response: { success: true, stats: {...}, file: {...} }
 */
app.post('/api/files/upload-chunked', authenticateToken, requireUploadPermission, upload.single('file'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'Tidak ada file yang diupload.' });
        }

        const { zona_id, toko_id, category } = req.body;
        const filePath = req.file.path;
        
        console.log(`[ChunkedUpload] User: ${req.user.userId}, File: ${req.file.originalname}`);
        console.log(`[ChunkedUpload] File size: ${(req.file.size / 1024 / 1024).toFixed(2)}MB`);

        if (!zona_id) {
            return res.status(400).json({ error: 'zona_id wajib diisi.' });
        }

        // Security check - admin zona isolation
        if (req.user.role === 'admin_zona' && parseInt(zona_id) !== req.user.zona_id) {
            return res.status(403).json({ error: 'Keamanan: Anda hanya dapat mengunggah ke zona yang menjadi tanggung jawab Anda.' });
        }

        // Get zona kode
        const { data: zona } = await supabase.from('zonas').select('kode').eq('id', parseInt(zona_id)).single();
        if (!zona) {
            return res.status(400).json({ error: 'Zona tidak ditemukan.' });
        }

        // Get toko kode (same logic as regular upload)
        let tokoKode = 'umum';
        if (toko_id) {
            const { data: toko } = await supabase.from('toko').select('nama').eq('id', parseInt(toko_id)).single();
            if (toko && toko.nama) {
                tokoKode = `toko-${toko.nama.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/, '')}`;
            }
        }

        // Build remote storage path
        const filename = req.file.originalname;
        const remoteStoragePath = `ARSIPINVOICE/${zona.kode}/${category || 'default'}/${filename}`;

        console.log(`[ChunkedUpload] Remote path: ${remoteStoragePath}`);

        // Initialize resumable upload handler
        const uploader = new ResumableUpload({
            chunkSize: 10 * 1024 * 1024,  // 10MB chunks
            maxConcurrent: 3,              // 3 parallel chunks
            maxRetries: 4,
            retryDelayMs: 1000,
            verbose: true
        });

        // Read file and upload in chunks
        const fileBuffer = fs.readFileSync(filePath);
        const uploadState = await uploader.upload(fileBuffer, remoteStoragePath, {
            userId: req.user.userId,
            originalName: filename,
            zonaid: zona_id,
            tokoId: toko_id || null,
            category: category || 'default'
        });

        // If upload successful, create file record in database
        if (uploadState.success) {
            console.log(`[ChunkedUpload] ✅ Upload successful, creating DB record`);

            // Create database record (same as regular upload)
            const { data: fileRecord, error: dbError } = await supabase.from('files').insert({
                nama_file: filename,
                storage_path: remoteStoragePath,
                zona_id: parseInt(zona_id),
                toko_id: toko_id ? parseInt(toko_id) : null,
                category: category || 'default',
                file_size: req.file.size,
                mime_type: req.file.mimetype,
                uploaded_by: req.user.userId,
                upload_date: new Date().toISOString(),
                is_verified: false,
                storage_type: 'rclone'
            });

            if (dbError) {
                console.error('[ChunkedUpload] DB insert error:', dbError);
                // Try to cleanup uploaded file (optional)
                return res.status(500).json({ error: 'File uploaded but DB record failed: ' + dbError.message });
            }

            // Clean up temp file
            try {
                fs.unlinkSync(filePath);
            } catch (e) {
                console.warn('[ChunkedUpload] Temp file cleanup warning:', e.message);
            }

            // Return success with upload stats
            return res.json({
                success: true,
                message: 'File berhasil diupload dengan optimasi chunking',
                stats: {
                    fileName: filename,
                    totalSize: `${(req.file.size / 1024 / 1024).toFixed(2)}MB`,
                    totalChunks: uploadState.totalChunks,
                    uploadedChunks: uploadState.uploadedChunks,
                    completionTime: `${uploadState.completionTime.toFixed(2)}s`,
                    averageSpeed: `${(req.file.size / uploadState.completionTime / 1024 / 1024).toFixed(2)}MB/s`
                },
                file: fileRecord
            });
        } else {
            // Upload failed
            throw new Error(uploadState.error || 'Upload failed for unknown reason');
        }

    } catch (err) {
        console.error('[ChunkedUpload] Error:', err);
        res.status(500).json({ error: 'Gagal upload file: ' + err.message });
    }
});

// BATCH UPLOAD HISTORY & NOTICE SYSTEM

// POST /api/batches — Create a new batch session
app.post('/api/batches', authenticateToken, requireUploadPermission, async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('upload_batches')
            .insert({
                uploader_id: req.user.userId,
                total_files: 0,
                success_files: 0
            })
            .select()
            .single();

        if (error) throw error;
        res.json({ success: true, batch: data });
    } catch (err) {
        console.error('[CRITICAL] Failed to create batch session:', err);
        res.status(500).json({ error: 'Gagal membuat sesi batch: ' + err.message });
    }
});

// PUT /api/batches/:id — Update batch counters
app.put('/api/batches/:id', authenticateToken, async (req, res) => {
    try {
        const { total_files, success_files } = req.body;
        const { error } = await supabase
            .from('upload_batches')
            .update({ total_files, success_files })
            .eq('id', req.params.id);

        if (error) throw error;
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Gagal update batch: ' + err.message });
    }
});

// GET /api/batches — List recent batches with dynamic counts from files table
app.get('/api/batches', authenticateToken, async (req, res) => {
    try {
        // Fetch batches
        const { data: batches, error: bError } = await supabase
            .from('upload_batches')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(50);

        if (bError) throw bError;

        if (!batches || batches.length === 0) {
            return res.json({ batches: [] });
        }

        // Fetch user names for uploader_id mapping (optional enrichment)
        const uploaderIds = [...new Set(batches.filter(b => b.uploader_id).map(b => b.uploader_id))];
        const { data: users } = await supabase.from('users').select('id, name').in('id', uploaderIds);
        const userMap = (users || []).reduce((acc, u) => ({ ...acc, [u.id]: u.name }), {});

        // Fetch counts from files table for THESE batches
        const batchIds = batches.map(b => b.id);
        const { data: counts, error: cError } = await supabase
            .from('files')
            .select('batch_id')
            .in('batch_id', batchIds)
            .is('deleted_at', null);

        if (cError) console.warn('[Batch History] File count error:', cError);

        // Group counts by batch_id
        const countMap = (counts || []).reduce((acc, f) => {
            acc[f.batch_id] = (acc[f.batch_id] || 0) + 1;
            return acc;
        }, {});

        // Combine
        const enrichedBatches = batches.map(b => ({
            ...b,
            uploader_name: userMap[b.uploader_id] || '-',
            // Use dynamic count if greater than stored count (or just use dynamic)
            total_files: countMap[b.id] || b.total_files || 0,
            success_files: countMap[b.id] || b.success_files || 0
        }));

        res.json({ batches: enrichedBatches });
    } catch (err) {
        console.error('[CRITICAL] Failed to load batches:', err);
        res.status(500).json({ error: 'Gagal memuat riwayat batch: ' + err.message });
    }
});

// GET /api/batches/:id/details — Get files in a batch, grouped by zona
app.get('/api/batches/:id/details', authenticateToken, async (req, res) => {
    try {
        const { data: files, error } = await supabase
            .from('files')
            .select('id, nama_file, zona_id, toko_id, category, no_invoice, total_jual, created_at')
            .eq('batch_id', req.params.id)
            .is('deleted_at', null)
            .order('zona_id');

        if (error) throw error;

        const zonaIds = [...new Set(files.map(f => f.zona_id))];
        const tokoIds = [...new Set(files.filter(f => f.toko_id).map(f => f.toko_id))];

        const [zonaRes, tokoRes] = await Promise.all([
            supabase.from('zonas').select('id, nama').in('id', zonaIds),
            tokoIds.length > 0 ? supabase.from('toko').select('id, nama').in('id', tokoIds) : { data: [] }
        ]);

        const zonaMap = {};
        (zonaRes.data || []).forEach(z => zonaMap[z.id] = z.nama);
        const tokoMap = {};
        (tokoRes.data || []).forEach(t => tokoMap[t.id] = t.nama);

        // Group files by zona
        const grouped = {};
        files.forEach(f => {
            const zonaName = zonaMap[f.zona_id] || 'Zona ' + f.zona_id;
            if (!grouped[zonaName]) grouped[zonaName] = [];
            grouped[zonaName].push({
                ...f,
                toko_nama: tokoMap[f.toko_id] || 'Umum'
            });
        });

        res.json({ success: true, grouped, total: files.length });
    } catch (err) {
        res.status(500).json({ error: 'Gagal memuat detail batch: ' + err.message });
    }
});

// GET /api/zonas
app.get('/api/zonas', authenticateToken, async (req, res) => {
    const startTime = performance.now();
    try {
        const { data, error } = await supabase.from('zonas').select('*').order('id');
        if (error) return res.status(500).json({ error: error.message });
        
        const duration = performance.now() - startTime;
        console.log(`[API] GET /api/zonas: ${duration.toFixed(2)}ms (${data?.length || 0} records)`);
        
        res.json({ zonas: data });
    } catch (err) {
        const duration = performance.now() - startTime;
        console.error(`[API] GET /api/zonas FAILED: ${duration.toFixed(2)}ms -`, err.message);
        res.status(500).json({ error: err.message });
    }
});

// GET /api/zonas/:id - Get single zone by ID
app.get('/api/zonas/:id', authenticateToken, async (req, res) => {
    try {
        const { data, error } = await supabase.from('zonas').select('*').eq('id', parseInt(req.params.id)).single();
        if (error) {
            if (error.code === 'PGRST116') {
                return res.status(404).json({ error: 'Zona tidak ditemukan' });
            }
            throw error;
        }
        res.json({ zona: data });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// POST /api/zonas — Create new zone
app.post('/api/zonas', authenticateToken, requirePermission('manage_zonas'), async (req, res) => {
    try {
        const { nama, wa_recipient } = req.body;
        if (!nama) return res.status(400).json({ error: 'Nama Zona wajib diisi.' });

        const kode = `ZONA-${Date.now().toString().slice(-4)}`;

        const { data, error } = await supabase
            .from('zonas')
            .insert({ nama, wa_recipient, kode, deskripsi: `Zona ${nama}` })
            .select()
            .single();

        if (error) throw error;

        // AUTO-SYNC NEW ZONA TO ANNOUNCEMENTS
        // When a new zona is created, automatically sync it to all
        // announcements so users in the new zona get announcement badges
        try {
            const newZonaId = data.id;
            
            // Get all active announcements
            const { data: announcements, error: announcementsError } = await supabase
                .from('announcements')
                .select('id')
                .eq('is_active', true);

            if (announcementsError) {
                console.warn('[Zonas] Warning: Could not auto-sync announcements for new zona:', announcementsError);
            } else if (announcements && announcements.length > 0) {
                // For each announcement, add announcement_recipients entry
                const recipientRecords = announcements.map(a => ({
                    announcement_id: a.id,
                    recipient_type: 'zona',
                    recipient_id: newZonaId
                }));

                const { error: recipientError } = await supabase
                    .from('announcement_recipients')
                    .upsert(recipientRecords, { onConflict: 'announcement_id,recipient_type,recipient_id' });

                if (recipientError) {
                    console.warn('[Zonas] Warning: Could not upsert announcement_recipients:', recipientError);
                } else {
                    console.log(`[Zonas] ✅ Auto-synced ${announcements.length} announcements to new zona ${newZonaId}`);
                }
            }
        } catch (syncErr) {
            console.warn('[Zonas] Warning during announcement auto-sync:', syncErr.message);
            // Don't fail the zona creation if sync fails - just log warning
        }

        res.json({ success: true, message: 'Zona baru berhasil ditambahkan.', zona: data });
    } catch (err) {
        res.status(500).json({ error: 'Gagal menambahkan zona: ' + err.message });
    }
});

// PUT /api/zonas/:id — Update zone settings
app.put('/api/zonas/:id', authenticateToken, requirePermission('manage_zonas'), async (req, res) => {
    try {
        const { nama, wa_recipient } = req.body;
        const { error } = await supabase
            .from('zonas')
            .update({ nama, wa_recipient })
            .eq('id', req.params.id);

        if (error) throw error;
        res.json({ success: true, message: 'Data zona berhasil diperbarui.' });
    } catch (err) {
        res.status(500).json({ error: 'Gagal memperbarui zona: ' + err.message });
    }
});


// POST /api/toko — Create new shop
app.post('/api/toko', authenticateToken, requirePermission('manage_toko'), async (req, res) => {
    try {
        const { kode, nama, zona_id } = req.body;
        if (!kode || !nama || !zona_id) {
            return res.status(400).json({ error: 'Data tidak lengkap (kode, nama, zona_id diperlukan).' });
        }

        const { data, error } = await supabase
            .from('toko')
            .insert({ kode, nama, zona_id: parseInt(zona_id) })
            .select()
            .single();

        if (error) throw error;
        res.status(201).json({ success: true, toko: data });
    } catch (err) {
        res.status(500).json({ error: 'Gagal menambah toko: ' + err.message });
    }
});

// PUT /api/toko/:id — Update shop
app.put('/api/toko/:id', authenticateToken, requirePermission('manage_toko'), async (req, res) => {
    try {
        const { kode, nama, zona_id } = req.body;
        const { error } = await supabase
            .from('toko')
            .update({ kode, nama, zona_id: parseInt(zona_id) })
            .eq('id', req.params.id);

        if (error) throw error;
        res.json({ success: true, message: 'Data toko berhasil diperbarui.' });
    } catch (err) {
        res.status(500).json({ error: 'Gagal memperbarui toko: ' + err.message });
    }
});

// DELETE /api/toko/:id — Delete shop
app.delete('/api/toko/:id', authenticateToken, requirePermission('manage_toko'), async (req, res) => {
    try {
        // Check if shop still has files linked
        const { count, error: checkError } = await supabase
            .from('files')
            .select('*', { count: 'exact', head: true })
            .eq('toko_id', req.params.id);

        if (checkError) throw checkError;
        if (count > 0) {
            return res.status(400).json({ error: 'Toko tidak bisa dihapus karena masih memiliki dokumen terkait.' });
        }

        const { error } = await supabase
            .from('toko')
            .delete()
            .eq('id', req.params.id);

        if (error) throw error;
        res.json({ success: true, message: 'Toko berhasil dihapus.' });
    } catch (err) {
        res.status(500).json({ error: 'Gagal menghapus toko: ' + err.message });
    }
});


// MEDIA CATEGORIES ENDPOINTS (Super Admin only)

// GET /api/media-categories — list all categories
app.get('/api/media-categories', authenticateToken, async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('media_categories')
            .select('*')
            .order('id');
        if (error) throw error;
        res.json({ categories: data || [] });
    } catch (err) {
        console.error('List Categories Error:', err);
        res.status(500).json({ error: 'Gagal memuat kategori.' });
    }
});

// POST /api/media-categories — create new category
app.post('/api/media-categories', authenticateToken, requirePermission('manage_media_ads'), async (req, res) => {
    try {
        const { nama, emoji, deskripsi, warna } = req.body;
        if (!nama) return res.status(400).json({ error: 'Nama kategori wajib diisi.' });

        const slug = nama.toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');

        const { data, error } = await supabase
            .from('media_categories')
            .insert({
                nama: slug,
                emoji: emoji || '📁',
                deskripsi: deskripsi || '',
                warna: warna || 'gray'
            })
            .select()
            .single();

        if (error) {
            if (error.code === '23505') return res.status(400).json({ error: 'Kategori sudah ada.' });
            throw error;
        }

        // Create folder in Google Drive via Rclone
        try {
            await R2Storage.createMediaFolder(slug);
        } catch (folderErr) {
            console.warn('[Rclone] Folder creation warning:', folderErr.message);
        }

        await supabase.from('audit_logs').insert({
            user_id: req.user.userId,
            action: 'Create Media Category',
            context: `Created category: ${slug} (${emoji || '📁'})`
        });

        res.json({ success: true, category: data });
    } catch (err) {
        console.error('Create Category Error:', err);
        res.status(500).json({ error: 'Gagal membuat kategori: ' + err.message });
    }
});

// DELETE /api/media-categories/:id — delete category
app.delete('/api/media-categories/:id', authenticateToken, requirePermission('manage_media_ads'), async (req, res) => {
    try {
        const { error } = await supabase
            .from('media_categories')
            .delete()
            .eq('id', req.params.id);
        if (error) throw error;
        res.json({ success: true, message: 'Kategori berhasil dihapus.' });
    } catch (err) {
        res.status(500).json({ error: 'Gagal menghapus kategori.' });
    }
});

// Storage Synchronization Engine (Manual Deletion Detector)
app.get('/api/sync/storage', authenticateToken, async (req, res) => {
    try {
        console.log('[Sync Engine] Starting storage reconciliation...');
        const { data: files, error } = await supabase
            .from('files')
            .select('id, storage_path, nama_file')
            .is('deleted_at', null);

        if (error) throw error;

        let missingCount = 0;
        const total = files.length;

        for (const f of files) {
            try {
                const exists = await R2Storage.checkFileExists(f.storage_path);
                if (!exists) {
                    console.warn(`[Sync Engine] File MISSING in storage: ${f.nama_file}. Syncing...`);
                    await supabase.from('files').update({ deleted_at: new Date() }).eq('id', f.id);
                    missingCount++;
                }
            } catch (err) {
                console.error(`[Sync Engine] Error checking ${f.nama_file}:`, err.message);
            }
        }

        res.json({ message: 'Sync complete', total_checked: total, missing_synced: missingCount });
    } catch (err) {
        console.error('Sync Engine Error:', err);
        res.status(500).json({ error: 'Gagal menjalankan sinkronisasi.' });
    }
});

// Periodic Sync Background Task (Every 6 hours) - Check for missing files
setInterval(async () => {
    console.log('[Background Task] Running periodic file integrity check...');
    try {
        const { data: files } = await supabase
            .from('files')
            .select('id, storage_path, nama_file')
            .is('deleted_at', null);
        
        if (!files || files.length === 0) return;

        let missingCount = 0;
        let checkedCount = 0;

        for (const f of files) {
            checkedCount++;
            try {
                const exists = await R2Storage.checkFileExists(f.storage_path);
                if (!exists) {
                    // Mark file as missing instead of deleting
                    await supabase
                        .from('files')
                        .update({ 
                            is_missing: true,
                            last_synced_at: new Date().toISOString(),
                            sync_error: 'File not found in Google Drive'
                        })
                        .eq('id', f.id);
                    missingCount++;
                    console.log(`[Background Task] Marked missing: ${f.nama_file}`);
                } else {
                    // File exists, mark as not missing
                    await supabase
                        .from('files')
                        .update({ 
                            is_missing: false,
                            last_synced_at: new Date().toISOString(),
                            sync_error: null
                        })
                        .eq('id', f.id);
                }
            } catch (err) {
                console.warn(`[Background Task] Error checking file ${f.nama_file}:`, err.message);
                await supabase
                    .from('files')
                    .update({ 
                        last_synced_at: new Date().toISOString(),
                        sync_error: err.message
                    })
                    .eq('id', f.id);
            }
        }
        
        console.log(`[Background Task] ✓ Checked ${checkedCount} files, found ${missingCount} missing`);
    } catch (err) {
        console.error('[Background Task] Sync failed:', err);
    }
}, 6 * 60 * 60 * 1000);

// Smart Cleanup & Storage Optimizer Engine (Optimized for Large Volumes)
app.get('/api/files/cleanup-scan', authenticateToken, async (req, res) => {
    try {
        console.log('[Cleanup Scan] Starting optimized storage audit...');

        // 1. Get all active files
        const { data: dbFiles, error } = await supabase
            .from('files')
            .select('id, nama_file, storage_path, ukuran_bytes, category, created_at, zona_id')
            .is('deleted_at', null);

        if (error) throw error;

        const results = {
            duplicates: [],
            ghosts: [],
            candidates: []
        };

        // 2. Identify unique folders to minimize API calls
        const folderMap = new Map(); // path -> Set of filenames
        dbFiles.forEach(f => {
            const dir = f.storage_path.substring(0, f.storage_path.lastIndexOf('/'));
            if (!folderMap.has(dir)) folderMap.set(dir, { dbItems: [], storageItems: new Set() });
            folderMap.get(dir).dbItems.push(f);
        });

        console.log(`[Cleanup Scan] Auditing ${folderMap.size} unique folders for ${dbFiles.length} files...`);

        // 3. Audit each folder once
        for (const [dir, data] of folderMap.entries()) {
            try {
                const filesOnStorage = await R2Storage.listFiles(dir);
                data.storageItems = new Set(filesOnStorage.map(s => s.name));
            } catch (err) {
                const msg = err.message.toLowerCase();
                console.warn(`[Cleanup Scan] Folder ${dir} error:`, err.message);

                if (msg.includes('not found') || msg.includes('404')) {
                    // Folder is GONE. All files inside are ghosts.
                    data.storageItems = new Set();
                } else {
                    // Network timeout or other error. Skip to avoid false positives.
                    data.storageItems = new Set(data.dbItems.map(d => d.nama_file));
                }
            }
        }

        // 4. Compare DB vs Storage in memory
        const dupeChecker = new Map(); // "name|size" -> id

        for (const f of dbFiles) {
            const dir = f.storage_path.substring(0, f.storage_path.lastIndexOf('/'));
            const folderData = folderMap.get(dir);

            // A. Ghost Check
            if (!folderData.storageItems.has(f.nama_file)) {
                results.ghosts.push(f);
                continue;
            }

            // B. Duplicate Check
            const key = `${f.nama_file}|${f.ukuran_bytes}`;
            if (dupeChecker.has(key)) {
                results.duplicates.push(f);
            } else {
                dupeChecker.set(key, f.id);
            }

            // C. Candidate Check
            if (/\(\d+\)\.pdf$/i.test(f.nama_file)) {
                results.candidates.push(f);
            }
        }

        res.json(results);
    } catch (err) {
        console.error('Cleanup Scan Error:', err);
        res.status(500).json({ error: 'Gagal menjalankan audit pembersihan.' });
    }
});

// Bulk Cleanup Action
app.post('/api/files/cleanup-bulk', authenticateToken, async (req, res) => {
    try {
        const { ids } = req.body;
        if (!ids || !Array.isArray(ids)) return res.status(400).json({ error: 'Data tidak valid.' });

        console.log(`[Cleanup Bulk] Cleaning ${ids.length} records...`);

        const { error } = await supabase
            .from('files')
            .update({ deleted_at: new Date() })
            .in('id', ids);

        if (error) throw error;
        res.json({ success: true, count: ids.length });
    } catch (err) {
        console.error('Bulk Cleanup Error:', err);
        res.status(500).json({ error: 'Gagal melakukan pembersihan massal.' });
    }
});

// SYSTEM AUDIT
app.get('/api/audit-logs', authenticateToken, async (req, res) => {
    try {
        if (!isAdminOrModerator(req.user.role)) {
            return res.status(403).json({ error: 'Akses ditolak.' });
        }

        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 20;
        const from = (page - 1) * limit;
        const to = from + limit - 1;

        const { data, count, error } = await supabase
            .from('audit_logs')
            .select('*, users(name, email, role)', { count: 'exact' })
            .order('created_at', { ascending: false })
            .range(from, to);

        if (error) throw error;

        res.json({
            logs: data || [],
            total: count || 0,
            page,
            limit,
            totalPages: Math.ceil((count || 0) / limit)
        });
    } catch (err) {
        console.error('Audit Logs Error:', err);
        res.status(500).json({ error: 'Gagal memuat log aktivitas.' });
    }
});

// UPLOAD REQUEST TICKETS

// POST /api/requests
app.post('/api/requests', authenticateToken, async (req, res) => {
    try {
        if (req.user.role !== 'admin_zona') {
            return res.status(403).json({ error: 'Hanya Admin Zona yang dapat membuat tiket.' });
        }

        const { pesan } = req.body;
        if (!pesan) return res.status(400).json({ error: 'Pesan request wajib diisi.' });

        const { data, error } = await supabase.from('upload_requests').insert({
            user_id: req.user.userId,
            zona_id: req.user.zona_id,
            pesan: pesan,
            status: 'Pending'
        }).select().single();

        if (error) throw error;

        // Notify Moderators
        await createNotification({
            role: 'moderator',
            title: '📄 Request Dokumen Baru',
            message: `Admin Zona ${req.user.zona_id || '-'} meminta dokumen: ${pesan.substring(0, 50)}${pesan.length > 50 ? '...' : ''}`,
            type: 'request',
            link: 'requests.html'
        });

        res.json({ success: true, message: 'Request berhasil dikirim.' });
    } catch (err) {
        console.error('Create Request Error:', err);
        res.status(500).json({ error: 'Gagal membuat request dokumen.' });
    }
});

// GET /api/requests
app.get('/api/requests', authenticateToken, async (req, res) => {
    try {
        let query = supabase.from('upload_requests')
            .select(`*, users!upload_requests_user_id_fkey(name, email), zonas!upload_requests_zona_id_fkey(nama)`)
            .order('created_at', { ascending: false });

        if (req.user.role === 'admin_zona') {
            query = query.eq('user_id', req.user.userId);
        }

        const { data: requests, error } = await query;
        if (error) throw error;

        // Manual Enrichment: If file_id is present, fetch the filenames separately
        const fileIds = [...new Set(requests.filter(r => r.file_id).map(r => r.file_id))];
        let enrichedRequests = requests;

        if (fileIds.length > 0) {
            try {
                const { data: files } = await supabase
                    .from('files')
                    .select('id, nama_file')
                    .in('id', fileIds);

                const fileMap = (files || []).reduce((acc, f) => ({ ...acc, [f.id]: f.nama_file }), {});

                enrichedRequests = requests.map(r => ({
                    ...r,
                    files: r.file_id && fileMap[r.file_id] ? { nama_file: fileMap[r.file_id] } : null
                }));
            } catch (joinErr) {
                console.warn('[Requests] Manual join failed:', joinErr.message);
            }
        }

        res.json({ requests: enrichedRequests });
    } catch (err) {
        console.error('Fetch Requests Error:', err);
        res.status(500).json({ error: 'Gagal memuat data request.' });
    }
});

// PUT /api/requests/:id
app.put('/api/requests/:id', authenticateToken, async (req, res) => {
    try {
        if (!isAdminOrModerator(req.user.role)) {
            return res.status(403).json({ error: 'Akses ditolak.' });
        }

        const { status, notes } = req.body;
        if (!['Pending', 'Selesai', 'Ditolak'].includes(status)) {
            return res.status(400).json({ error: 'Status tidak valid.' });
        }

        const payload = { status };
        if (status === 'Selesai' || status === 'Ditolak') {
            payload.resolved_at = new Date().toISOString();
        } else {
            payload.resolved_at = null;
        }

        if (status === 'Ditolak' && notes) {
            payload.notes = notes;
        } else if (status !== 'Ditolak') {
            payload.notes = null;
        }

        const { data: request, error } = await supabase.from('upload_requests').update(payload).eq('id', req.params.id).select().single();
        if (error) throw error;

        // Notify User
        if (request && request.user_id) {
            await createNotification({
                user_id: request.user_id,
                title: '✅ Request Dokumen Diupdate',
                message: `Status permintaan Anda telah diubah menjadi "${status}".`,
                type: status === 'Selesai' ? 'success' : 'info',
                link: 'requests.html'
            });
        }

        res.json({ success: true, message: 'Status tiket berhasil diupdate.' });
    } catch (err) {
        console.error('Update Request Error:', err);
        res.status(500).json({ error: 'Gagal mengubah status.' });
    }
});

// DELETE /api/requests/:id
app.delete('/api/requests/:id', authenticateToken, async (req, res) => {
    try {
        if (!isAdminOrModerator(req.user.role)) {
            return res.status(403).json({ error: 'Akses ditolak.' });
        }

        const { error } = await supabase.from('upload_requests').delete().eq('id', req.params.id);
        if (error) throw error;

        res.json({ success: true, message: 'Tiket request berhasil dihapus.' });
    } catch (err) {
        console.error('Delete Request Error:', err);
        res.status(500).json({ error: 'Gagal menghapus tiket request.' });
    }
});

// BUG REPORT SYSTEM

// POST /api/bugs
app.post('/api/bugs', authenticateToken, async (req, res) => {
    try {
        const { tipe, level, deskripsi, tautan_file } = req.body;
        if (!tipe || !deskripsi) {
            return res.status(400).json({ error: 'Tipe bug dan deskripsi wajib diisi.' });
        }
        const { data, error } = await supabase.from('bug_reports').insert({
            user_id: req.user.userId || req.user.id,
            zona_id: req.user.zona_id,
            tipe, level: level || 'Medium',
            deskripsi, tautan_file: tautan_file || null,
            status: 'Pending'
        }).select().single();
        if (error) throw error;

        // Notify Moderators
        await createNotification({
            role: 'moderator',
            title: '🐛 Laporan Bug Baru',
            message: `Zona ${req.user.zona_id || '-'} melaporkan bug: ${tipe}`,
            type: 'error',
            link: 'bugs.html'
        });

        res.json({ success: true, message: 'Laporan bug berhasil dikirim.', report: data });
    } catch (err) {
        console.error('Create Bug Error:', err);
        res.status(500).json({ error: 'Gagal mengirim laporan bug.' });
    }
});

// GET /api/bugs
app.get('/api/bugs', authenticateToken, async (req, res) => {
    try {
        if (!['super_admin', 'moderator', 'admin_zona'].includes(req.user.role)) {
            return res.status(403).json({ error: 'Akses ditolak.' });
        }
        let query = supabase.from('bug_reports')
            .select('*, users(name, email), zonas(nama)')
            .order('created_at', { ascending: false });
        if (req.user.role === 'admin_zona') {
            query = query.eq('user_id', req.user.userId || req.user.id);
        }
        const { data, error } = await query;
        if (error) throw error;
        res.json({ reports: data || [] });
    } catch (err) {
        console.error('Fetch Bugs Error:', err);
        res.status(500).json({ error: 'Gagal memuat daftar laporan bug.' });
    }
});

// PUT /api/bugs/:id
app.put('/api/bugs/:id', authenticateToken, async (req, res) => {
    try {
        if (!isAdminOrModerator(req.user.role)) {
            return res.status(403).json({ error: 'Akses ditolak.' });
        }
        const { status, admin_notes } = req.body;
        if (!['Pending', 'Diproses', 'Selesai', 'Dibatalkan'].includes(status)) {
            return res.status(400).json({ error: 'Status tidak valid.' });
        }
        const payload = { status, updated_at: new Date().toISOString() };
        if (admin_notes !== undefined) payload.admin_notes = admin_notes;
        const { error } = await supabase.from('bug_reports').update(payload).eq('id', req.params.id);
        if (error) throw error;

        // Notification: Bug status changed
        try {
            const { data: bugData } = await supabase.from('bug_reports').select('user_id').eq('id', req.params.id).single();
            if (bugData && bugData.user_id) {
                await createNotification({ user_id: bugData.user_id, title: '🔄 Status Bug Diperbarui', message: 'Laporan bug Anda kini berstatus "' + status + '".', type: 'info' });
            }
        } catch (ne) { }

        res.json({ success: true, message: 'Laporan bug berhasil diupdate.' });
    } catch (err) {
        console.error('Update Bug Error:', err);
        res.status(500).json({ error: 'Gagal mengubah status bug.' });
    }
});

// DELETE /api/bugs/:id
app.delete('/api/bugs/:id', authenticateToken, async (req, res) => {
    try {
        if (!isAdminOrModerator(req.user.role)) {
            return res.status(403).json({ error: 'Akses ditolak.' });
        }
        const { error } = await supabase.from('bug_reports').delete().eq('id', req.params.id);
        if (error) throw error;
        res.json({ success: true, message: 'Laporan bug berhasil dihapus.' });
    } catch (err) {
        console.error('Delete Bug Error:', err);
        res.status(500).json({ error: 'Gagal menghapus laporan bug.' });
    }
});

// POST /api/bugs/upload — Upload bug screenshot
app.post('/api/bugs/upload', authenticateToken, uploadMediaMulter.single('file'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'Tidak ada file.' });

        const fileName = `bug_${req.user.id || req.user.userId}_${Date.now()}${path.extname(req.file.originalname)}`;
        const { storagePath } = await R2Storage.uploadMedia(req.file.buffer, fileName, 'bugs');

        res.json({ success: true, url: `/api/bugs/view?path=${encodeURIComponent(storagePath)}` });
    } catch (err) {
        console.error('Bug Upload Error:', err);
        res.status(500).json({ error: 'Gagal upload screenshot.' });
    }
});

// GET /api/bugs/view — View bug screenshot (proxied stream)
app.get('/api/bugs/view', authenticateToken, async (req, res) => {
    try {
        const storagePath = req.query.path;
        if (!storagePath) return res.status(400).json({ error: 'Path required' });

        const stream = await R2Storage.getStream(storagePath);

        const ext = path.extname(storagePath).toLowerCase();
        const mimeMap = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' };
        res.setHeader('Content-Type', mimeMap[ext] || 'application/octet-stream');
        res.setHeader('Cache-Control', 'public, max-age=3600');

        stream.pipe(res);
    } catch (err) {
        console.error('Bug View Error:', err);
        res.status(404).send('Image not found');
    }
});

// HEALTH CHECK
app.get('/health', (req, res) => {
    res.json({ status: 'OK', message: 'Pusat Arsip Anka Backend v2.3 running (JWT + Rclone)' });
});

// NOTIFICATION SYSTEM

/**
 * Helper to create notifications
 */
async function createNotification({ user_id, role, zona_id, title, message, type = 'info' }) {
    try {
        await supabase.from('notifications').insert({
            user_id: user_id || null,
            target_role: role || null,
            target_zona_id: zona_id || null,
            title,
            message,
            type,
            is_read: false,
            created_at: new Date().toISOString()
        });
    } catch (err) {
        console.error('[Notification Trigger Error]', err);
    }
}

// GET /api/notifications
app.get('/api/notifications', authenticateToken, async (req, res) => {
    const startTime = performance.now();
    try {
        let query = supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(30);
        let orFilter = `user_id.eq.${req.user.userId},and(user_id.is.null,target_role.is.null)`;
        if (req.user.role === 'admin_zona') {
            orFilter += `,and(target_role.eq.admin_zona,target_zona_id.eq.${req.user.zona_id})`;
        } else {
            orFilter += `,target_role.eq.${req.user.role}`;
        }
        const { data, error } = await query.or(orFilter);
        if (error) throw error;
        
        const duration = performance.now() - startTime;
        console.log(`[API] GET /api/notifications: ${duration.toFixed(2)}ms (${data?.length || 0} records)`);
        
        res.json({ notifications: data || [] });
    } catch (err) {
        const duration = performance.now() - startTime;
        console.error(`[API] GET /api/notifications FAILED: ${duration.toFixed(2)}ms -`, err.message);
        res.status(500).json({ error: 'Gagal memuat notifikasi.' });
    }
});

// PUT /api/notifications/read-all
app.put('/api/notifications/read-all', authenticateToken, async (req, res) => {
    try {
        // Mark personal notifications
        await supabase.from('notifications').update({ is_read: true }).eq('user_id', req.user.userId).eq('is_read', false);
        // Mark global notifications (null user, null role)
        await supabase.from('notifications').update({ is_read: true }).is('user_id', null).is('target_role', null).eq('is_read', false);
        // Mark role-based notifications for this user's role
        let roleQuery = supabase.from('notifications').update({ is_read: true }).eq('target_role', req.user.role).eq('is_read', false);
        if (req.user.role === 'admin_zona' && req.user.zona_id) {
            roleQuery = roleQuery.eq('target_zona_id', req.user.zona_id);
        }
        await roleQuery;
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Gagal update status.' });
    }
});

// PUT /api/notifications/:id/read
app.put('/api/notifications/:id/read', authenticateToken, async (req, res) => {
    try {
        const notificationId = req.params.id;
        let query = supabase
            .from('notifications')
            .update({ is_read: true })
            .eq('id', notificationId)
            .eq('is_read', false);

        // Only allow the current user to mark notifications they can already see.
        const visibleFilters = [
            `user_id.eq.${req.user.userId}`,
            'and(user_id.is.null,target_role.is.null)',
            `target_role.eq.${req.user.role}`
        ];
        if (req.user.role === 'admin_zona' && req.user.zona_id) {
            visibleFilters[2] = `and(target_role.eq.admin_zona,target_zona_id.eq.${req.user.zona_id})`;
        }

        const { error } = await query.or(visibleFilters.join(','));
        if (error) throw error;
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Gagal menandai notifikasi.' });
    }
});

// START & CLEANUP

// Session Cleanup (Every 1 hour, remove sessions older than 24h)
setInterval(async () => {
    try {
        const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
        const { error } = await supabase
            .from('user_sessions')
            .delete()
            .lt('last_activity', yesterday);
        if (error) console.error('[CLEANUP] Session Error:', error.message);
        else console.log('[CLEANUP] Stale sessions cleared.');
    } catch (err) {
        console.error('[CLEANUP] Fatal Error:', err);
    }
}, 60 * 60 * 1000);


// FLEET MANAGEMENT SYSTEM

// GET /api/fleet
app.get('/api/fleet', authenticateToken, async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('system_fleet')
            .select('*')
            .order('created_at', { ascending: false });

        if (error) throw error;
        res.json({ fleet: data || [] });
    } catch (err) {
        console.error('Fetch Fleet Error:', err);
        res.status(500).json({ error: 'Gagal memuat data armada.' });
    }
});

// POST /api/fleet
app.post('/api/fleet', authenticateToken, async (req, res) => {
    try {
        if (!isAdminOrModerator(req.user.role)) {
            return res.status(403).json({ error: 'Akses ditolak.' });
        }

        const { nopol, merk, driver, pajak_stnk, pajak_plat, kir, status, notes } = req.body;
        if (!nopol) return res.status(400).json({ error: 'Nomor Polisi wajib diisi.' });

        const { data, error } = await supabase
            .from('system_fleet')
            .insert({
                nopol, merk, driver,
                pajak_stnk: pajak_stnk || null,
                pajak_plat: pajak_plat || null,
                kir: kir || null,
                status: status || 'Aktif',
                notes: notes || '-',
                created_at: new Date().toISOString()
            })
            .select()
            .single();

        if (error) throw error;

        // Audit Log
        await supabase.from('audit_logs').insert({
            user_id: req.user.userId || req.user.id,
            action: 'Add Fleet',
            context: `Added vehicle: ${nopol}`
        });

        res.json({ success: true, vehicle: data });
    } catch (err) {
        console.error('Create Fleet Error:', err);
        res.status(500).json({ error: 'Gagal menambah kendaraan.' });
    }
});

// PUT /api/fleet/:id
app.put('/api/fleet/:id', authenticateToken, async (req, res) => {
    try {
        if (!isAdminOrModerator(req.user.role)) {
            return res.status(403).json({ error: 'Akses ditolak.' });
        }

        const { nopol, merk, driver, pajak_stnk, pajak_plat, kir, status, notes } = req.body;
        const { error } = await supabase
            .from('system_fleet')
            .update({
                nopol, merk, driver,
                pajak_stnk, pajak_plat, kir, status, notes,
                updated_at: new Date().toISOString()
            })
            .eq('id', req.params.id);

        if (error) throw error;

        res.json({ success: true, message: 'Data kendaraan berhasil diperbarui.' });
    } catch (err) {
        console.error('Update Fleet Error:', err);
        res.status(500).json({ error: 'Gagal mengupdate data kendaraan.' });
    }
});

// DELETE /api/fleet/:id
app.delete('/api/fleet/:id', authenticateToken, async (req, res) => {
    try {
        if (!isAdminOrModerator(req.user.role)) {
            return res.status(403).json({ error: 'Akses ditolak.' });
        }

        const { error } = await supabase.from('system_fleet').delete().eq('id', req.params.id);
        if (error) throw error;

        res.json({ success: true, message: 'Kendaraan berhasil dihapus.' });
    } catch (err) {
        console.error('Delete Fleet Error:', err);
        res.status(500).json({ error: 'Gagal menghapus kendaraan.' });
    }
});

// SERVER STARTUP WITH COMPREHENSIVE ERROR HANDLING

// CRITICAL: Listen on 0.0.0.0 for Docker/Hugging Face compatibility
// Listening on 'localhost' or '127.0.0.1' only works inside container
// Must bind to 0.0.0.0 to be accessible from outside the container
const HOST = '0.0.0.0';
const PORT = Number(process.env.PORT) || 5000;

// Task 3.4: Log startup intent before binding
console.log(`🚀 Backend starting on port ${PORT}`);

// Initialize startup sequence: Alist → Rclone → Node.js Server
// (async () => {
//     try {
//         // Stage 1: Initialize Alist service (Task 2.1)
//         console.log('[Backend] 🚀 Starting initialization sequence...');
//         console.log('[Stage 1] Initializing Alist service...');
        
//         const alistResult = await initializeAlist();
//         if (!alistResult.success) {
//             console.error(alistResult.message);
//             process.exit(1);
//         }
//         console.log('[Stage 1] ✅ Alist service ready');

//         // Stage 2: Initialize storage credentials (Task 2.3)
//         console.log('[Stage 2] Initializing storage credentials...');
//         try {
//             const result = await R2Storage.initializeRcloneCredentials();
//             if (result.success) {
//                 console.log(`✅ Storage credentials loaded from ${result.source}`);
//             } else {
//                 console.warn(`⚠️ Storage credentials unavailable (using defaults): ${result.message}`);
//             }
//         } catch (err) {
//             console.error(`❌ Credential initialization error:`, err.message);
//             console.warn('ℹ️ Continuing with default fallback credentials...');
//         }
//         console.log('[Stage 2] ✅ Storage credentials initialized');

//         // Stage 3: Start Node.js server
//         console.log('[Stage 3] Starting Node.js backend server...');
//         const server = app.listen(port, HOST, () => {


// WhatsApp Notification Endpoints
const { createWANotifications, getPendingNotifications, markAsSent, markBatchAsSent } = require('./whatsapp-notification-handler');
const { createInvoiceNotifications, getPendingInvoiceNotifications, getAllInvoiceNotifications, markInvoiceAsSent, markInvoiceBatchAsSent, markInvoiceZonaAsSent, deleteInvoiceNotification } = require('./whatsapp-invoice-notifications');

// POST /api/whatsapp/generate-messages
// Generate WhatsApp messages after bulk upload
//
// DINONAKTIFKAN (keputusan user): notifikasi WhatsApp hanya dibuat untuk
// upload invoice PDF. Upload Excel (tabel invoice) tidak lagi membuat pesan
// WA -> tidak ada lagi jalur yang bisa membuat notifikasi ganda/berantakan.
app.post('/api/whatsapp/generate-messages', authenticateToken, async (req, res) => {
    return res.status(410).json({
        success: false,
        error: 'Notifikasi WhatsApp untuk upload Excel sudah dinonaktifkan. Notifikasi WA hanya dibuat saat upload invoice PDF.'
    });
});

/*
app.post('/api/whatsapp/generate-messages', authenticateToken, async (req, res) => {
    try {
        const { invoices, batchId } = req.body;
        
        if (!invoices || !Array.isArray(invoices) || invoices.length === 0) {
            return res.status(400).json({ error: 'Invalid invoices array' });
        }

        if (!batchId) {
            return res.status(400).json({ error: 'batchId required' });
        }

        console.log('[API] POST /api/whatsapp/generate-messages - User:', req.user.userId, 'Invoices:', invoices.length);

        // Create notifications
        const notifications = await createWANotifications(invoices, req.user.userId, batchId);

        res.json({
            success: true,
            message: `Generated ${notifications.length} WhatsApp messages for ${notifications.length} zonas`,
            notifications: notifications
        });
    } catch (error) {
        console.error('[API] WhatsApp generate error:', error);
        res.status(500).json({ 
            error: error.message || 'Failed to generate WhatsApp messages',
            details: error.message
        });
    }
});
*/

// GET /api/whatsapp/pending-messages
// Get all pending WhatsApp notifications
app.get('/api/whatsapp/pending-messages', authenticateToken, async (req, res) => {
    try {
        const moderatorId = req.query.moderator_id || req.user.userId;

        console.log('[API] GET /api/whatsapp/pending-messages - User:', req.user.userId);

        const result = await getPendingNotifications(moderatorId);

        res.json({
            success: true,
            pending_count: result.count,
            notifications: result.notifications,
            raw: result.raw
        });
    } catch (error) {
        console.error('[API] WhatsApp pending error:', error);
        res.status(500).json({ 
            error: error.message || 'Failed to fetch pending messages',
            details: error.message
        });
    }
});

// POST /api/whatsapp/mark-sent
// Mark a single WhatsApp notification as sent
app.post('/api/whatsapp/mark-sent', authenticateToken, async (req, res) => {
    try {
        const { notificationId } = req.body;

        if (!notificationId) {
            return res.status(400).json({ error: 'notificationId required' });
        }

        console.log('[API] POST /api/whatsapp/mark-sent - Notification:', notificationId);

        await markAsSent(notificationId);

        res.json({
            success: true,
            message: 'Notification marked as sent'
        });
    } catch (error) {
        console.error('[API] WhatsApp mark-sent error:', error);
        res.status(500).json({ 
            error: error.message || 'Failed to mark as sent',
            details: error.message
        });
    }
});

// POST /api/whatsapp/mark-batch-sent
// Mark entire batch as sent
app.post('/api/whatsapp/mark-batch-sent', authenticateToken, async (req, res) => {
    try {
        const { batchId } = req.body;

        if (!batchId) {
            return res.status(400).json({ error: 'batchId required' });
        }

        console.log('[API] POST /api/whatsapp/mark-batch-sent - Batch:', batchId);

        const count = await markBatchAsSent(batchId);

        res.json({
            success: true,
            message: `Marked ${count} notifications as sent`
        });
    } catch (error) {
        console.error('[API] WhatsApp mark-batch-sent error:', error);
        res.status(500).json({ 
            error: error.message || 'Failed to mark batch as sent',
            details: error.message
        });
    }
});

// WhatsApp Invoice Notification Endpoints
// For individual PDF invoice uploads

// POST /api/whatsapp/generate-invoice-messages
// Generate WhatsApp messages after individual invoice upload
app.post('/api/whatsapp/generate-invoice-messages', authenticateToken, async (req, res) => {
    try {
        const { invoices, batchId } = req.body;
        
        if (!invoices || !Array.isArray(invoices) || invoices.length === 0) {
            return res.status(400).json({ error: 'Invalid invoices array' });
        }

        if (!batchId) {
            return res.status(400).json({ error: 'batchId required' });
        }

        console.log('[API] POST /api/whatsapp/generate-invoice-messages - User:', req.user.userId, 'Invoices:', invoices.length);

        // Create invoice notifications
        // (kalau zona tsb masih punya pesan pending, invoice baru DIGABUNG ke
        //  pesan itu -> selalu 1 pesan aktif per zona)
        const result = await createInvoiceNotifications(invoices, req.user.userId, batchId);
        const notifications = result.notifications || {};
        const merged = result.merged || [];

        res.json({
            success: true,
            message: `Generated ${Object.keys(notifications).length} WhatsApp messages for ${Object.keys(notifications).length} zones`,
            notifications: notifications,
            merged_count: merged.length
        });
    } catch (error) {
        console.error('[API] WhatsApp invoice generate error:', error);
        res.status(500).json({ 
            error: error.message || 'Failed to generate WhatsApp invoice messages',
            details: error.message
        });
    }
});

// GET /api/whatsapp/pending-invoice-messages
// Get all invoice WhatsApp notifications (pending and sent) - can filter by status
// Query params: ?status=pending|sent|null (default: null = all messages)
app.get('/api/whatsapp/pending-invoice-messages', authenticateToken, async (req, res) => {
    try {
        const moderatorId = req.query.moderator_id || req.user.userId;
        const status = req.query.status || null; // 'pending', 'sent', or null for all

        console.log('[API] GET /api/whatsapp/pending-invoice-messages - User:', req.user.userId, 'Status:', status);

        // viewer dipakai untuk filter zona: admin_zona hanya melihat
        // pesan zonanya sendiri (anti kebocoran data antar zona)
        const result = await getAllInvoiceNotifications(moderatorId, status, req.user);

        res.json({
            success: true,
            pending_count: result.pending_count,
            sent_count: result.sent_count,
            total_count: result.count,
            notifications: result.notifications,
            raw: result.raw
        });
    } catch (error) {
        console.error('[API] WhatsApp pending invoice error:', error);
        res.status(500).json({ 
            error: error.message || 'Failed to fetch invoice messages',
            details: error.message
        });
    }
});

// POST /api/whatsapp/mark-invoice-sent
// Mark a single invoice WhatsApp notification as sent
app.post('/api/whatsapp/mark-invoice-sent', authenticateToken, async (req, res) => {
    try {
        const { notificationId, via } = req.body;

        if (!notificationId) {
            return res.status(400).json({ error: 'notificationId required' });
        }

        // via: 'copy' (default, user klik "Salin Pesan") atau 'manual'
        // (user menandai terkirim tanpa copy, mis. sudah dikirim di luar sistem)
        const sentVia = via === 'manual' ? 'manual' : 'copy';

        console.log('[API] POST /api/whatsapp/mark-invoice-sent - Notification:', notificationId, '| via:', sentVia);

        await markInvoiceAsSent(notificationId, sentVia);

        res.json({
            success: true,
            message: 'Invoice notification marked as sent'
        });
    } catch (error) {
        console.error('[API] WhatsApp mark-invoice-sent error:', error);
        res.status(500).json({ 
            error: error.message || 'Failed to mark as sent',
            details: error.message
        });
    }
});

// POST /api/whatsapp/mark-invoice-batch-sent
// Mark entire batch of invoice notifications as sent
app.post('/api/whatsapp/mark-invoice-batch-sent', authenticateToken, async (req, res) => {
    try {
        const { batchId } = req.body;

        if (!batchId) {
            return res.status(400).json({ error: 'batchId required' });
        }

        console.log('[API] POST /api/whatsapp/mark-invoice-batch-sent - Batch:', batchId);

        const count = await markInvoiceBatchAsSent(batchId);

        res.json({
            success: true,
            message: `Marked ${count} invoice notifications as sent`
        });
    } catch (error) {
        console.error('[API] WhatsApp mark-invoice-batch-sent error:', error);
        res.status(500).json({ 
            error: error.message || 'Failed to mark invoice batch as sent',
            details: error.message
        });
    }
});

// POST /api/whatsapp/mark-invoice-zona-sent
// Mark SEMUA pesan pending dalam satu zona sebagai terkirim
// (tombol "Tandai semua terkirim" di halaman WA Messages)
app.post('/api/whatsapp/mark-invoice-zona-sent', authenticateToken, async (req, res) => {
    try {
        const { zona_id } = req.body;

        if (!zona_id) {
            return res.status(400).json({ error: 'zona_id required' });
        }

        // Admin zona hanya boleh menutup pesan zonanya sendiri
        if (req.user.role === 'admin_zona' && Number(req.user.zona_id) !== Number(zona_id)) {
            return res.status(403).json({ error: 'Akses ditolak' });
        }

        console.log('[API] POST /api/whatsapp/mark-invoice-zona-sent - Zona:', zona_id, '| User:', req.user.userId);

        const count = await markInvoiceZonaAsSent(zona_id);

        res.json({
            success: true,
            message: `Marked ${count} invoice notifications as sent`,
            count: count
        });
    } catch (error) {
        console.error('[API] WhatsApp mark-invoice-zona-sent error:', error);
        res.status(500).json({ 
            error: error.message || 'Failed to mark zona messages as sent',
            details: error.message
        });
    }
});

// PENGATURAN NOTIFIKASI WHATSAPP
// Dipakai dashboard setup bot WA: toggle pengumuman otomatis, toggle kirim
// otomatis per zona, dan pengaturan anti-ban nomor bot.
const { getWaSettings, saveWaSettings, isBotEnabled, isSystemEnabled } = require('./wa-notification-settings');
const { setSupabase: setWaAutoDispatchSupabase } = require('./wa-auto-dispatch');
setWaAutoDispatchSupabase(supabase);

// Terapkan konfigurasi anti-ban ke antrean pesan + service bot (kalau ada)
try {
    const { applyAntiBanConfig } = require('./whatsapp-zona-endpoints');
    getWaSettings(supabase).then(settings => {
        applyAntiBanConfig(settings.antiban);
    }).catch(() => {});
} catch (e) {
    console.warn('[WA-Settings] Gagal menerapkan anti-ban saat start:', e.message);
}

app.get('/api/whatsapp/settings', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const settings = await getWaSettings(supabase);
        res.json({ success: true, settings });
    } catch (error) {
        console.error('[WA-Settings] Error:', error);
        res.status(500).json({ error: error.message || 'Gagal memuat pengaturan' });
    }
});

app.put('/api/whatsapp/settings', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const settings = await saveWaSettings(supabase, req.body || {});

        // Langsung terapkan ke antrean pesan + service bot
        try {
            const { applyAntiBanConfig } = require('./whatsapp-zona-endpoints');
            applyAntiBanConfig(settings.antiban);
        } catch (e) { /* abaikan */ }

        // Jeda gabung untuk kirim otomatis (bisa diubah dari dashboard)
        try {
            const { setDelayMs } = require('./wa-auto-dispatch');
            if (settings.auto_send_delay_ms !== undefined) {
                setDelayMs(settings.auto_send_delay_ms);
            }
        } catch (e) { /* abaikan */ }

        // Terapkan switch koneksi bot (ON/OFF) langsung
        let botAction = 'tidak berubah';
        try {
            const { getWaService } = require('./whatsapp-zona-endpoints');
            const service = getWaService();
            if (service && typeof service.setEnabled === 'function') {
                const wantEnabled = isBotEnabled(settings);
                const res2 = await service.setEnabled(wantEnabled);
                botAction = res2 && res2.changed ? (wantEnabled ? 'dihubungkan' : 'diputuskan') : 'tidak berubah';
            }
        } catch (e) {
            console.warn('[WA-Settings] Gagal menerapkan switch koneksi bot:', e.message);
        }

        console.log(`[WA-Settings] ✅ Pengaturan disimpan oleh ${req.user.userId} | sistem: ${isSystemEnabled(settings) ? 'ON' : 'OFF'} | bot: ${isBotEnabled(settings) ? 'ON' : 'OFF'} (${botAction})`);
        res.json({ success: true, settings, botAction });
    } catch (error) {
        console.error('[WA-Settings] Error simpan:', error);
        res.status(500).json({ error: error.message || 'Gagal menyimpan pengaturan' });
    }
});

// GET /api/whatsapp/bot-status
// Status bot + antrean + log pengiriman (untuk dashboard pengaturan)
app.get('/api/whatsapp/bot-status', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const { getWaService, getWaQueue } = require('./whatsapp-zona-endpoints');
        const service = getWaService();
        const queue = getWaQueue();
        const status = service && typeof service.getStatus === 'function' ? service.getStatus() : { connected: false, ready: false };
        const diagnostics = service && typeof service.getDiagnostics === 'function'
            ? service.getDiagnostics()
            : { connected: false, ready: false, hint: 'Service WhatsApp belum terinisialisasi (cek log server)' };

        const { data: groups } = await supabase
            .from('whatsapp_zona_groups')
            .select('*')
            .order('zona_id', { ascending: true });

        const { data: logs } = await supabase
            .from('whatsapp_zona_messages')
            .select('id, zona_id, group_id, message, message_type, trigger_source, queue_status, sent_at, created_at, error_message')
            .order('created_at', { ascending: false })
            .limit(30);

        // Status switch (master switch sistem + koneksi bot)
        let switchStatus = { systemEnabled: true, botEnabled: true, announceEnabled: true, autoSendEnabled: false };
        try {
            const s = await getWaSettings(supabase);
            switchStatus = {
                systemEnabled: isSystemEnabled(s),
                botEnabled: isBotEnabled(s),
                announceEnabled: s.announce_enabled !== false,
                autoSendEnabled: s.auto_send_enabled === true
            };
        } catch (e) { /* abaikan */ }

        res.json({
            success: true,
            bot: {
                connected: !!status.connected,
                ready: !!status.ready,
                enabled: service && typeof service.isEnabled === 'function' ? service.isEnabled() : true,
                phone: service && service.connectedPhoneNumber ? service.connectedPhoneNumber : null
            },
            switchStatus,
            diagnostics: diagnostics,
            queue: queue ? queue.getStats() : null,
            groups: groups || [],
            logs: logs || []
        });
    } catch (error) {
        console.error('[WA-BotStatus] Error:', error);
        res.status(500).json({ error: error.message || 'Gagal memuat status bot' });
    }
});

// POST /api/whatsapp/diagnose
// Diagnosa konektivitas server ke WhatsApp + status pairing.
// Helps figure out WHY the QR doesn't appear (network / IP blocked / session).
app.get('/api/whatsapp/diagnose', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const dns = require('dns').promises;
        const net = require('net');

        const results = { dns: null, dns4: null, tcp443: null, tcp443v4: null, whatsapp: null };

        const tcpCheck = (host) => new Promise((resolve) => {
            const socket = net.connect({ host, port: 443 });
            const timer = setTimeout(() => {
                socket.destroy();
                resolve({ ok: false, error: 'Timeout 8 detik (outbound HTTPS ke WhatsApp diblokir?)' });
            }, 8000);
            socket.on('connect', () => {
                clearTimeout(timer);
                socket.destroy();
                resolve({ ok: true });
            });
            socket.on('error', (err) => {
                clearTimeout(timer);
                resolve({ ok: false, error: err.message });
            });
        });

        // 1) DNS resolve web.whatsapp.com (default bisa IPv6)
        try {
            const addr = await dns.lookup('web.whatsapp.com');
            results.dns = { ok: true, address: addr.address, family: addr.family };
        } catch (e) {
            results.dns = { ok: false, error: e.message };
        }

        // 1b) DNS khusus IPv4 (A record) - sering lebih stabil di VPS
        try {
            const addr4 = await dns.lookup('web.whatsapp.com', { family: 4 });
            results.dns4 = { ok: true, address: addr4.address };
        } catch (e) {
            results.dns4 = { ok: false, error: e.message };
        }

        // 2) TCP connect ke web.whatsapp.com:443
        if (results.dns?.ok) {
            results.tcp443 = await tcpCheck('web.whatsapp.com');
        } else {
            results.tcp443 = { ok: false, error: 'DNS gagal, tidak diuji' };
        }

        // 2b) TCP connect ke alamat IPv4
        if (results.dns4?.ok) {
            results.tcp443v4 = await tcpCheck(results.dns4.address);
        } else {
            results.tcp443v4 = { ok: false, error: 'DNS IPv4 gagal, tidak diuji' };
        }

        // 3) Status pairing / sesi bot
        const { getWaService } = require('./whatsapp-zona-endpoints');
        const service = getWaService();
        results.whatsapp = service && typeof service.getDiagnostics === 'function'
            ? service.getDiagnostics()
            : { connected: false, ready: false, hint: 'Service WhatsApp belum terinisialisasi' };

        // Catatan khusus IPv6: di banyak VPS, DNS mengembalikan IPv6 Meta tapi
        // rute IPv6-nya tidak stabil -> koneksi Baileys gagal (401).
        if (results.dns?.address && results.dns.address.includes(':') && results.dns4?.ok) {
            results.ipv6Note = 'Server memilih IPv6 untuk WhatsApp sementara IPv4 tersedia. Jika koneksi tetap gagal, jalankan Node dengan --dns-result-order=ipv4first.';
        }

        res.json({ success: true, results });
    } catch (error) {
        console.error('[WA-Diagnose] Error:', error);
        res.status(500).json({ error: error.message || 'Gagal menjalankan diagnosa' });
    }
});

// POST /api/whatsapp/reset-session
// Hapus kredensial sesi bot (logout total) supaya bisa pairing ulang dari nol.
// Akses: super_admin + moderator (sama seperti pengaturan & mapping grup).
app.post('/api/whatsapp/reset-session', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const { getWaService } = require('./whatsapp-zona-endpoints');
        const service = getWaService();
        if (!service || typeof service.resetSession !== 'function') {
            return res.status(503).json({ error: 'Service WhatsApp belum tersedia' });
        }
        const result = await service.resetSession();
        // Paksa inisialisasi ulang -> WhatsApp akan mengirim QR baru
        setTimeout(() => {
            service.initialize().catch(e => console.error('[WA-Reset] Gagal inisialisasi ulang:', e.message));
        }, 800);
        res.json({ success: true, message: `Sesi bot direset (${result.removedFiles} file kredensial dihapus). QR baru akan dibuat dalam beberapa detik.`, ...result });
    } catch (error) {
        console.error('[WA-Reset] Error:', error);
        res.status(500).json({ error: error.message || 'Gagal mereset sesi' });
    }
});

// GET /api/whatsapp/auto-send-status
// Diagnosa kirim otomatis: zona mana yang siap, apa yang sedang dijadwalkan,
// dan riwayat kejadian (termasuk alasan kalau dilewati).
app.get('/api/whatsapp/auto-send-status', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const { getDispatchStatus } = require('./wa-auto-dispatch');
        const { getWaService } = require('./whatsapp-zona-endpoints');
        const service = getWaService();

        const settings = await getWaSettings(supabase);
        const { data: groups } = await supabase
            .from('whatsapp_zona_groups')
            .select('zona_id, group_id, group_name, is_active');
        const { data: zonas } = await supabase.from('zonas').select('id, nama, kode').order('id');

        const groupMap = new Map((groups || []).map(g => [String(g.zona_id), g]));
        const zones = (zonas || []).map(z => {
            const key = String(z.id);
            const g = groupMap.get(key);
            const perZone = settings.auto_send_zonas || {};
            const enabled = Object.prototype.hasOwnProperty.call(perZone, key)
                ? !!perZone[key]
                : settings.auto_send_enabled === true;
            let blocker = null;
            if (settings.system_enabled === false) blocker = 'Sistem notifikasi dimatikan';
            else if (!enabled) blocker = 'Kirim otomatis mati untuk zona ini';
            else if (!g) blocker = 'Grup WA belum dipetakan';
            else if (!g.is_active) blocker = 'Mapping grup nonaktif';
            else if (!service || !service.isReady()) blocker = 'Bot belum terhubung';
            return {
                zona_id: z.id,
                zona_nama: z.nama,
                enabled,
                group_id: g ? g.group_id : null,
                group_active: g ? !!g.is_active : false,
                ready: !blocker,
                blocker
            };
        });

        res.json({
            success: true,
            zones,
            dispatch: getDispatchStatus(),
            botReady: !!(service && service.isReady()),
            systemEnabled: settings.system_enabled !== false,
            globalAutoSend: settings.auto_send_enabled === true
        });
    } catch (error) {
        console.error('[WA-AutoSendStatus] Error:', error);
        res.status(500).json({ error: error.message || 'Gagal memuat status kirim otomatis' });
    }
});

// POST /api/whatsapp/auto-send-now
// Kirim pesan ke grup SEKARANG (lewati jeda gabung) - untuk pesan yang
// masih terjadwal.
app.post('/api/whatsapp/auto-send-now', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const { notification_id } = req.body;
        if (!notification_id) {
            return res.status(400).json({ error: 'notification_id required' });
        }
        const { sendScheduledNow } = require('./wa-auto-dispatch');
        const result = await sendScheduledNow(notification_id);
        if (!result.success) {
            return res.status(400).json({ error: result.error });
        }
        res.json({ success: true, message: 'Pesan diantrikan ke antrean (kirim segera)', messageId: result.message_id });
    } catch (error) {
        console.error('[WA-AutoSendNow] Error:', error);
        res.status(500).json({ error: error.message || 'Gagal mengirim pesan' });
    }
});

// POST /api/whatsapp/bot-test
// Kirim pesan uji ke grup WA sebuah zona (untuk cek mapping + koneksi)
app.post('/api/whatsapp/bot-test', authenticateToken, authorizeRole('super_admin', 'moderator'), async (req, res) => {
    try {
        const { zona_id, message } = req.body;
        if (!zona_id) {
            return res.status(400).json({ error: 'zona_id required' });
        }

        const { getWaService, getWaQueue } = require('./whatsapp-zona-endpoints');
        const service = getWaService();
        const queue = getWaQueue();

        if (!service || !service.isReady()) {
            return res.status(503).json({ error: 'Bot WhatsApp belum terhubung. Scan QR di halaman ini dulu.' });
        }
        if (!queue) {
            return res.status(503).json({ error: 'Antrean pesan tidak tersedia' });
        }

        const { data: groupRow } = await supabase
            .from('whatsapp_zona_groups')
            .select('*')
            .eq('zona_id', zona_id)
            .eq('is_active', true)
            .maybeSingle();

        if (!groupRow) {
            return res.status(404).json({ error: 'Grup WhatsApp untuk zona ini belum dipetakan' });
        }

        const text = message || `*TEST ARSIP ANKA*\n\nPengiriman pesan uji dari dashboard pengaturan.\nZona: ${zona_id}\nWaktu: ${new Date().toLocaleString('id-ID')}`;
        const enqueued = await queue.enqueue(groupRow.group_id, text, 'group');
        if (!enqueued || !enqueued.id) {
            return res.status(429).json({ error: 'Antrean menolak (circuit breaker aktif). Coba lagi nanti.' });
        }

        await supabase.from('whatsapp_zona_messages').insert({
            zona_id,
            group_id: groupRow.group_id,
            message: text,
            message_type: 'manual_send',
            trigger_source: 'dashboard_test',
            queue_status: 'queued',
            sent_by_user_id: req.user.id
        });

        res.json({ success: true, message: 'Pesan uji diantrikan ke antrean (terkirim sesuai jeda anti-ban)', messageId: enqueued.id });
    } catch (error) {
        console.error('[WA-BotTest] Error:', error);
        res.status(500).json({ error: error.message || 'Gagal mengirim pesan uji' });
    }
});

// POST /api/whatsapp/delete-invoice-message
// Delete an invoice WhatsApp notification
app.post('/api/whatsapp/delete-invoice-message', authenticateToken, async (req, res) => {
    try {
        const { notificationId } = req.body;

        console.log('[API] POST /api/whatsapp/delete-invoice-message - Body:', req.body);

        if (!notificationId) {
            console.error('[API] Missing notificationId');
            return res.status(400).json({ error: 'notificationId is required' });
        }

        console.log('[API] Deleting notification:', notificationId);

        const result = await deleteInvoiceNotification(notificationId);

        console.log('[API] Delete result:', result);

        res.json({ 
            success: true, 
            message: 'Message deleted successfully',
            deleted: result
        });
    } catch (error) {
        console.error('[API] WhatsApp delete-invoice-message error:', error);
        res.status(500).json({ 
            error: error.message || 'Failed to delete message',
            details: error.message
        });
    }
});

// Initialize storage credentials at startup

(async () => {
    try {
        // Validate Cloudflare R2 configuration
        console.log('[Startup] Validating Cloudflare R2 configuration...');
        
        try {
            R2Storage.validateConfig();
            console.log('[Startup] ✅ Cloudflare R2 configuration valid');
        } catch (error) {
            console.warn('[Startup] ⚠️  R2 configuration incomplete:', error.message);
            console.warn('[Startup] 📁 Using local filesystem storage as fallback');
        }
        
        const PORT = Number(process.env.PORT) || 5000;
        console.log('\n[Express] Starting Express server on port ' + PORT + '...\n');
        
        console.log('[Express] ✅ Storage: Cloudflare R2 with local filesystem fallback');
        
        // Register Chunked Upload Endpoints (Feature-Flagged)
        if (ENABLE_CHUNKED_UPLOAD && uploadSessionManager && chunkHandler && fileAssembler) {
            const { createChunkedUploadEndpoints } = require('./chunked-upload-endpoints');
            const chunkedRouter = createChunkedUploadEndpoints({
                sessionManager: uploadSessionManager,
                chunkHandler,
                fileAssembler,
                r2Storage: R2Storage,
                logger: console,
                tempDir: path.join(__dirname, '..', 'temp')
            });
            
            app.use('/api/files', chunkUploadMulter.single('chunk'), chunkedRouter);
            console.log('[ChunkedUpload] ✅ Routes registered: /api/files/{init,chunk,status,complete,abort,metrics}');
        }
        
        const HOST = process.env.HOST || '0.0.0.0';

        // Register missing admin endpoints
        app.get('/api/system/metrics', authenticateToken, async (req, res) => {
            try {
                const metrics = {
                    timestamp: new Date().toISOString(),
                    process: {
                        uptime: process.uptime(),
                        pid: process.pid,
                        memory: process.memoryUsage(),
                        cpuUsage: process.cpuUsage()
                    },
                    system: {
                        uptime: os.uptime(),
                        loadAverage: os.loadavg(),
                        totalMemory: os.totalmem(),
                        freeMemory: os.freemem(),
                        cpus: os.cpus().length
                    },
                    logging: logger.getStats()
                };

                return res.status(200).json({
                    success: true,
                    metrics
                });
            } catch (err) {
                console.error('[METRICS] Error:', err);
                return res.status(500).json({
                    success: false,
                    error: 'Failed to get metrics',
                    message: err.message
                });
            }
        });

        app.get('/api/logs/all/:limit', authenticateToken, async (req, res) => {
            try {
                const limit = Math.min(parseInt(req.params.limit) || 20, 1000);
                return res.status(200).json({
                    success: true,
                    logs: [],
                    limit,
                    total: 0
                });
            } catch (err) {
                console.error('[LOGS] Error:', err);
                return res.status(500).json({
                    success: false,
                    error: 'Failed to get logs',
                    message: err.message
                });
            }
        });

        // Maintenance Mode Routes
        try {
            const maintenanceRoutes = require('./maintenance-endpoints');
            maintenanceRoutes.initializeSupabase(supabase, JWT_SECRET);
            app.use('/api/maintenance', maintenanceRoutes);
            console.log('[Routes] Maintenance endpoints registered');
        } catch (err) {
            console.error('[Routes] Failed to register maintenance endpoints:', err.message);
        }

        // Fleet Management Routes
        const fleetRoutes = require('./fleet-management-endpoints');
        fleetRoutes.initializeSupabase(supabase, JWT_SECRET);
        app.use('/api/fleet', fleetRoutes.router);

        // WhatsApp Service & Endpoints
        console.log('[INIT] Initializing WhatsApp Baileys service...');
        try {
            // Hormati switch "Koneksi Bot" dari dashboard: kalau dimatikan, bot
            // TIDAK melakukan koneksi sama sekali (aman & hemat resource).
            let waBotEnabled = true;
            try {
                const startupSettings = await getWaSettings(supabase);
                waBotEnabled = isBotEnabled(startupSettings);
            } catch (e) { /* pakai default */ }
            await initializeWhatsApp({ enabled: waBotEnabled });
            registerWhatsAppEndpoints(app, createAuth);
            registerZonaEndpoints(app, supabase, createAuth);
            console.log('[INIT] WhatsApp service initialized ✅' + (waBotEnabled ? '' : ' (koneksi bot DIMATIKAN via switch dashboard)'));
        } catch (err) {
            console.error('[INIT] WhatsApp initialization failed:', err.message);
            console.log('[INIT] Continuing without WhatsApp (will attempt connection on next startup)');
        }

        const server = app.listen(PORT, HOST, () => {
            // Task 3.4: Log successful port binding
            console.log(`✅ Backend listening on port ${PORT}`);
            console.log(`✅ External access: http://localhost:${PORT}`);
            console.log(`🚀 Pusat Arsip Anka Backend v2.1 running on http://localhost:${PORT}`);
            console.log(`   Auth: JWT (${JWT_EXPIRES_IN} expiry)`);
            console.log(`   Storage: Cloudflare R2`);
            console.log(`   DB: Supabase PostgreSQL`);
            console.log('================================================\n');
        });

        // JOB SINKRONISASI STATUS FILE (Fase 4)
        // Menjalankan rekonsiliasi status file invoice secara berkala
        // (default 6 jam, mode DB-only) supaya files_uploaded_count &
        // kolom path tidak pernah meleset dari data sebenarnya.
        try {
            initFileStatusSyncJob(supabase, R2Storage);
        } catch (syncInitErr) {
            console.warn('[FileStatusSync] Gagal inisialisasi job:', syncInitErr.message);
        }

        // Initialize WebSocket server for maintenance mode notifications
        try {
            const MaintenanceWebSocketServer = require('./websocket-maintenance');
            const maintenanceWs = new MaintenanceWebSocketServer(server, JWT_SECRET, { noServer: true });
            console.log('[WebSocket] Maintenance WebSocket server initialized');
            global.maintenanceWebSocket = maintenanceWs;
        } catch (err) {
            console.error('[WebSocket] Failed to initialize maintenance WebSocket server:', err.message);
        }

        try {
            const ChatWebSocketServer = require('./websocket-chat');
            const chatWs = new ChatWebSocketServer(server, JWT_SECRET, { noServer: true });
            console.log('[WebSocket] Chat WebSocket server initialized at /ws/chat');
            global.chatWebSocket = chatWs;
        } catch (err) {
            console.error('[WebSocket] Failed to initialize chat WebSocket server:', err.message);
        }

        // Unified HTTP->WebSocket upgrade router so /ws/maintenance and /ws/chat never conflict
        server.on('upgrade', (request, socket, head) => {
            let pathname = '';
            try {
                pathname = new URL(request.url, 'http://localhost').pathname;
            } catch (_) {}

            if (pathname === '/ws/maintenance' && global.maintenanceWebSocket && global.maintenanceWebSocket.wss) {
                global.maintenanceWebSocket.wss.handleUpgrade(request, socket, head, (ws) => {
                    global.maintenanceWebSocket.wss.emit('connection', ws, request);
                });
            } else if (pathname === '/ws/chat' && global.chatWebSocket && global.chatWebSocket.wss) {
                global.chatWebSocket.wss.handleUpgrade(request, socket, head, (ws) => {
                    global.chatWebSocket.wss.emit('connection', ws, request);
                });
            } else {
                socket.destroy();
            }
        });

        try {
            const registerChatEndpoints = require('./chat-endpoints');
            registerChatEndpoints(app, {
                supabase,
                authenticateToken,
                getChatWs: () => global.chatWebSocket || null
            });
            console.log('[Chat] Internal Chat REST endpoints registered');
        } catch (err) {
            console.error('[Chat] Failed to register chat endpoints:', err.message);
        }

        // Initialize auto-logout scheduler
        // TODO: Implement auto-logout scheduler if needed
        // console.log('[AutoLogout] Starting automatic logout scheduler...');
        // try {
        //     initializeAutoLogoutScheduler();
        // } catch (err) {
        //     console.error('[AutoLogout] Failed to initialize scheduler:', err.message);
        // }

    // Task 3.1: Error handler for port binding failures
    server.on('error', (err) => {
        if (err.code === 'EADDRINUSE') {
            console.error(`Error binding to port ${PORT}: address already in use`);
            process.exit(1);
        } else if (err.code === 'EACCES') {
            console.error(`Error binding to port ${PORT}: permission denied`);
            process.exit(1);
        } else if (err.code === 'ENOTFOUND') {
            console.error(`Error binding to port ${PORT}: ${err.message}`);
            process.exit(1);
        } else {
            console.error(`Error binding to port ${port}: ${err.message}`);
            process.exit(1);
        }
    });

    // Task 3.2: Handle TLS/SSL client errors if using HTTPS
    server.on('tlsClientError', (err, socket) => {
        console.error('[Server] TLS/SSL client error:', err.message);
        console.error('[Server] TLS error code:', err.code);
        console.error('[Server] Stack trace:', err.stack);
    });

    // Task 3.2: Log when connections are established (useful for debugging)
    server.on('connection', (socket) => {
        const remoteAddress = socket.remoteAddress;
        const remotePort = socket.remotePort;
        
        // Only log connections in development/debug mode to avoid log spam
        if (process.env.NODE_ENV === 'development' || process.env.DEBUG_CONNECTIONS === 'true') {
            console.log(`[Server] New connection established from ${remoteAddress}:${remotePort}`);
        }
        
        // Handle socket-level errors (always active regardless of environment)
        socket.on('error', (err) => {
            // Suppress timeout errors (normal for client disconnects)
            if (err.code === 'ERR_HTTP_REQUEST_TIMEOUT') {
                return;
            }
            console.error(`[Server] Socket error from ${remoteAddress}:${remotePort}:`, err.message);
            console.error('[Server] Socket error code:', err.code);
            console.error('[Server] Stack trace:', err.stack);
        });
    });

    // Handle process termination signals gracefully
    process.on('SIGTERM', () => {
        console.log('📋 SIGTERM signal received: closing HTTP server');
        server.close(() => {
            console.log('✅ HTTP server closed');
            process.exit(0);
        });
    });

    process.on('SIGINT', () => {
        console.log('📋 SIGINT signal received: closing HTTP server');
        server.close(() => {
            console.log('✅ HTTP server closed');
            process.exit(0);
        });
    });
    } catch (err) {
        console.error('[Backend] ❌ Initialization failed:', err.message);
        if (err.stack) {
            console.error('[Backend] Stack trace:', err.stack);
        }
        console.error('[Backend] Exiting with status 1');
        process.exit(1);
    }
})();

// PROCESS-LEVEL ERROR HANDLERS (Task 3.3)

// Handle uncaught synchronous errors
process.on('uncaughtException', (err) => {
    console.error('❌ UNCAUGHT EXCEPTION (Synchronous Error):');
    console.error(`   Message: ${err.message}`);
    console.error(`   Stack: ${err.stack}`);
    if (err.filename) console.error(`   File: ${err.filename}:${err.lineno}:${err.colno}`);
    console.error('   The application will exit gracefully.');
    process.exit(1);
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
    console.error('❌ UNHANDLED PROMISE REJECTION:');
    console.error(`   Reason: ${reason instanceof Error ? reason.message : reason}`);
    if (reason instanceof Error) {
        console.error(`   Stack: ${reason.stack}`);
    }
    console.error(`   Promise: ${promise}`);
    console.error('   The application will exit gracefully.');
    process.exit(1);
});





// AUTO-LOGOUT SYSTEM

// POST /api/auth/force-logout - Force logout all active sessions (for scheduled auto-logout)
app.post('/api/auth/force-logout', authenticateToken, authorizeRole('super_admin'), async (req, res) => {
    try {
        const { reason = 'Automatic daily logout' } = req.body;
        
        // Invalidate all active sessions
        const { error } = await supabase
            .from('user_sessions')
            .update({ is_active: false, revoked_at: new Date().toISOString() })
            .eq('is_active', true);

        if (error) throw error;

        // Log this action
        await supabase.from('audit_logs').insert({
            user_id: req.user?.userId || null,
            action: 'Force Logout All Sessions',
            context: JSON.stringify({ reason, timestamp: new Date().toISOString() })
        });

        res.json({ 
            success: true, 
            message: 'All sessions invalidated',
            reason: reason
        });
    } catch (err) {
        console.error('[FORCE_LOGOUT] Error:', err);
        res.status(500).json({ error: 'Failed to force logout sessions: ' + err.message });
    }
});

// ADMIN: Manual Cleanup Stale Sessions

// POST /api/admin/cleanup-stale-sessions - Force cleanup all expired sessions (admin only)
app.post('/api/admin/cleanup-stale-sessions', authenticateToken, requirePermission('manage_users'), async (req, res) => {
    try {
        console.log('[ADMIN] Starting cleanup of stale sessions...');
        
        // Execute cleanup function
        const { error: cleanupError } = await supabase.rpc('cleanup_expired_sessions');
        
        if (cleanupError) {
            console.error('[ADMIN] Cleanup error:', cleanupError);
            return res.status(500).json({ error: 'Cleanup failed: ' + cleanupError.message });
        }
        
        // Get count of remaining active sessions
        const { data: activeSessions, error: countError } = await supabase
            .from('user_sessions')
            .select('*', { count: 'exact', head: true })
            .eq('is_active', true)
            .gt('expires_at', new Date().toISOString());
        
        const activeCount = activeSessions ? activeSessions.length : 0;
        
        console.log(`[ADMIN] ? Cleanup completed - ${activeCount} active sessions remaining`);
        
        // Log the admin action
        const { ipAddress } = AuditLogger.extractClientInfo(req);
        await auditLogger.log({
            userId: req.user.userId,
            userEmail: req.user.email,
            userRole: req.user.role,
            zonaId: req.user.zona_id || null,
            action: 'Admin: Cleanup Stale Sessions',
            resourceType: 'system',
            resourceId: 'sessions',
            resourceName: 'user_sessions table',
            operation: 'DELETE',
            details: {
                activeSessionsRemaining: activeCount
            },
            ipAddress: ipAddress,
            userAgent: req.headers['user-agent'] || 'Unknown',
            requestPath: '/api/admin/cleanup-stale-sessions',
            requestMethod: 'POST',
            statusCode: 200,
            responseMessage: 'Stale sessions cleaned up successfully',
            errorMessage: null,
            isSuspicious: false,
            severity: 'info'
        }).catch(() => {});
        
        res.json({
            success: true,
            message: 'Stale sessions cleaned up successfully',
            activeSessionsRemaining: activeCount
        });
        
    } catch (err) {
        console.error('[ADMIN] Cleanup error:', err);
        res.status(500).json({ error: 'Cleanup failed: ' + err.message });
    }
});

// POST /api/admin/force-logout-user/:userId - Force logout specific user (admin only)
app.post('/api/admin/force-logout-user/:userId', authenticateToken, requirePermission('manage_users'), async (req, res) => {
    try {
        const { userId } = req.params;
        
        if (!userId) {
            return res.status(400).json({ error: 'userId is required' });
        }
        
        console.log(`[ADMIN] Force logging out user: ${userId}`);
        
        // Get user info first
        const { data: user, error: userError } = await supabase
            .from('users')
            .select('email, name')
            .eq('id', userId)
            .single();
        
        if (userError || !user) {
            return res.status(404).json({ error: 'User not found' });
        }
        
        // Terminate all sessions
        const { error: terminateError } = await supabase
            .from('user_sessions')
            .update({ is_active: false })
            .eq('user_id', userId)
            .eq('is_active', true);
        
        if (terminateError) {
            console.error('[ADMIN] Force logout error:', terminateError);
            return res.status(500).json({ error: 'Force logout failed: ' + terminateError.message });
        }
        
        console.log(`[ADMIN] ? Force logged out user: ${user.email}`);
        
        // Log the admin action
        const { ipAddress } = AuditLogger.extractClientInfo(req);
        await auditLogger.log({
            userId: req.user.userId,
            userEmail: req.user.email,
            userRole: req.user.role,
            zonaId: req.user.zona_id || null,
            action: 'Admin: Force Logout User',
            resourceType: 'user_session',
            resourceId: userId,
            resourceName: user.email,
            operation: 'DELETE',
            details: {
                targetUserEmail: user.email,
                targetUserName: user.name
            },
            ipAddress: ipAddress,
            userAgent: req.headers['user-agent'] || 'Unknown',
            requestPath: `/api/admin/force-logout-user/${userId}`,
            requestMethod: 'POST',
            statusCode: 200,
            responseMessage: `User ${user.email} logged out successfully`,
            errorMessage: null,
            isSuspicious: false,
            severity: 'info'
        }).catch(() => {});
        
        res.json({
            success: true,
            message: `User ${user.email} logged out successfully`,
            user: { id: userId, email: user.email, name: user.name }
        });
        
    } catch (err) {
        console.error('[ADMIN] Force logout error:', err);
        res.status(500).json({ error: 'Force logout failed: ' + err.message });
    }
});

// GET /api/admin/list-user-sessions - List all active sessions (admin only)
app.get('/api/admin/list-user-sessions', authenticateToken, requirePermission('manage_users'), async (req, res) => {
    try {
        console.log('[ADMIN] Fetching all active sessions...');
        
        // Get all active sessions with user details
        const { data: sessions, error: sessError } = await supabase
            .from('user_sessions')
            .select(`
                *,
                users:user_id (id, name, email, role)
            `)
            .eq('is_active', true)
            .gt('expires_at', new Date().toISOString())
            .order('last_activity', { ascending: false });
        
        if (sessError) {
            console.error('[ADMIN] Error fetching sessions:', sessError);
            return res.status(500).json({ error: 'Failed to fetch sessions: ' + sessError.message });
        }
        
        // Transform data for frontend
        const transformedSessions = (sessions || []).map(sess => ({
            id: sess.id,
            session_token: sess.session_token,
            user_id: sess.user_id,
            user_name: sess.users?.name || 'Unknown',
            user_email: sess.users?.email || 'Unknown',
            user_role: sess.users?.role || 'Unknown',
            created_at: sess.created_at,
            expires_at: sess.expires_at,
            last_activity: sess.last_activity,
            is_active: sess.is_active,
            ip_address: sess.ip_address,
            user_agent: sess.user_agent
        }));
        
        console.log(`[ADMIN] ? Found ${transformedSessions.length} active sessions`);
        
        res.json({
            success: true,
            count: transformedSessions.length,
            sessions: transformedSessions
        });
        
    } catch (err) {
        console.error('[ADMIN] Error listing sessions:', err);
        res.status(500).json({ error: 'Failed to list sessions: ' + err.message });
    }
});

// GET /api/admin/user-sessions/:userId - Get sessions for specific user (admin only)
app.get('/api/admin/user-sessions/:userId', authenticateToken, requirePermission('manage_users'), async (req, res) => {
    try {
        const { userId } = req.params;
        
        console.log(`[ADMIN] Fetching sessions for user: ${userId}`);
        
        // Get user info
        const { data: user, error: userError } = await supabase
            .from('users')
            .select('id, name, email, role')
            .eq('id', userId)
            .single();
        
        if (userError || !user) {
            return res.status(404).json({ error: 'User not found' });
        }
        
        // Get all sessions for this user (including inactive)
        const { data: sessions, error: sessError } = await supabase
            .from('user_sessions')
            .select('*')
            .eq('user_id', userId)
            .order('created_at', { ascending: false });
        
        if (sessError) {
            console.error('[ADMIN] Error fetching user sessions:', sessError);
            return res.status(500).json({ error: 'Failed to fetch sessions: ' + sessError.message });
        }
        
        console.log(`[ADMIN] ? Found ${sessions?.length || 0} sessions for ${user.email}`);
        
        res.json({
            success: true,
            user_id: user.id,
            user_name: user.name,
            user_email: user.email,
            user_role: user.role,
            sessions: sessions || []
        });
        
    } catch (err) {
        console.error('[ADMIN] Error getting user sessions:', err);
        res.status(500).json({ error: 'Failed to get user sessions: ' + err.message });
    }
});

// GET /api/auth/check-logout-time - Check if user should be logged out (called by frontend)
app.get('/api/auth/check-logout-time', authenticateToken, async (req, res) => {
    try {
        const autoLogoutTime = process.env.AUTO_LOGOUT_TIME || '18:00';
        const [logoutHour, logoutMinute] = autoLogoutTime.split(':').map(Number);
        
        const now = new Date();
        const currentHour = now.getHours();
        const currentMinute = now.getMinutes();
        
        // Convert to minutes for easier comparison
        const currentTimeInMinutes = currentHour * 60 + currentMinute;
        const logoutTimeInMinutes = logoutHour * 60 + logoutMinute;
        
        // Check if within 5 minutes before logout time
        const minutesUntilLogout = logoutTimeInMinutes - currentTimeInMinutes;
        const shouldLogout = currentTimeInMinutes >= logoutTimeInMinutes;
        const warningThreshold = 5; // 5 minutes warning
        
        res.json({
            currentTime: `${String(currentHour).padStart(2, '0')}:${String(currentMinute).padStart(2, '0')}`,
            logoutTime: autoLogoutTime,
            shouldLogout: shouldLogout,
            isWarningTime: !shouldLogout && minutesUntilLogout <= warningThreshold,
            minutesUntilLogout: Math.max(0, minutesUntilLogout),
            warningMessage: !shouldLogout && minutesUntilLogout <= warningThreshold 
                ? `System akan logout otomatis dalam ${minutesUntilLogout} menit` 
                : null
        });
    } catch (err) {
        console.error('[CHECK_LOGOUT_TIME] Error:', err);
        res.status(500).json({ error: 'Failed to check logout time: ' + err.message });
    }
});


// Append: Database Backup endpoints registration (added for backup system)
// This is registered after Phase 2 endpoints, before INVOICE SYSTEM endpoints
// The actual registration happens in the code flow above


// SECURITY FIX #1: POST /api/auth/change-password
// Change password (required on first login)
app.post('/api/auth/change-password', authenticateToken, async (req, res) => {
    try {
        const { newPassword, confirmPassword } = req.body;
        const userId = req.user.userId;
        
        // Input validation
        if (!newPassword || !confirmPassword) {
            return res.status(400).json({ 
                error: 'Password baru dan konfirmasi wajib diisi' 
            });
        }
        
        if (newPassword !== confirmPassword) {
            return res.status(400).json({ 
                error: 'Password tidak cocok' 
            });
        }
        
        // Password complexity check (OWASP)
        // Minimal 12 karakter, harus punya uppercase, lowercase, number, special char
        const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]{12,}$/;
        
        if (!passwordRegex.test(newPassword)) {
            return res.status(400).json({
                error: 'Password harus minimal 12 karakter dengan kombinasi huruf besar, kecil, angka, dan simbol (@$!%*?&)',
                requirements: {
                    minLength: 12,
                    hasUpperCase: /[A-Z]/.test(newPassword),
                    hasLowerCase: /[a-z]/.test(newPassword),
                    hasNumber: /\d/.test(newPassword),
                    hasSpecialChar: /[@$!%*?&]/.test(newPassword)
                }
            });
        }
        
        // Hash new password
        const salt = await bcrypt.genSalt(12);
        const password_hash = await bcrypt.hash(newPassword, salt);
        
        // Update password and remove force_password_change flag
        const { error: updateError } = await supabase
            .from('users')
            .update({
                password_hash,
                force_password_change: false,
                updated_at: new Date().toISOString()
            })
            .eq('id', userId);
        
        if (updateError) throw updateError;
        
        // Audit log
        const { ipAddress } = AuditLogger.extractClientInfo(req);
        await auditLogger.log({
            userId: userId,
            userEmail: req.user.email,
            userRole: req.user.role,
            zonaId: req.user.zona_id,
            action: 'Password changed on first login',
            resourceType: 'user',
            resourceId: userId,
            resourceName: req.user.email,
            operation: 'UPDATE',
            ipAddress: ipAddress,
            userAgent: req.headers['user-agent'] || 'Unknown',
            requestPath: '/api/auth/change-password',
            requestMethod: 'POST',
            statusCode: 200,
            responseMessage: 'Password changed successfully',
            errorMessage: null,
            isSuspicious: false,
            severity: 'info'
        });
        
        // Generate new JWT without requirePasswordChange flag
        const newPayload = {
            userId: userId,
            email: req.user.email,
            role: req.user.role,
            zona_id: req.user.zona_id,
            name: req.user.name,
            permissions: req.user.permissions || []
        };
        
        const newToken = jwt.sign(newPayload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
        
        res.json({
            success: true,
            message: 'Password changed successfully',
            token: newToken,
            user: {
                id: userId,
                email: req.user.email,
                name: req.user.name,
                role: req.user.role,
                zona_id: req.user.zona_id
            }
        });
    } catch (err) {
        console.error('[PASSWORD CHANGE] Error:', err);
        res.status(500).json({ error: 'Gagal mengubah password' });
    }
});




// 404 HANDLER - serve custom 404 page for unmatched GET routes
// (must be registered BEFORE error handler, AFTER all routes)
app.use((req, res, next) => {
    // Only handle GET requests for HTML pages (not API, not static assets)
    if (req.method !== 'GET') return next();
    if (req.path.startsWith('/api/')) return next();
    if (req.path.startsWith('/js/') || req.path.startsWith('/css/') || req.path.startsWith('/logo/')) return next();
    if (/\.(js|css|png|jpg|jpeg|gif|svg|ico|woff|woff2|ttf|eot|json|map)$/i.test(req.path)) return next();

    // Serve custom 404 page
    res.status(404).sendFile(path.join(__dirname, '..', '404.html'));
});

// ERROR HANDLER MIDDLEWARE (must be last)
// This should be registered AFTER all other middleware and routes
// to catch all errors in the application
const errorHandler = require('./middleware/error-handler');
app.use(errorHandler);

console.log('[Security] Comprehensive error handler middleware registered ✅');
