import path from 'node:path';
import { parseArgs } from 'node:util';
import { PresignUploadSchema, UploadFromUrlSchema } from '@postinger/shared';
import { CliError, PostingerClient, type FetchFn } from '../client';
import { getConfigPath, resolveAuth } from '../config';
import { printError, printResult, printTable, confirmPrompt } from '../output';
import { EXIT_CODES, type FieldError, type GlobalOptions } from '../types';

export interface MediaCommandDeps {
  configPath?: string;
  env?: Record<string, string | undefined>;
  fetchFn?: FetchFn;
  confirm?: (message: string) => Promise<boolean>;
}

const MEDIA_HELP = `Usage: postinger media <command> [options]

Commands:
  list              List uploaded media assets
  get <id>          Get details for a media asset
  upload <path>     Upload an image or video file via presigned URL
  import-url <url>  Import an image or video from a public HTTPS URL
  delete <id>       Delete a pending media asset

List Options:
  --status <status> Filter by status (pending, attached)
  --limit <n>       Maximum number of assets to return (1-50)
  --cursor <cursor> Pagination cursor from a previous response

Delete Options:
  -y, --yes         Skip confirmation prompt

Global Options:
  --profile <name>  Profile name to use
  --api-url <url>   Override API base URL
  --json            Output machine-readable JSON
  -h, --help        Show help`;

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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function resolveClient(
  opts: GlobalOptions,
  overrides: { profile?: string; apiUrl?: string },
  providedClient: PostingerClient | undefined,
  deps: MediaCommandDeps
): Promise<PostingerClient> {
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
      'Not authenticated. Run "postinger auth login" or set POSTINGER_API_KEY.',
      {
        code: 'NOT_AUTHENTICATED',
        exitCode: EXIT_CODES.AUTH,
      }
    );
  }

  return new PostingerClient({
    auth,
    fetchFn: deps.fetchFn,
    configPath,
  });
}

function parseMediaFlags<T extends Record<string, { type: 'string' | 'boolean'; short?: string }>>(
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

async function handleList(
  args: string[],
  opts: GlobalOptions,
  providedClient: PostingerClient | undefined,
  deps: MediaCommandDeps
): Promise<number> {
  const parsed = parseMediaFlags(args, {
    status: { type: 'string' },
    limit: { type: 'string' },
    cursor: { type: 'string' },
  });
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(MEDIA_HELP);
    return EXIT_CODES.OK;
  }

  if (parsed.positionals.length > 0) {
    throw new CliError(`Unexpected argument: ${parsed.positionals[0]}`, {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  const limit = parseLimitOption(parsed.values.limit);
  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: parsed.values.profile, apiUrl: parsed.values['api-url'] },
    providedClient,
    deps
  );

  const response = await client.listMedia({
    ...(parsed.values.status !== undefined ? { status: parsed.values.status } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(parsed.values.cursor !== undefined ? { cursor: parsed.values.cursor } : {}),
  });

  printResult(
    response,
    () => {
      if (response.data.length === 0) {
        console.log('No media assets found.');
        return;
      }

      printTable(
        ['ID', 'Content Type', 'Size', 'Status', 'Created At'],
        response.data.map((item) => [
          item.id,
          item.content_type,
          formatBytes(item.size_bytes),
          item.status,
          item.created_at,
        ])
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
  providedClient: PostingerClient | undefined,
  deps: MediaCommandDeps
): Promise<number> {
  const parsed = parseMediaFlags(args, {});
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(MEDIA_HELP);
    return EXIT_CODES.OK;
  }

  const id = requireSinglePositional(parsed.positionals, 'media asset ID');
  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: parsed.values.profile, apiUrl: parsed.values['api-url'] },
    providedClient,
    deps
  );

  const response = await client.getMedia(id);

  printResult(
    response,
    () => {
      const asset = response.asset;
      console.log(`ID:            ${asset.id}`);
      console.log(`Status:        ${asset.status}`);
      console.log(`Content Type:  ${asset.content_type}`);
      console.log(`Size:          ${formatBytes(asset.size_bytes)} (${asset.size_bytes} bytes)`);
      console.log(`Object Key:    ${asset.object_key}`);
      console.log(`Attached Post: ${asset.attached_post_id ?? '(none)'}`);
      console.log(`Created At:    ${asset.created_at}`);
      console.log(`Preview URL:   ${asset.previewUrl ?? '(none)'}`);
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

async function handleUpload(
  args: string[],
  opts: GlobalOptions,
  providedClient: PostingerClient | undefined,
  deps: MediaCommandDeps
): Promise<number> {
  const parsed = parseMediaFlags(args, {});
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(MEDIA_HELP);
    return EXIT_CODES.OK;
  }

  const filePath = requireSinglePositional(parsed.positionals, 'file path');
  const file = Bun.file(filePath);

  if (!(await file.exists())) {
    throw new CliError(`File not found: ${filePath}`, {
      code: 'FILE_NOT_FOUND',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    throw new CliError(`File is empty: ${filePath}`, {
      code: 'EMPTY_FILE',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  const filename = path.basename(filePath);
  const contentType = file.type.split(';')[0]?.trim() || 'application/octet-stream';
  const validated = PresignUploadSchema.safeParse({
    filename,
    contentType,
    sizeBytes: file.size,
  });

  if (!validated.success) {
    const fieldErrors: FieldError[] = validated.error.issues.map((issue) => ({
      ...(issue.path.length > 0 ? { field: issue.path.join('.') } : {}),
      message: issue.message,
    }));
    throw new CliError(validated.error.issues[0]?.message ?? 'Invalid media file', {
      code: 'VALIDATION_ERROR',
      exitCode: EXIT_CODES.USAGE,
      errors: fieldErrors,
    });
  }

  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: parsed.values.profile, apiUrl: parsed.values['api-url'] },
    providedClient,
    deps
  );

  const presigned = await client.presignUpload(validated.data);
  const putFetch = deps.fetchFn ?? globalThis.fetch;

  let putRes: Response;
  try {
    putRes = await putFetch(presigned.uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': validated.data.contentType,
      },
      body: file,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Network error during upload';
    throw new CliError(`Failed to upload file to storage: ${message}`, {
      code: 'UPLOAD_FAILED',
      exitCode: EXIT_CODES.ERROR,
    });
  }

  if (!putRes.ok) {
    const rawText = await putRes.text().catch(() => '');
    const detail = rawText.trim() ? `: ${rawText.trim().slice(0, 200)}` : '';
    throw new CliError(
      `Upload to storage failed with HTTP ${putRes.status} ${putRes.statusText || ''}`.trim() +
        detail,
      {
        status: putRes.status,
        code: 'UPLOAD_FAILED',
        exitCode: EXIT_CODES.ERROR,
      }
    );
  }

  const output = {
    asset: presigned.asset,
    publicUrl: presigned.publicUrl,
  };

  printResult(
    output,
    () => {
      console.log(`Uploaded media asset: ${presigned.asset.id}`);
      console.log(`Content Type: ${presigned.asset.content_type}`);
      console.log(`Size:         ${formatBytes(presigned.asset.size_bytes)}`);
      console.log(`Status:       ${presigned.asset.status}`);
      console.log(`Public URL:   ${presigned.publicUrl}`);
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

async function handleDelete(
  args: string[],
  opts: GlobalOptions,
  providedClient: PostingerClient | undefined,
  deps: MediaCommandDeps
): Promise<number> {
  const parsed = parseMediaFlags(args, {
    yes: { type: 'boolean', short: 'y' },
  });
  const jsonMode = parsed.values.json ?? opts.json ?? false;

  if (parsed.values.help) {
    console.log(MEDIA_HELP);
    return EXIT_CODES.OK;
  }

  const id = requireSinglePositional(parsed.positionals, 'media asset ID');
  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: parsed.values.profile, apiUrl: parsed.values['api-url'] },
    providedClient,
    deps
  );

  if (!parsed.values.yes && !jsonMode) {
    const confirmFn = deps.confirm ?? confirmPrompt;
    const confirmed = await confirmFn(`Delete media asset ${id}?`);
    if (!confirmed) {
      console.error('Cancelled.');
      return EXIT_CODES.OK;
    }
  }

  const response = await client.deleteMedia(id);

  printResult(
    response,
    () => {
      console.log(`Deleted media asset ${response.id}.`);
    },
    jsonMode
  );

  return EXIT_CODES.OK;
}

async function handleImportUrl(
  args: string[],
  opts: GlobalOptions,
  providedClient: PostingerClient | undefined,
  deps: MediaCommandDeps
): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    strict: true,
    options: {
      profile: { type: 'string' },
      'api-url': { type: 'string' },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    console.log(MEDIA_HELP);
    return EXIT_CODES.OK;
  }

  const rawUrl = positionals[0];
  if (!rawUrl || positionals.length > 1) {
    throw new CliError('Usage: postinger media import-url <https-url>', {
      code: 'INVALID_USAGE',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  const parsed = UploadFromUrlSchema.safeParse({ url: rawUrl });
  if (!parsed.success) {
    throw new CliError(parsed.error.issues[0]?.message ?? 'Invalid HTTPS media URL.', {
      code: 'VALIDATION_ERROR',
      exitCode: EXIT_CODES.USAGE,
    });
  }

  const jsonMode = opts.json || Boolean(values.json);
  const client = await resolveClient(
    { ...opts, json: jsonMode },
    { profile: values.profile, apiUrl: values['api-url'] },
    providedClient,
    deps
  );

  const response = await client.importMediaFromUrl(parsed.data.url);
  printResult(
    response,
    () => {
      console.log(`Imported media: ${response.asset.id}`);
      console.log(`Type:           ${response.asset.content_type}`);
      console.log(`Size:           ${formatBytes(response.asset.size_bytes)}`);
    },
    jsonMode
  );
  return EXIT_CODES.OK;
}

export async function runMediaCommand(
  args: string[],
  opts: GlobalOptions,
  client?: PostingerClient,
  deps: MediaCommandDeps = {}
): Promise<number> {
  const jsonMode = opts.json || args.includes('--json');

  try {
    const [subcommand, ...rest] = args;
    if (!subcommand || subcommand === '--help' || subcommand === '-h') {
      if (subcommand === '--help' || subcommand === '-h') {
        console.log(MEDIA_HELP);
        return EXIT_CODES.OK;
      }
      throw new CliError('Missing media subcommand. Expected: list, get, upload, or delete.', {
        code: 'INVALID_USAGE',
        exitCode: EXIT_CODES.USAGE,
      });
    }

    switch (subcommand) {
      case 'list':
        return await handleList(rest, opts, client, deps);
      case 'get':
        return await handleGet(rest, opts, client, deps);
      case 'upload':
        return await handleUpload(rest, opts, client, deps);
      case 'import-url':
        return await handleImportUrl(rest, opts, client, deps);
      case 'delete':
        return await handleDelete(rest, opts, client, deps);
      default:
        throw new CliError(
          `Unknown media subcommand "${subcommand}". Expected: list, get, upload, import-url, or delete.`,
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
