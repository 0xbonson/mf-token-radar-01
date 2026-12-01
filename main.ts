// Entrypoint for token-radar-01 (Node 22, standard library only).
// Reads /input/snapshot.json (or --input <file|dir>), scores pre-token protocols using lib/model.ts,
// writes board.json, data.js, copies dashboard/ and screenshots/, and builds dossier.json.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const ROOT_DIR = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const VALID_IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function readFlag(flag: string, fallback: string): string {
  const eq = process.argv.find((item) => item.startsWith(`--${flag}=`));
  if (eq !== undefined) return eq.slice(flag.length + 3);
  const idx = process.argv.indexOf(`--${flag}`);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1]!;
  return fallback;
}

function copyDirectoryFiles(srcDir: string, dstDir: string): string[] {
  if (!existsSync(srcDir)) return [];
  mkdirSync(dstDir, { recursive: true });
  const copied: string[] = [];
  for (const entry of readdirSync(srcDir).sort()) {
    if (entry.startsWith('.')) continue;
    const srcPath = join(srcDir, entry);
    if (!statSync(srcPath).isFile()) continue;
    copyFileSync(srcPath, join(dstDir, entry));
    copied.push(entry);
  }
  return copied;
}

const inputArg = readFlag('input', '/input');
const snapshotPath = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  process.stderr.write(`token-radar: missing snapshot at ${snapshotPath}\n`);
  process.exit(2);
}

const outDir = readFlag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshot = parseSnapshot(readFileSync(snapshotPath, 'utf8'));
const { board, radar } = buildRadar(snapshot);

const problem = boardIssue(board, snapshot);
if (problem !== null) {
  process.stderr.write(`token-radar: board validation failed: ${problem}\n`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outDir, 'data.js'), dataScript(radar));

const dashFiles = copyDirectoryFiles(join(ROOT_DIR, 'dashboard'), join(outDir, 'dashboard'));
const shotFiles = copyDirectoryFiles(join(ROOT_DIR, 'screenshots'), join(outDir, 'screenshots'));

if (shotFiles.length < 3) {
  process.stderr.write(`token-radar: screenshots/ has ${shotFiles.length} image(s); at least 3 are required\n`);
  process.exit(1);
}
for (const name of shotFiles) {
  if (!VALID_IMAGE_NAME.test(name)) {
    process.stderr.write(`token-radar: invalid screenshot filename ${name}\n`);
    process.exit(1);
  }
}

const dossierBytes = buildDossier(outDir, {
  text_max_bytes: TEXT_MAX_BYTES,
  screenshots: SCREENSHOT_CAPS,
  dashboard: DASHBOARD_CAPS,
});
writeFileSync(join(outDir, 'dossier.json'), dossierBytes);

process.stdout.write(
  `token-radar (${radar.model_version}): ${snapshot.protocols.length} total, ${radar.watchlist_size} watchlist, ` +
    `${board.length} ranked (${radar.above_floor_non_watchlist} above-floor, ${radar.early_size} early), ` +
    `${radar.live_size} live benchmarked\n` +
    `wrote ${dashFiles.length} dashboard files, ${shotFiles.length} screenshots, board.json, data.js, dossier.json\n`,
);
