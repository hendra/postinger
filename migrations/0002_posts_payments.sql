-- Posts + Payments
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  title TEXT,
  caption TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'instagram',
  scheduled_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled',
  media_url TEXT,
  hashtags TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  published_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_posts_user ON posts(user_id);
CREATE INDEX IF NOT EXISTS idx_posts_scheduled ON posts(scheduled_at);
CREATE INDEX IF NOT EXISTS idx_posts_status ON posts(status);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  email TEXT NOT NULL,
  plan TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'midtrans',
  order_id TEXT NOT NULL UNIQUE,
  external_id TEXT,
  amount INTEGER NOT NULL,
  currency TEXT DEFAULT 'IDR',
  status TEXT NOT NULL DEFAULT 'pending',
  snap_token TEXT,
  invoice_url TEXT,
  paid_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE,
  plan TEXT NOT NULL DEFAULT 'starter',
  status TEXT NOT NULL DEFAULT 'active',
  current_period_end TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Seed demo posts for dashboard preview (user_id = demo)
INSERT OR IGNORE INTO posts (id, user_id, title, caption, platform, scheduled_at, status) VALUES
('demo-1','demo','Reels Kopi','3 cara ngopi biar nggak ngantuk pas kerja — nomor 2 paling ngaruh!','instagram','2026-12-05T09:00:00','scheduled'),
('demo-2','demo','TikTok Hook','POV: kamu baru sadar kontenmu bisa autopilot','tiktok','2026-12-05T12:30:00','scheduled'),
('demo-3','demo','Shorts','Tutorial 60 detik: jadwalkan 30 konten dalam 1 hari','youtube','2026-12-05T19:00:00','scheduled'),
('demo-4','demo','Carousel','5 hook yang bikin orang stop scroll','instagram','2026-12-06T19:00:00','scheduled'),
('demo-5','demo','FB Post','Promo akhir tahun — bundle Pro 2 bulan gratis','facebook','2026-12-04T15:00:00','published');
