-- Update users_role_check constraint to support Developer, Admin ANKA, IT Support, Marketing
-- (while keeping 'moderator' for backwards compatibility with existing accounts)
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (
    role IN ('super_admin', 'moderator', 'developer', 'admin_anka', 'it_support', 'marketing', 'admin_zona')
);
