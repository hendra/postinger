import { createInterface } from 'node:readline/promises';
import { EXIT_CODES, type FieldError } from './types';

interface ErrorDetails {
  code: string;
  message: string;
  status?: number;
  exitCode: number;
  errors?: FieldError[];
}

function isValidExitCode(value: unknown): value is 1 | 2 | 3 {
  return value === EXIT_CODES.ERROR || value === EXIT_CODES.USAGE || value === EXIT_CODES.AUTH;
}

function extractErrorDetails(err: unknown): ErrorDetails {
  if (err instanceof Error) {
    const record = err as unknown as Record<string, unknown>;
    const status = typeof record.status === 'number' ? record.status : undefined;
    const code = typeof record.code === 'string' && record.code ? record.code : 'ERROR';
    const errors = Array.isArray(record.errors)
      ? (record.errors as FieldError[])
      : undefined;

    let exitCode: number = EXIT_CODES.ERROR;
    if (isValidExitCode(record.exitCode)) {
      exitCode = record.exitCode;
    } else if (status === 401 || status === 403) {
      exitCode = EXIT_CODES.AUTH;
    }

    return {
      code,
      message: err.message || 'Unknown error',
      status,
      exitCode,
      errors,
    };
  }

  return {
    code: 'ERROR',
    message: typeof err === 'string' ? err : 'Unknown error',
    exitCode: EXIT_CODES.ERROR,
  };
}

export function printResult(
  data: unknown,
  humanFn: () => void,
  jsonMode: boolean
): void {
  if (jsonMode) {
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  humanFn();
}

export function printTable(headers: string[], rows: string[][]): void {
  if (headers.length === 0) {
    return;
  }

  const widths = headers.map((header, colIndex) =>
    Math.max(header.length, ...rows.map((row) => (row[colIndex] ?? '').length))
  );

  const formatRow = (cols: string[]): string =>
    cols
      .map((col, idx) => col.padEnd(widths[idx] ?? 0))
      .join('  ')
      .trimEnd();

  console.log(formatRow(headers));
  console.log(widths.map((w) => '-'.repeat(w)).join('  '));
  for (const row of rows) {
    console.log(formatRow(headers.map((_, idx) => row[idx] ?? '')));
  }
}

export function printError(err: unknown, jsonMode: boolean): number {
  const details = extractErrorDetails(err);

  if (jsonMode) {
    const payload: {
      error: {
        code: string;
        message: string;
        status?: number;
        errors?: FieldError[];
      };
    } = {
      error: {
        code: details.code,
        message: details.message,
      },
    };

    if (details.status !== undefined) {
      payload.error.status = details.status;
    }
    if (details.errors && details.errors.length > 0) {
      payload.error.errors = details.errors;
    }

    console.error(JSON.stringify(payload, null, 2));
    return details.exitCode;
  }

  const statusSuffix = details.status !== undefined ? ` (${details.status})` : '';
  console.error(`Error [${details.code}${statusSuffix}]: ${details.message}`);
  if (details.errors && details.errors.length > 0) {
    for (const item of details.errors) {
      if (item.field) {
        console.error(`  - ${item.field}: ${item.message}`);
      } else {
        console.error(`  - ${item.message}`);
      }
    }
  }

  return details.exitCode;
}

export async function confirmPrompt(message: string): Promise<boolean> {
  if (!process.stdin.isTTY) {
    return true;
  }

  const rl = createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  try {
    const answer = await rl.question(`${message} [y/N] `);
    const normalized = answer.trim().toLowerCase();
    return normalized === 'y' || normalized === 'yes';
  } catch {
    return false;
  } finally {
    rl.close();
  }
}
