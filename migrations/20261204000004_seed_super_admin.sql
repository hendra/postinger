-- Postinger.id Super Admin Seed
-- Run this AFTER users table has users (via signups)
-- Update an existing user to super admin role

-- ============================================
-- METHOD 1: SQL Editor (Recommended)
-- ============================================
-- First, find your user's id from supabase.auth.users or from your application
-- Then run the following SQL:

UPDATE public.profiles 
SET role = 'admin' 
WHERE email = 'admin@postinger.id';

-- ============================================
-- METHOD 2: Using Supabase CLI (scripts/seed-super-admin.ts)
-- ============================================
-- 1. Sign up with the admin email via the website first
-- 2. Set environment variables
-- 3. Run: npx tsx scripts/seed-super-admin.ts
-- ============================================

-- ============================================
-- METHOD 3: Direct insert (if user doesn't exist yet)
-- ============================================
-- Insert a new admin profile with generated UUID
INSERT INTO public.profiles (id, email, role, full_name, created_at, updated_at)
VALUES (
  'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
  'admin@postinger.id',
  'admin',
  'Super Admin',
  now(),
  now()
)
ON CONFLICT (id) DO UPDATE SET role = 'admin'
ON CONFLICT (email) DO UPDATE SET role = 'admin';

-- Note: You must also have the user created in supabase.auth.users
-- The recommended way is to use METHOD 1 or METHOD 2