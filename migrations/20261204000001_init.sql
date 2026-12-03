-- Postinger.id Supabase (PostgreSQL) migrations

CREATE TABLE IF NOT EXISTS public.signups (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  source TEXT DEFAULT 'landing',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  avatar_url TEXT,
  provider TEXT DEFAULT 'email',
  google_id TEXT UNIQUE,
  password_hash TEXT,
  plan TEXT DEFAULT 'starter',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.uploads (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES public.users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  filename TEXT,
  content_type TEXT,
  size BIGINT,
  public_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Indexes (Note: email columns already get automatic unique indexes from UNIQUE)
CREATE INDEX IF NOT EXISTS idx_uploads_user_id ON public.uploads(user_id);

-- Enable Row Level Security (Supabase best practice)
ALTER TABLE public.signups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.uploads ENABLE ROW LEVEL SECURITY;
