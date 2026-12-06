/**
 * Minimal local type shim for focused typecheck of smoke-supervisor.ts,
 * smoke-keeper.ts, and smoke-watchdog.ts in environments where @types/bun is
 * not installed. This is not a runtime dependency and not blanket-any.
 *
 * It declares only the Bun/Node/process/console surface used by these files.
 */

declare namespace NodeJS {
  interface Timeout {}
}

interface ReadableStream<R = unknown> {
  getReader(): ReadableStreamDefaultReader<R>;
}
interface ReadableStreamDefaultReader<R = unknown> {
  read(): Promise<ReadableStreamReadResult<R>>;
  releaseLock(): void;
}
type ReadableStreamReadResult<R> = { done: false; value: R } | { done: true; value?: undefined };
type BunReadableStream = ReadableStream<Uint8Array>;

interface BunFile {
  readonly name?: string;
  readonly size: number;
  readonly type: string;
  text(): Promise<string>;
  exists(): Promise<boolean>;
}

interface BunSubprocess {
  readonly pid: number;
  readonly exited: Promise<number>;
  readonly exitCode: number | null;
  readonly signalCode: string | null;
  readonly killed: boolean;
  readonly stdout: ReadableStream<Uint8Array> | number | null | undefined;
  readonly stderr: ReadableStream<Uint8Array> | number | null | undefined;
  readonly stdin: WritableStream<Uint8Array> | number | null | undefined;
  send(message: unknown): void;
  disconnect(): void;
  kill(signal?: number | string): void;
  unref(): void;
}

interface BunSpawnOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  stdin?: "ignore" | "pipe" | "inherit";
  stdout?: "ignore" | "pipe" | "inherit" | BunFile;
  stderr?: "ignore" | "pipe" | "inherit" | BunFile;
  ipc?: (message: unknown, subprocess: BunSubprocess) => void;
  timeout?: number;
}

interface BunSpawnSyncResult {
  exitCode: number;
  stdout: Uint8Array & { toString(): string };
  stderr: Uint8Array & { toString(): string };
  success: boolean;
  signalCode: string | null;
}

declare const Bun: {
  spawn(cmd: string[], options?: BunSpawnOptions): BunSubprocess;
  spawnSync(cmd: string[], options?: BunSpawnOptions): BunSpawnSyncResult;
  file(path: string): BunFile;
  write(path: string, data: string | Uint8Array): Promise<number>;
  sleep(ms: number): Promise<void>;
};

interface ProcessWritable {
  write(data: string): boolean;
}

interface Process {
  pid: number;
  argv: string[];
  env: Record<string, string | undefined>;
  stdout: ProcessWritable;
  stderr: ProcessWritable;
  exit(code?: number): never;
  on(event: "SIGTERM" | "SIGINT", listener: () => void): void;
  on(event: "message", listener: (message: unknown) => void): void;
  on(event: "disconnect", listener: () => void): void;
  send?(message: unknown): void;
  kill(pid: number, signal?: string | number): boolean;
}
declare const process: Process;

declare const console: {
  log(...args: unknown[]): void;
  error(...args: unknown[]): void;
};

declare module "node:fs" {
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): string | undefined;
  export function mkdtempSync(prefix: string): string;
  export function readdirSync(path: string): string[];
  export function realpathSync(path: string): string;
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  export function statSync(path: string): { isFile(): boolean; isDirectory(): boolean };
  export function writeFileSync(path: string, data: string): void;
}

declare module "node:path" {
  export function join(...parts: string[]): string;
  export function dirname(path: string): string;
  export function resolve(...parts: string[]): string;
}

declare module "node:os" {
  export function tmpdir(): string;
}

interface ImportMeta {
  dir: string;
  url: string;
  path: string;
  main: boolean;
}

declare class TextDecoder {
  constructor(encoding?: string);
  decode(input?: Uint8Array | ArrayBuffer, options?: { stream?: boolean }): string;
}

declare class Response {
  constructor(body?: unknown, init?: unknown);
  text(): Promise<string>;
  readonly status: number;
}

declare function fetch(input: string, init?: { signal?: AbortSignal }): Promise<Response>;

declare class AbortSignal {
  static timeout(ms: number): AbortSignal;
  readonly aborted: boolean;
}
