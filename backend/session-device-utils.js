/**
 * Helper parsing User-Agent, ekstraksi IP klien, dan deteksi perangkat baru
 * untuk manajemen sesi per user.
 */

function extractClientIpFromReq(req) {
    if (!req || !req.headers) return 'Unknown';
    const cfIp = req.headers['cf-connecting-ip'];
    if (cfIp) return String(cfIp).trim();
    const xff = req.headers['x-forwarded-for'];
    if (xff) return String(xff).split(',')[0].trim();
    const realIp = req.headers['x-real-ip'];
    if (realIp) return String(realIp).trim();
    return req.ip || req.connection?.remoteAddress || 'Unknown';
}

function parseUserAgentInfo(uaRaw) {
    const ua = String(uaRaw || '');
    const lower = ua.toLowerCase();

    // Deteksi OS
    let os = 'OS Tidak Diketahui';
    let osFamily = 'unknown';
    if (/windows nt 10\.0/i.test(ua)) {
        os = 'Windows 10/11';
        osFamily = 'windows';
    } else if (/windows nt/i.test(ua)) {
        os = 'Windows';
        osFamily = 'windows';
    } else if (/android\s*([\d.]+)?/i.test(ua)) {
        const m = ua.match(/android\s*([\d.]+)/i);
        os = m ? `Android ${m[1]}` : 'Android';
        osFamily = 'android';
    } else if (/iphone|ipad|ipod/i.test(ua)) {
        const m = ua.match(/os\s([\d_]+)/i);
        const ver = m ? m[1].replace(/_/g, '.') : '';
        os = /ipad/i.test(ua) ? `iPadOS ${ver}`.trim() : `iOS ${ver}`.trim();
        osFamily = 'ios';
    } else if (/mac os x/i.test(ua)) {
        os = 'macOS';
        osFamily = 'macos';
    } else if (/linux/i.test(ua)) {
        os = 'Linux';
        osFamily = 'linux';
    }

    // Deteksi tipe perangkat
    let deviceType = 'Desktop';
    if (/ipad|tablet|playbook|silk/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua))) {
        deviceType = 'Tablet';
    } else if (/mobile|iphone|ipod|android.*mobile|windows phone/i.test(ua)) {
        deviceType = 'Mobile';
    }

    // Deteksi browser
    let browser = 'Browser Lainnya';
    let browserFamily = 'other';
    if (/edg\/([\d.]+)/i.test(ua)) {
        const m = ua.match(/edg\/([\d.]+)/i);
        browser = `Edge ${m[1].split('.')[0]}`;
        browserFamily = 'edge';
    } else if (/opr\/([\d.]+)|opera/i.test(ua)) {
        const m = ua.match(/opr\/([\d.]+)/i);
        browser = m ? `Opera ${m[1].split('.')[0]}` : 'Opera';
        browserFamily = 'opera';
    } else if (/chrome\/([\d.]+)/i.test(ua) && !/edg|opr/i.test(lower)) {
        const m = ua.match(/chrome\/([\d.]+)/i);
        browser = `Chrome ${m[1].split('.')[0]}`;
        browserFamily = 'chrome';
    } else if (/firefox\/([\d.]+)/i.test(ua)) {
        const m = ua.match(/firefox\/([\d.]+)/i);
        browser = `Firefox ${m[1].split('.')[0]}`;
        browserFamily = 'firefox';
    } else if (/safari\/([\d.]+)/i.test(ua) && !/chrome|crios|android/i.test(lower)) {
        const m = ua.match(/version\/([\d.]+)/i);
        browser = m ? `Safari ${m[1].split('.')[0]}` : 'Safari';
        browserFamily = 'safari';
    }

    return {
        browser,
        browserFamily,
        os,
        osFamily,
        deviceType,
        deviceSignature: `${browserFamily}|${osFamily}|${deviceType}`
    };
}

module.exports = {
    extractClientIpFromReq,
    parseUserAgentInfo
};
