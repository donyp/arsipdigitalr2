const MODERATOR_EQUIVALENT_ROLES = [
    'moderator',
    'developer',
    'admin_anka',
    'it_support',
    'marketing'
];

const ADMIN_AND_MODERATOR_ROLES = ['super_admin', ...MODERATOR_EQUIVALENT_ROLES];
const ALL_VALID_ROLES = [...ADMIN_AND_MODERATOR_ROLES, 'admin_zona'];

function normalizeRole(role) {
    return String(role || '').trim().toLowerCase();
}

function isDeveloperOnly(role) {
    const r = normalizeRole(role);
    return r === 'developer' || r === 'moderator';
}

function isModeratorEquivalent(role) {
    return MODERATOR_EQUIVALENT_ROLES.includes(normalizeRole(role));
}

function isAdminOrModerator(role) {
    const r = normalizeRole(role);
    return r === 'super_admin' || MODERATOR_EQUIVALENT_ROLES.includes(r);
}

function expandAllowedRoles(allowedRoles) {
    const set = new Set();
    (allowedRoles || []).forEach((r) => {
        const key = normalizeRole(r);
        if (key === 'moderator') {
            MODERATOR_EQUIVALENT_ROLES.forEach((mr) => set.add(mr));
        } else if (key) {
            set.add(key);
        }
    });
    return Array.from(set);
}

module.exports = {
    MODERATOR_EQUIVALENT_ROLES,
    ADMIN_AND_MODERATOR_ROLES,
    ALL_VALID_ROLES,
    normalizeRole,
    isDeveloperOnly,
    isModeratorEquivalent,
    isAdminOrModerator,
    expandAllowedRoles
};
