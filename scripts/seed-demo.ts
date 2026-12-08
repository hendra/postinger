import { createClient } from '../packages/db/node_modules/@supabase/supabase-js';
import {
  assertAllowedSeedEnv,
  buildDemoSeedData,
  DEMO_WORKSPACE_ID,
  parseDemoSeedConfig,
  type DemoSeedConfig,
  type DemoSeedSummary,
} from './seed-demo-lib';

type DemoAdminClient = {
  from: (table: string) => any;
  auth: {
    admin: {
      createUser: (args: any) => Promise<{ data: { user?: { id?: string } | null }; error: { message?: string } | null }>;
      listUsers: (args: any) => Promise<{ data: { users: Array<{ id: string; email?: string }> }; error: unknown }>;
    };
  };
};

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

async function resolveDemoWorkspaceId(supabase: DemoAdminClient, userId: string): Promise<string> {
  const { data, error } = await supabase
    .from('workspaces')
    .select('id')
    .eq('owner_user_id', userId)
    .eq('is_personal', true)
    .maybeSingle();

  if (error) throw error;
  return (data?.id as string | undefined) || DEMO_WORKSPACE_ID;
}

export async function seedDemoWorkspace(config: DemoSeedConfig): Promise<DemoSeedSummary> {
  assertAllowedSeedEnv(config.seedEnv);
  const supabase = createClient(config.supabaseUrl, config.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  }) as unknown as DemoAdminClient;
  return seedDemoWorkspaceWithClient(config, supabase);
}

export async function seedDemoWorkspaceWithClient(config: DemoSeedConfig, supabase: DemoAdminClient): Promise<DemoSeedSummary> {
  assertAllowedSeedEnv(config.seedEnv);
  const userId = await getOrCreateDemoUser(supabase, config.demoEmail, config.demoPassword);
  const workspaceId = await resolveDemoWorkspaceId(supabase, userId);
  const data = buildDemoSeedData(userId, config.demoEmail, workspaceId);

  const { error: workspaceError } = await supabase.from('workspaces').upsert(data.workspace, { onConflict: 'id' });
  if (workspaceError) throw workspaceError;

  const { error: memberError } = await supabase
    .from('workspace_members')
    .upsert({ workspace_id: workspaceId, user_id: userId, role: 'owner', status: 'active' }, { onConflict: 'workspace_id,user_id' });
  if (memberError) throw memberError;

  const { error: profileError } = await supabase.from('profiles').upsert(data.profile, { onConflict: 'id' });
  if (profileError) throw profileError;

  const { error: accountsError } = await supabase.from('social_accounts').upsert(data.accounts, { onConflict: 'id' });
  if (accountsError) throw accountsError;

  const { error: postsError } = await supabase.from('posts').upsert(data.posts, { onConflict: 'id' });
  if (postsError) throw postsError;

  const { error: targetsError } = await supabase.from('post_targets').upsert(data.targets, { onConflict: 'id' });
  if (targetsError) throw targetsError;

  const { error: analyticsError } = await supabase.from('post_target_analytics').upsert(data.analytics, { onConflict: 'post_target_id' });
  if (analyticsError) throw analyticsError;

  const { error: templatesError } = await supabase.from('caption_templates').upsert(data.templates, { onConflict: 'id' });
  if (templatesError) throw templatesError;

  return {
    userId,
    workspaceId,
    email: config.demoEmail,
    accounts: data.accounts.length,
    posts: data.posts.length,
    targets: data.targets.length,
    analytics: data.analytics.length,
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
  console.log(`  workspace_id: ${summary.workspaceId}`);
  console.log(`  social_accounts: ${summary.accounts}`);
  console.log(`  posts: ${summary.posts}`);
  console.log(`  post_targets: ${summary.targets}`);
  console.log(`  post_target_analytics: ${summary.analytics}`);
  console.log(`  caption_templates: ${summary.templates}`);
}

if (isDirectExecution(import.meta.url, process.argv[1])) {
  main().catch((err) => {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error(`Demo seed failed: ${message}`);
    process.exit(1);
  });
}
