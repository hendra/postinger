import { createRequire } from 'node:module';
import {
  assertAllowedSeedEnv,
  buildDemoSeedData,
  parseDemoSeedConfig,
  type DemoSeedConfig,
  type DemoSeedSummary,
} from './seed-demo-lib';

type DemoAdminClient = {
  from: (table: string) => { upsert: (values: unknown, options?: { onConflict?: string }) => Promise<{ error: unknown }> };
  auth: {
    admin: {
      createUser: (args: any) => Promise<{ data: { user?: { id?: string } | null }; error: { message?: string } | null }>;
      listUsers: (args: any) => Promise<{ data: { users: Array<{ id: string; email?: string }> }; error: unknown }>;
    };
  };
};

function loadCreateClient(): (url: string, key: string, options?: any) => DemoAdminClient {
  const require = createRequire(new URL('../packages/db/package.json', import.meta.url));
  const mod = require('@supabase/supabase-js') as { createClient: (url: string, key: string, options?: any) => DemoAdminClient };
  return mod.createClient;
}

async function getOrCreateDemoUser(supabase: DemoAdminClient, email: string, password: string): Promise<string> {
  const { data: created, error: createError } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: 'Demo Creator', role: 'user' },
  });

  if (!createError) {
    const id = created.user?.id;
    if (!id) throw new Error('Demo user creation returned no user id.');
    return id;
  }

  const msg = (createError.message || '').toLowerCase();
  const alreadyExists = msg.includes('already') || msg.includes('exists') || msg.includes('registered');
  if (!alreadyExists) throw createError;

  let page = 1;
  const perPage = 200;
  for (;;) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    const found = data.users.find((u) => (u.email || '').toLowerCase() === email.toLowerCase());
    if (found) return found.id;
    if (data.users.length < perPage) break;
    page += 1;
  }

  throw new Error(`Demo user exists but could not be found by email: ${email}`);
}

export async function seedDemoWorkspace(config: DemoSeedConfig): Promise<DemoSeedSummary> {
  assertAllowedSeedEnv(config.seedEnv);
  const createClient = loadCreateClient();
  const supabase = createClient(config.supabaseUrl, config.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return seedDemoWorkspaceWithClient(config, supabase);
}

export async function seedDemoWorkspaceWithClient(config: DemoSeedConfig, supabase: DemoAdminClient): Promise<DemoSeedSummary> {
  assertAllowedSeedEnv(config.seedEnv);
  const userId = await getOrCreateDemoUser(supabase, config.demoEmail, config.demoPassword);
  const data = buildDemoSeedData(userId, config.demoEmail);

  const { error: profileError } = await supabase.from('profiles').upsert(data.profile, { onConflict: 'id' });
  if (profileError) throw profileError;

  const { error: accountsError } = await supabase.from('social_accounts').upsert(data.accounts, { onConflict: 'id' });
  if (accountsError) throw accountsError;

  const { error: postsError } = await supabase.from('posts').upsert(data.posts, { onConflict: 'id' });
  if (postsError) throw postsError;

  const { error: targetsError } = await supabase.from('post_targets').upsert(data.targets, { onConflict: 'id' });
  if (targetsError) throw targetsError;

  const { error: templatesError } = await supabase.from('caption_templates').upsert(data.templates, { onConflict: 'id' });
  if (templatesError) throw templatesError;

  return {
    userId,
    email: config.demoEmail,
    accounts: data.accounts.length,
    posts: data.posts.length,
    targets: data.targets.length,
    templates: data.templates.length,
  };
}

function isDirectExecution(metaUrl: string, argv1: string | undefined): boolean {
  if (!argv1) return false;
  return metaUrl === `file://${argv1}` || metaUrl.endsWith(argv1);
}

async function main(): Promise<void> {
  const config = parseDemoSeedConfig(process.env);
  const summary = await seedDemoWorkspace(config);
  // Never print secrets/passwords/tokens.
  console.log('Demo workspace seed completed.');
  console.log(`  env: ${config.seedEnv}`);
  console.log(`  email: ${summary.email}`);
  console.log(`  user_id: ${summary.userId}`);
  console.log(`  social_accounts: ${summary.accounts}`);
  console.log(`  posts: ${summary.posts}`);
  console.log(`  post_targets: ${summary.targets}`);
  console.log(`  caption_templates: ${summary.templates}`);
}

if (isDirectExecution(import.meta.url, process.argv[1])) {
  main().catch((err) => {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error(`Demo seed failed: ${message}`);
    process.exit(1);
  });
}
