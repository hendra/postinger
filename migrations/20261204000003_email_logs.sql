-- Email logs + admin audit (Supabase / PostgreSQL)

CREATE TABLE IF NOT EXISTS public.email_logs (
  id TEXT PRIMARY KEY,
  to_email TEXT NOT NULL,
  template TEXT NOT NULL,
  subject TEXT,
  status TEXT DEFAULT 'sent',
  resend_id TEXT,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_to ON public.email_logs(to_email);

-- Enable Row Level Security (keeps email logs private from public anon API)
ALTER TABLE public.email_logs ENABLE ROW LEVEL SECURITY;
