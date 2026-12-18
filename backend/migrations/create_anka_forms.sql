-- ANKA Form (Google Forms-style) tables for Supabase
CREATE TABLE IF NOT EXISTS public.anka_forms (
    id TEXT PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    theme_color TEXT DEFAULT '#6366f1',
    is_published BOOLEAN DEFAULT TRUE,
    close_at TIMESTAMPTZ,
    max_responses INTEGER,
    require_login BOOLEAN DEFAULT FALSE,
    collect_name BOOLEAN DEFAULT TRUE,
    confirmation_message TEXT DEFAULT 'Terima kasih, tanggapan Anda telah tercatat.',
    fields JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by TEXT,
    created_by_name TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.anka_form_responses (
    id TEXT PRIMARY KEY,
    form_id TEXT NOT NULL REFERENCES public.anka_forms(id) ON DELETE CASCADE,
    respondent_name TEXT DEFAULT 'Anonim',
    respondent_user_id TEXT,
    answers JSONB NOT NULL DEFAULT '{}'::jsonb,
    submitted_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_anka_forms_slug ON public.anka_forms(slug);
CREATE INDEX IF NOT EXISTS idx_anka_form_responses_form_id ON public.anka_form_responses(form_id);
