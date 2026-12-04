/**
 * Script to seed a super admin user for Postinger.id
 * 
 * Usage:
 *   1. Sign up with the admin email via the website first
 *   2. Run this script to set the user as admin:
 *      npx tsx scripts/seed-super-admin.ts
 * 
 * Or run the SQL directly in Supabase SQL editor after creating the user.
 */

import { createClient } from '@supabase/supabase-js';

// Configuration - replace with your actual values
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://your-project.supabase.co';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'your-service-role-key';
const ADMIN_EMAIL = 'admin@postinger.id';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'change-me-immediately';

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

async function createSuperAdmin() {
  console.log('Creating super admin user...\n');

  try {
    // First, create the user in auth
    const { data: authUser, error: authError } = await supabase.auth.admin.createUser({
      email: ADMIN_EMAIL,
      password: ADMIN_PASSWORD,
      email_confirm: true,
      user_metadata: {
        full_name: 'Super Admin',
        role: 'admin'
      }
    });

    if (authError && !authError.message.includes('User already registered')) {
      throw authError;
    }

    const userId = authUser?.user?.id;
    if (!userId) {
      throw new Error('Failed to get user ID');
    }

    console.log(`✓ Auth user created/found: ${userId}`);

    // Now create/update the profile
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .upsert({
        id: userId,
        email: ADMIN_EMAIL,
        full_name: 'Super Admin',
        role: 'admin',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      })
      .select()
      .single();

    if (profileError) throw profileError;

    console.log('✓ Profile created/updated:', profile);
    console.log('\n✅ Super admin user created successfully!');
    console.log(`   Email: ${ADMIN_EMAIL}`);
    console.log(`   Password: ${ADMIN_PASSWORD}`);
    console.log('\n⚠️  IMPORTANT: Change the password immediately after first login!');

  } catch (error) {
    console.error('❌ Error creating super admin:', error);
    process.exit(1);
  }
}

// Run if executed directly
if (import.meta.url === `file://${process.argv[1]}` || typeof require !== 'undefined') {
  createSuperAdmin();
}