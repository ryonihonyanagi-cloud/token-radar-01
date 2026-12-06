/**
 * CLI entrypoint for token-radar-01.
 * Pure erasable TypeScript with zero external dependencies (Node 22+).
 */

import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSnapshot } from "./lib/data.ts";
import { boardIssue, buildRadar, dataScript } from "./lib/board.ts";
import { buildDossier } from "./vendor/makefun-board.ts";
import type { Stats } from "node:fs";
import type { Snapshot } from "./lib/data.ts";

const DEFAULT_INPUT = "/input";
const DEFAULT_OUTPUT = "/output";
const REQUIRED_SCREENSHOT_COUNT = 3;

const DOSSIER_CAPS = {
  text_max_bytes: 65_536,
  screenshots: { max: 4, max_bytes: 524_288 },
  dashboard: { max_files: 400, max_bytes: 4_194_304 },
};

/** Error carrying the CLI exit code to report on failure. */
class CliError extends Error {
  readonly exitCode: number;

  constructor(exitCode: number, message: string) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
  }
}

interface CliOptions {
  readonly inputPath: string;
  readonly outputDir: string;
}

interface StageAssetOptions {
  readonly recursive: boolean;
  readonly exactCount?: number;
}

function compareCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function errorCodeOf(err: unknown): string | undefined {
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

function errorMessageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Parse --input and --output flags, applying MAKEFUN_OUTPUT_DIR fallback precedence. */
function parseCliArgs(argv: readonly string[], env: NodeJS.ProcessEnv): CliOptions {
  let inputPath = DEFAULT_INPUT;
  let outputOpt: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--input" || arg === "--output") {
      if (i + 1 >= argv.length) {
        throw new CliError(1, `missing value for ${arg}`);
      }
      const value = argv[i + 1]!;
      if (arg === "--input") {
        inputPath = value;
      } else {
        outputOpt = value;
      }
      i += 1;
      continue;
    }
    if (arg.startsWith("--input=")) {
      inputPath = arg.slice("--input=".length);
      continue;
    }
    if (arg.startsWith("--output=")) {
      outputOpt = arg.slice("--output=".length);
    }
  }

  const envOut = env.MAKEFUN_OUTPUT_DIR;
  const outputDir =
    outputOpt !== undefined
      ? outputOpt
      : envOut !== undefined && envOut.length > 0
        ? envOut
        : DEFAULT_OUTPUT;

  return { inputPath, outputDir };
}

function statInputOrFail(targetPath: string): Stats {
  try {
    return statSync(targetPath);
  } catch (err) {
    const code = errorCodeOf(err);
    if (code === "ENOENT" || code === "ENOTDIR") {
      throw new CliError(2, `input not found at ${targetPath}`);
    }
    throw new CliError(1, `cannot inspect input ${targetPath}: ${errorMessageOf(err)}`);
  }
}

/** Resolve a snapshot file path (direct file or <dir>/snapshot.json) and read its UTF-8 text. */
function resolveInputText(inputPath: string): string {
  const st = statInputOrFail(inputPath);
  let inputFile: string;

  if (st.isDirectory()) {
    inputFile = join(inputPath, "snapshot.json");
    const fileStat = statInputOrFail(inputFile);
    if (!fileStat.isFile()) {
      throw new CliError(1, `input path ${inputFile} is not a regular file`);
    }
  } else if (st.isFile()) {
    inputFile = inputPath;
  } else {
    throw new CliError(1, `input path ${inputPath} is neither a file nor a directory`);
  }

  try {
    return readFileSync(inputFile, "utf8");
  } catch (err) {
    const code = errorCodeOf(err);
    if (code === "ENOENT") {
      throw new CliError(2, `input not found at ${inputFile}`);
    }
    throw new CliError(1, `cannot read input ${inputFile}: ${errorMessageOf(err)}`);
  }
}

function ensureCleanSourceDir(srcDir: string, destDir: string, label: string): void {
  if (resolve(srcDir) === resolve(destDir)) {
    throw new CliError(1, `${label}: source and destination directories must differ (${srcDir})`);
  }
  let st: Stats;
  try {
    st = lstatSync(srcDir);
  } catch (err) {
    throw new CliError(1, `${label} directory unavailable (${srcDir}): ${errorMessageOf(err)}`);
  }
  if (st.isSymbolicLink()) {
    throw new CliError(1, `${label} directory must not be a symbolic link (${srcDir})`);
  }
  if (!st.isDirectory()) {
    throw new CliError(1, `${label} path is not a directory (${srcDir})`);
  }
}

function collectFiles(srcRoot: string, label: string, recursive: boolean): string[] {
  const files: string[] = [];

  const walk = (relDir: string): void => {
    const absDir = relDir === "" ? srcRoot : join(srcRoot, relDir);
    const names = readdirSync(absDir).sort(compareCodeUnit);

    for (const name of names) {
      const relPath = relDir === "" ? name : join(relDir, name);
      const absPath = join(srcRoot, relPath);
      const st = lstatSync(absPath);

      if (st.isSymbolicLink()) {
        throw new CliError(1, `${label}/${relPath} is a symbolic link (forbidden)`);
      }
      if (name.startsWith(".")) {
        continue;
      }
      if (st.isDirectory()) {
        if (recursive) {
          walk(relPath);
        }
        continue;
      }
      if (st.isFile()) {
        files.push(relPath);
      }
    }
  };

  walk("");
  files.sort(compareCodeUnit);
  return files;
}

function copySelectedFiles(srcRoot: string, destRoot: string, relFiles: readonly string[]): void {
  rmSync(destRoot, { recursive: true, force: true });
  mkdirSync(destRoot, { recursive: true });
  for (const relPath of relFiles) {
    const destPath = join(destRoot, relPath);
    mkdirSync(dirname(destPath), { recursive: true });
    copyFileSync(join(srcRoot, relPath), destPath);
  }
}

/**
 * Validate `srcDir`, collect non-dot regular files (rejecting any symlinks), enforce an optional
 * exact file count, and copy them cleanly into `destDir`.
 */
function stageAssetDirectory(
  srcDir: string,
  destDir: string,
  label: string,
  options: StageAssetOptions,
): string[] {
  ensureCleanSourceDir(srcDir, destDir, label);
  const files = collectFiles(srcDir, label, options.recursive);
  if (options.exactCount !== undefined && files.length !== options.exactCount) {
    throw new CliError(
      1,
      `${label}/ must contain exactly ${options.exactCount} files, found ${files.length}`,
    );
  }
  copySelectedFiles(srcDir, destDir, files);
  return files;
}

/** Run the token-radar-01 CLI pipeline from snapshot validation through dossier generation. */
function main(): void {
  const { inputPath, outputDir } = parseCliArgs(process.argv.slice(2), process.env);
  const rawSnapshot = resolveInputText(inputPath);

  let snapshot: Snapshot;
  try {
    snapshot = parseSnapshot(rawSnapshot);
  } catch (err) {
    throw new CliError(1, errorMessageOf(err));
  }

  const { board, radar } = buildRadar(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) {
    throw new CliError(1, `board validation failed: ${issue}`);
  }

  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, "board.json"), `${JSON.stringify({ rows: board })}\n`, "utf8");
  writeFileSync(join(outputDir, "data.js"), dataScript(radar), "utf8");

  const repoDir = dirname(fileURLToPath(import.meta.url));
  stageAssetDirectory(join(repoDir, "dashboard"), join(outputDir, "dashboard"), "dashboard", {
    recursive: true,
  });
  stageAssetDirectory(join(repoDir, "screenshots"), join(outputDir, "screenshots"), "screenshots", {
    recursive: false,
    exactCount: REQUIRED_SCREENSHOT_COUNT,
  });

  let dossierBytes: Uint8Array;
  try {
    dossierBytes = buildDossier(outputDir, DOSSIER_CAPS);
  } catch (err) {
    throw new CliError(1, errorMessageOf(err));
  }
  writeFileSync(join(outputDir, "dossier.json"), dossierBytes);

  process.stdout.write(
    `token-radar: ${snapshot.protocols.length} protocols, ${board.length} board rows (${radar.recorded_token_size} recorded tokens), output: ${outputDir}\n`,
  );
}

try {
  main();
} catch (err) {
  const exitCode = err instanceof CliError ? err.exitCode : 1;
  process.stderr.write(`token-radar: ${errorMessageOf(err)}\n`);
  process.exit(exitCode);
}
