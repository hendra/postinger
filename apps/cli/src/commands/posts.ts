import { readFile } from 'node:fs/promises';
import { parseArgs, type ParseArgsConfig } from 'node:util';
import {
  ApprovePostSchema,
  RejectPostSchema,
  RestCreatePostSchema,
  RestUpdatePostSchema,
  SubmitForApprovalSchema,
} from '@jadwaloka/shared';
import { CliError, JadwalokaClient, type CreatePostRequest, type FetchFn } from '../client';
import { getConfigPath, resolveAuth } from '../config';
import { confirmPrompt, printError, printResult, printTable } from '../output';
import { EXIT_CODES, type FieldError, type GlobalOptions } from '../types';

export interface PostsCommandDeps {
  configPath?: string;
  env?: Record<string, string | undefined>;
  fetchFn?: FetchFn;
  confirm?: (message: string) => Promise<boolean>;
}

const POSTS_HELP = `Usage: jadwaloka posts <command> [options]

Commands:
  list              List posts in the workspace
  get <id>          Get details for a post
  create            Create a draft, scheduled, or immediate post
  update <id>       Update a draft or scheduled post caption or schedule
  submit <id>       Submit a draft post for approval
  withdraw <id>     Withdraw a pending approval post back to draft
  approve <id>      Approve and schedule or publish a pending post
  reject <id>       Reject a pending post back to draft
  publish <id>      Publish a scheduled post immediately
  delete <id>       Cancel/delete a post

List Options:
  --status <status> Filter by status (draft, pending_approval, scheduled, processing, published, partial_failed, failed, cancelled)
  --from <iso>      Filter posts scheduled at or after ISO-8601 timestamp
  --to <iso>        Filter posts scheduled at or before ISO-8601 timestamp
  --limit <n>       Maximum number of posts to return (1-50)
  --cursor <cursor> Pagination cursor from a previous response

Create Options:
  --account <id>               Target social account UUID (repeatable; optional with --draft)
  --caption <text>             Post caption text
  --caption-file <path>        Read post caption from a UTF-8 text file
  --media <id>                 Media asset UUID to attach (repeatable, up to 10 for carousel)
  --schedule <iso8601>         Schedule publish timestamp (ISO-8601 with timezone offset)
  --now                        Publish immediately
  --draft                      Create as draft (accounts, media, and schedule optional)
  --platform-options <json|@file>  JSON object or @path/to/file.json of platform options
  --youtube-title <title>      YouTube video title shorthand
  --tiktok-privacy <level>     TikTok privacy level shorthand
  --tiktok-music-consent       Confirm TikTok music usage consent shorthand
  --pinterest-board <id>       Pinterest board ID shorthand
  --pinterest-link <url>       Pinterest destination HTTPS URL shorthand

Update Options:
  --caption <text>             Updated caption text
  --caption-file <path>        Read updated caption from a UTF-8 text file
  --schedule <iso8601>         Updated schedule timestamp (ISO-8601 with timezone offset)

Submit Options:
  --schedule <iso8601>         Optional target schedule timestamp (ISO-8601 with timezone offset)

Approve Options:
  --schedule <iso8601>         Schedule publish timestamp (ISO-8601 with timezone offset)
  --now                        Publish immediately upon approval

Reject Options:
  --reason <text>              Optional rejection reason (up to 500 characters)

Delete Options:
  -y, --yes                    Skip confirmation prompt

Global Options:
  --profile <name>             Profile name to use
  --api-url <url>              Override API base URL
  --json                       Output raw API JSON response
  -h, --help                   Show help`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface ValidationIssue {
  path: ReadonlyArray<string | number>;
  message: string;
}

function formatZodErrors(issues: ReadonlyArray<ValidationIssue>): {
  message: string;
  errors: FieldError[];
} {
  const errors: FieldError[] = issues.map((issue) => ({
    ...(issue.path.length > 0 ? { field: issue.path.join('.') } : {}),
    message: issue.message,
  }));
  return {
    message: issues[0]?.message ?? 'Invalid input',
    errors,
  };
}

interface SafeParseSchema<T> {
  safeParse(
    input: unknown
  ):
    | { success: true; data: T }
    | { success: false; error: { issues: ReadonlyArray<ValidationIssue> } };
}

function parseWithSchema<T>(schema: SafeParseSchema<T>, input: unknown): T {
  const validated = schema.safeParse(input);
  if (!validated.success) {
    const formatted = formatZodErrors(validated.error.issues);
    throw new CliError(formatted.message, {
      code: 'VALIDATION_ERROR',
      exitCode: EXIT_CODES.USAGE,
      errors: formatted.errors,
    });
  }
  return validated.data;
}

function parseLimitOption(rawLimit: string | undefined): number | undefined {
  if (rawLimit === undefined) {
    return undefined;
  }
  const trimmed = rawLimit.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new CliError(`Invalid --limit value "${rawLimit}". Expected an integer between 1 and 50.`, {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 50) {
    throw new CliError(`Invalid --limit value "${rawLimit}". Expected an integer between 1 and 50.`, {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }
  return parsed;
}

function parseFlags<T extends NonNullable<ParseArgsConfig['options']>>(
  args: string[],
  extraOptions: T
) {
  try {
    return parseArgs({
      args,
      options: {
        ...extraOptions,
        profile: { type: 'string' },
        'api-url': { type: 'string' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
      allowPositionals: true,
      strict: true,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid command arguments';
    throw new CliError(message, {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }
}

function requireSinglePositional(positionals: string[], label: string): string {
  if (positionals.length === 0 || !positionals[0]?.trim()) {
    throw new CliError(`Missing required ${label}.`, {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }
  if (positionals.length > 1) {
    throw new CliError(`Unexpected argument: ${positionals[1]}`, {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }
  return positionals[0];
}

function rejectPositionals(positionals: string[]): void {
  if (positionals.length > 0) {
    throw new CliError(`Unexpected argument: ${positionals[0]}`, {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }
}

async function resolveClient(
  opts: GlobalOptions,
  overrides: { profile?: string; apiUrl?: string },
  providedClient: JadwalokaClient | undefined,
  deps: PostsCommandDeps
): Promise<JadwalokaClient> {
  if (providedClient) {
    return providedClient;
  }

  const env = deps.env ?? process.env;
  const configPath = deps.configPath ?? getConfigPath(env);
  const effectiveOpts: GlobalOptions = {
    ...opts,
    ...(overrides.profile ? { profile: overrides.profile } : {}),
    ...(overrides.apiUrl ? { apiUrl: overrides.apiUrl } : {}),
  };

  const auth = await resolveAuth(effectiveOpts, env, configPath);
  if (!auth) {
    throw new CliError(
      'Not authenticated. Run "jadwaloka auth login" or set JADWALOKA_API_KEY.',
      {
        code: 'NOT_AUTHENTICATED',
        exitCode: EXIT_CODES.AUTH,
      }
    );
  }

  return new JadwalokaClient({
    auth,
    fetchFn: deps.fetchFn,
    configPath,
  });
}

async function readCaptionInput(
  caption: string | undefined,
  captionFile: string | undefined
): Promise<string | undefined> {
  if (caption !== undefined && captionFile !== undefined) {
    throw new CliError('Flags --caption and --caption-file are mutually exclusive.', {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  if (captionFile === undefined) {
    return caption;
  }

  try {
    return await readFile(captionFile, 'utf8');
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Unable to read file';
    throw new CliError(`Failed to read --caption-file "${captionFile}": ${detail}`, {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }
}

async function loadPlatformOptions(raw: string | undefined): Promise<Record<string, unknown>> {
  if (raw === undefined) {
    return {};
  }

  let jsonText = raw;
  if (raw.startsWith('@')) {
    const filePath = raw.slice(1).trim();
    if (!filePath) {
      throw new CliError('Missing file path after "@" in --platform-options.', {
        code: 'INVALID_USAGE',
        exitCode: EXIT_CODES.USAGE,
      });
    }
    try {
      jsonText = await readFile(filePath, 'utf8');
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Unable to read file';
      throw new CliError(`Failed to read --platform-options file "${filePath}": ${detail}`, {
        code: 'INVALID_USAGE',
        exitCode: EXIT_CODES.USAGE,
      });
    }
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new CliError('Invalid JSON in --platform-options.', {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  if (!isRecord(parsed)) {
    throw new CliError('--platform-options must be a JSON object.', {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  return { ...parsed };
}

function mergeShorthandPlatformOptions(
  base: Record<string, unknown>,
  shorthands: {
    youtubeTitle?: string;
    tiktokPrivacy?: string;
    tiktokMusicConsent?: boolean;
    pinterestBoard?: string;
    pinterestLink?: string;
  }
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...base };

  if (shorthands.youtubeTitle !== undefined) {
    const existing = isRecord(merged.youtube) ? merged.youtube : {};
    merged.youtube = {
      ...existing,
      title: shorthands.youtubeTitle,
    };
  }

  if (shorthands.tiktokPrivacy !== undefined || shorthands.tiktokMusicConsent !== undefined) {
    const existing = isRecord(merged.tiktok) ? merged.tiktok : {};
    merged.tiktok = {
      ...existing,
      ...(shorthands.tiktokPrivacy !== undefined
        ? { privacyLevel: shorthands.tiktokPrivacy }
        : {}),
      ...(shorthands.tiktokMusicConsent !== undefined
        ? { musicConsent: shorthands.tiktokMusicConsent }
        : {}),
    };
  }

  if (shorthands.pinterestBoard !== undefined || shorthands.pinterestLink !== undefined) {
    const existing = isRecord(merged.pinterest) ? merged.pinterest : {};
    merged.pinterest = {
      ...existing,
      ...(shorthands.pinterestBoard !== undefined ? { boardId: shorthands.pinterestBoard } : {}),
      ...(shorthands.pinterestLink !== undefined ? { link: shorthands.pinterestLink } : {}),
    };
  }

  return merged;
}

function truncateCaption(caption: string, maxLength = 48): string {
  const normalized = caption.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 3)}...`;
}

async function handleList(
  args: string[],
  opts: GlobalOptions,
  providedClient: JadwalokaClient | undefined,
  deps: PostsCommandDeps
): Promise<number> {
  const parsed = parseFlags(args, {
    status: { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    limit: { type: 'string' },
    cursor: { type: 'string' },
  });
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(POSTS_HELP);
    return EXIT_CODES.OK;
  }

  rejectPositionals(parsed.positionals);
  const limit = parseLimitOption(parsed.values.limit);
  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: parsed.values.profile, apiUrl: parsed.values['api-url'] },
    providedClient,
    deps
  );

  const response = await client.listPosts({
    ...(parsed.values.status !== undefined ? { status: parsed.values.status } : {}),
    ...(parsed.values.from !== undefined ? { from: parsed.values.from } : {}),
    ...(parsed.values.to !== undefined ? { to: parsed.values.to } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(parsed.values.cursor !== undefined ? { cursor: parsed.values.cursor } : {}),
  });

  printResult(
    response,
    () => {
      if (response.data.length === 0) {
        console.log('No posts found.');
        return;
      }

      printTable(
        ['ID', 'Status', 'Scheduled At', 'Targets', 'Caption'],
        response.data.map((post) => {
          const targets =
            post.post_targets && post.post_targets.length > 0
              ? post.post_targets.map((t) => t.platform).join(', ')
              : '-';
          return [
            post.id,
            post.status,
            post.scheduled_at ?? '-',
            targets,
            truncateCaption(post.caption),
          ];
        })
      );

      if (response.pagination.hasMore && response.pagination.nextCursor) {
        console.log(`\nNext cursor: ${response.pagination.nextCursor}`);
      }
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

async function handleGet(
  args: string[],
  opts: GlobalOptions,
  providedClient: JadwalokaClient | undefined,
  deps: PostsCommandDeps
): Promise<number> {
  const parsed = parseFlags(args, {});
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(POSTS_HELP);
    return EXIT_CODES.OK;
  }

  const id = requireSinglePositional(parsed.positionals, 'post ID');
  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: parsed.values.profile, apiUrl: parsed.values['api-url'] },
    providedClient,
    deps
  );

  const response = await client.getPost(id);

  printResult(
    response,
    () => {
      const post = response.post;
      console.log(`ID:           ${post.id}`);
      console.log(`Status:       ${post.status}`);
      console.log(`Scheduled At: ${post.scheduled_at ?? '-'}`);
      if (post.submitted_at) {
        console.log(`Submitted At: ${post.submitted_at}`);
      }
      if (post.reviewed_at) {
        console.log(`Reviewed At:  ${post.reviewed_at}`);
      }
      if (post.rejection_reason) {
        console.log(`Rejection:    ${post.rejection_reason}`);
      }
      console.log(`Created At:   ${post.created_at}`);
      if (post.updated_at) {
        console.log(`Updated At:   ${post.updated_at}`);
      }
      if (post.media_asset_ids && post.media_asset_ids.length > 0) {
        console.log(`Media Assets: ${post.media_asset_ids.join(', ')}`);
      }
      console.log(`Caption:      ${post.caption}`);

      if (post.post_targets && post.post_targets.length > 0) {
        console.log('\nTargets:');
        printTable(
          ['Target ID', 'Platform', 'Account', 'Status', 'External ID', 'Error'],
          post.post_targets.map((target) => [
            target.id,
            target.platform,
            target.social_accounts?.account_name ?? target.social_account_id,
            target.status,
            target.external_post_id ?? '-',
            target.last_error ?? '-',
          ])
        );
      }
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

async function handleCreate(
  args: string[],
  opts: GlobalOptions,
  providedClient: JadwalokaClient | undefined,
  deps: PostsCommandDeps
): Promise<number> {
  const parsed = parseFlags(args, {
    account: { type: 'string', multiple: true },
    caption: { type: 'string' },
    'caption-file': { type: 'string' },
    media: { type: 'string', multiple: true },
    schedule: { type: 'string' },
    now: { type: 'boolean' },
    draft: { type: 'boolean' },
    'platform-options': { type: 'string' },
    'youtube-title': { type: 'string' },
    'tiktok-privacy': { type: 'string' },
    'tiktok-music-consent': { type: 'boolean' },
    'pinterest-board': { type: 'string' },
    'pinterest-link': { type: 'string' },
  });
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(POSTS_HELP);
    return EXIT_CODES.OK;
  }

  rejectPositionals(parsed.positionals);

  const hasNow = Boolean(parsed.values.now);
  const hasSchedule = parsed.values.schedule !== undefined;
  const hasDraft = Boolean(parsed.values.draft);
  if ((hasNow && hasSchedule) || (hasNow && hasDraft) || (hasSchedule && hasDraft)) {
    throw new CliError('Flags --now, --schedule, and --draft are mutually exclusive.', {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  const caption = await readCaptionInput(parsed.values.caption, parsed.values['caption-file']);
  const basePlatformOptions = await loadPlatformOptions(parsed.values['platform-options']);
  const platformOptions = mergeShorthandPlatformOptions(basePlatformOptions, {
    youtubeTitle: parsed.values['youtube-title'],
    tiktokPrivacy: parsed.values['tiktok-privacy'],
    tiktokMusicConsent: parsed.values['tiktok-music-consent'],
    pinterestBoard: parsed.values['pinterest-board'],
    pinterestLink: parsed.values['pinterest-link'],
  });

  const candidate = {
    caption: caption ?? '',
    ...(hasSchedule ? { scheduledAt: parsed.values.schedule } : {}),
    targetAccountIds: parsed.values.account ?? [],
    mediaAssetIds: parsed.values.media ?? [],
    platformOptions,
    publishNow: hasNow,
    ...(hasDraft ? { status: 'draft' as const } : {}),
  };

  const validatedData = parseWithSchema(RestCreatePostSchema, candidate);

  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: parsed.values.profile, apiUrl: parsed.values['api-url'] },
    providedClient,
    deps
  );

  const requestBody: CreatePostRequest = {
    caption: validatedData.caption,
    targetAccountIds: validatedData.targetAccountIds,
    mediaAssetIds: validatedData.mediaAssetIds,
    platformOptions: validatedData.platformOptions,
    publishNow: validatedData.publishNow,
    ...(validatedData.scheduledAt !== undefined ? { scheduledAt: validatedData.scheduledAt } : {}),
    ...(validatedData.status !== undefined ? { status: validatedData.status } : {}),
  };

  const response = await client.createPost(requestBody);

  printResult(
    response,
    () => {
      console.log(`Created post: ${response.post.id}`);
      console.log(`Status:       ${response.post.status}`);
      console.log(`Dispatch:     ${response.dispatch}`);
      console.log(`Scheduled At: ${response.post.scheduled_at ?? '-'}`);
      console.log(`Targets:      ${response.targets.length}`);
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

async function handleUpdate(
  args: string[],
  opts: GlobalOptions,
  providedClient: JadwalokaClient | undefined,
  deps: PostsCommandDeps
): Promise<number> {
  const parsed = parseFlags(args, {
    caption: { type: 'string' },
    'caption-file': { type: 'string' },
    schedule: { type: 'string' },
  });
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(POSTS_HELP);
    return EXIT_CODES.OK;
  }

  const id = requireSinglePositional(parsed.positionals, 'post ID');
  const caption = await readCaptionInput(parsed.values.caption, parsed.values['caption-file']);

  const candidate = {
    ...(caption !== undefined ? { caption } : {}),
    ...(parsed.values.schedule !== undefined ? { scheduledAt: parsed.values.schedule } : {}),
  };

  const validatedData = parseWithSchema(RestUpdatePostSchema, candidate);

  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: parsed.values.profile, apiUrl: parsed.values['api-url'] },
    providedClient,
    deps
  );

  const response = await client.updatePost(id, validatedData);

  printResult(
    response,
    () => {
      console.log(`Updated post: ${response.post.id}`);
      console.log(`Status:       ${response.post.status}`);
      console.log(`Scheduled At: ${response.post.scheduled_at ?? '-'}`);
      console.log(`Caption:      ${response.post.caption}`);
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

async function handleSubmit(
  args: string[],
  opts: GlobalOptions,
  providedClient: JadwalokaClient | undefined,
  deps: PostsCommandDeps
): Promise<number> {
  const parsed = parseFlags(args, {
    schedule: { type: 'string' },
  });
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(POSTS_HELP);
    return EXIT_CODES.OK;
  }

  const id = requireSinglePositional(parsed.positionals, 'post ID');
  const candidate = {
    ...(parsed.values.schedule !== undefined ? { scheduledAt: parsed.values.schedule } : {}),
  };

  const validatedData = parseWithSchema(SubmitForApprovalSchema, candidate);

  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: parsed.values.profile, apiUrl: parsed.values['api-url'] },
    providedClient,
    deps
  );

  const response = await client.submitPost(
    id,
    validatedData.scheduledAt !== undefined ? { scheduledAt: validatedData.scheduledAt } : undefined
  );

  printResult(
    response,
    () => {
      console.log(`Submitted post: ${response.post.id}`);
      console.log(`Status:         ${response.post.status}`);
      console.log(`Scheduled At:   ${response.post.scheduled_at ?? '-'}`);
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

async function handleWithdraw(
  args: string[],
  opts: GlobalOptions,
  providedClient: JadwalokaClient | undefined,
  deps: PostsCommandDeps
): Promise<number> {
  const parsed = parseFlags(args, {});
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(POSTS_HELP);
    return EXIT_CODES.OK;
  }

  const id = requireSinglePositional(parsed.positionals, 'post ID');
  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: parsed.values.profile, apiUrl: parsed.values['api-url'] },
    providedClient,
    deps
  );

  const response = await client.withdrawPost(id);

  printResult(
    response,
    () => {
      console.log(`Withdrew post: ${response.post.id}`);
      console.log(`Status:        ${response.post.status}`);
      console.log(`Scheduled At:  ${response.post.scheduled_at ?? '-'}`);
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

async function handleApprove(
  args: string[],
  opts: GlobalOptions,
  providedClient: JadwalokaClient | undefined,
  deps: PostsCommandDeps
): Promise<number> {
  const parsed = parseFlags(args, {
    schedule: { type: 'string' },
    now: { type: 'boolean' },
  });
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(POSTS_HELP);
    return EXIT_CODES.OK;
  }

  const id = requireSinglePositional(parsed.positionals, 'post ID');
  const hasNow = Boolean(parsed.values.now);
  const hasSchedule = parsed.values.schedule !== undefined;
  if (hasNow && hasSchedule) {
    throw new CliError('Flags --now and --schedule are mutually exclusive.', {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  const candidate = {
    ...(hasSchedule ? { scheduledAt: parsed.values.schedule } : {}),
    ...(hasNow ? { publishNow: true } : {}),
  };

  parseWithSchema(ApprovePostSchema, candidate);

  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: parsed.values.profile, apiUrl: parsed.values['api-url'] },
    providedClient,
    deps
  );

  const response = await client.approvePost(
    id,
    Object.keys(candidate).length > 0 ? candidate : undefined
  );

  printResult(
    response,
    () => {
      console.log(`Approved post: ${response.post.id}`);
      console.log(`Status:        ${response.post.status}`);
      console.log(`Dispatch:      ${response.dispatch}`);
      console.log(`Scheduled At:  ${response.post.scheduled_at ?? '-'}`);
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

async function handleReject(
  args: string[],
  opts: GlobalOptions,
  providedClient: JadwalokaClient | undefined,
  deps: PostsCommandDeps
): Promise<number> {
  const parsed = parseFlags(args, {
    reason: { type: 'string' },
  });
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(POSTS_HELP);
    return EXIT_CODES.OK;
  }

  const id = requireSinglePositional(parsed.positionals, 'post ID');
  const candidate = {
    ...(parsed.values.reason !== undefined ? { reason: parsed.values.reason } : {}),
  };

  const validatedData = parseWithSchema(RejectPostSchema, candidate);

  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: parsed.values.profile, apiUrl: parsed.values['api-url'] },
    providedClient,
    deps
  );

  const response = await client.rejectPost(
    id,
    validatedData.reason !== undefined ? { reason: validatedData.reason } : undefined
  );

  printResult(
    response,
    () => {
      console.log(`Rejected post: ${response.post.id}`);
      console.log(`Status:        ${response.post.status}`);
      if (response.post.rejection_reason) {
        console.log(`Reason:        ${response.post.rejection_reason}`);
      }
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

async function handlePublish(
  args: string[],
  opts: GlobalOptions,
  providedClient: JadwalokaClient | undefined,
  deps: PostsCommandDeps
): Promise<number> {
  const parsed = parseFlags(args, {});
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(POSTS_HELP);
    return EXIT_CODES.OK;
  }

  const id = requireSinglePositional(parsed.positionals, 'post ID');
  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: parsed.values.profile, apiUrl: parsed.values['api-url'] },
    providedClient,
    deps
  );

  const response = await client.publishPost(id);

  printResult(
    response,
    () => {
      console.log(`Published post: ${response.post.id}`);
      console.log(`Status:         ${response.post.status}`);
      console.log(`Dispatch:       ${response.dispatch}`);
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

async function handleDelete(
  args: string[],
  opts: GlobalOptions,
  providedClient: JadwalokaClient | undefined,
  deps: PostsCommandDeps
): Promise<number> {
  const parsed = parseFlags(args, {
    yes: { type: 'boolean', short: 'y' },
  });
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(POSTS_HELP);
    return EXIT_CODES.OK;
  }

  const id = requireSinglePositional(parsed.positionals, 'post ID');
  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: parsed.values.profile, apiUrl: parsed.values['api-url'] },
    providedClient,
    deps
  );

  if (!parsed.values.yes && !jsonMode) {
    const confirmFn = deps.confirm ?? confirmPrompt;
    const confirmed = await confirmFn(`Delete post ${id}?`);
    if (!confirmed) {
      console.error('Cancelled.');
      return EXIT_CODES.OK;
    }
  }

  const response = await client.deletePost(id);

  printResult(
    response,
    () => {
      console.log(`Deleted post ${response.id} (status: ${response.status}).`);
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

export async function runPostsCommand(
  args: string[],
  opts: GlobalOptions,
  client?: JadwalokaClient,
  deps: PostsCommandDeps = {}
): Promise<number> {
  const jsonMode = opts.json || args.includes('--json');

  try {
    const [subcommand, ...rest] = args;
    if (!subcommand || subcommand === '--help' || subcommand === '-h') {
      if (subcommand === '--help' || subcommand === '-h') {
        console.log(POSTS_HELP);
        return EXIT_CODES.OK;
      }
      throw new CliError(
        'Missing posts subcommand. Expected: list, get, create, update, submit, withdraw, approve, reject, publish, or delete.',
        {
          code: 'INVALID_USAGE',
          exitCode: EXIT_CODES.USAGE,
        }
      );
    }

    switch (subcommand) {
      case 'list':
        return await handleList(rest, opts, client, deps);
      case 'get':
        return await handleGet(rest, opts, client, deps);
      case 'create':
        return await handleCreate(rest, opts, client, deps);
      case 'update':
        return await handleUpdate(rest, opts, client, deps);
      case 'submit':
        return await handleSubmit(rest, opts, client, deps);
      case 'withdraw':
        return await handleWithdraw(rest, opts, client, deps);
      case 'approve':
        return await handleApprove(rest, opts, client, deps);
      case 'reject':
        return await handleReject(rest, opts, client, deps);
      case 'publish':
        return await handlePublish(rest, opts, client, deps);
      case 'delete':
        return await handleDelete(rest, opts, client, deps);
      default:
        throw new CliError(
          `Unknown posts subcommand "${subcommand}". Expected: list, get, create, update, submit, withdraw, approve, reject, publish, or delete.`,
          {
            code: 'INVALID_USAGE',
            exitCode: EXIT_CODES.USAGE,
          }
        );
    }
  } catch (err) {
    return printError(err, jsonMode);
  }
}
