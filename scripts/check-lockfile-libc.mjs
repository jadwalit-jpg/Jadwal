#!/usr/bin/env node
/**
 * Fail the build if package-lock.json has lost the `libc` markers on native
 * binaries (the glibc / musl variants of @next/swc, sharp, lightningcss, ...).
 *
 * WHY THIS EXISTS
 * ---------------
 * Native packages ship one build per C library. npm uses the `libc` field in the
 * lockfile ("glibc" or "musl") together with `os` / `cpu` to decide which
 * variant belongs on the machine it installs for. Our images run Alpine (musl).
 * Without the markers npm cannot tell the variants apart and installs both
 * (a glibc Next.js binary next to the musl one, extra weight against the image
 * size caps), and a build that picks the wrong one fails or crashes at start-up.
 *
 * npm 10.x and 11.x SILENTLY DROP the markers whenever they rewrite the
 * lockfile - verified on several versions on an untouched main. It happened
 * for real: 36 markers on 2026-11-04, 0 from 2026-11-10 on, unnoticed for three
 * weeks because nothing failed loudly. Only npm 12 keeps them, and npm 12 cannot
 * put them back once they are gone.
 *
 * This guard reads the lockfile (no install, deterministic) and checks:
 *   1. every glibc/musl-variant native package carries a `libc` marker, and the
 *      marker agrees with the package name (musl <-> "musl", gnu/glibc <-> "glibc");
 *   2. the total number of markers never falls below MIN_MARKED, so a wholesale
 *      strip is caught even when a new package family is not in the name rules.
 *
 * HOW TO FIX A FAILURE
 * --------------------
 * Do not hand-edit. Regenerate the lockfile with npm 12.0.2 (Node 22.22.2 or
 * 24.15+) in a clean room (only package.json, apps/*\/package.json and the
 * lockfile in an empty folder). If the markers are already gone, restore them
 * from the registry: for each linux entry run `npm view <name>@<version> libc
 * --json` and insert `"libc": [...]` after `cpu`/`dev` in that entry, then check
 * that `npm install --package-lock-only` under npm 12 leaves the file unchanged.
 */
import { readFileSync } from 'node:fs';

// Floor for the total number of markers: the count at the last known-good lockfile
// (2026-11-04). It only catches a wholesale strip; the per-package rules below catch
// partial loss. Raise it if the tree gains many more native binaries.
const MIN_MARKED = 36;

const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));

/** Which C library does this package name target? null = not a libc-variant binary. */
function expectedLibc(name) {
  // NOT the 32-bit ARM `*-gnueabihf` / `*-musleabihf` packages: the registry declares
  // no libc for them, so npm cannot (and does not) write a marker.
  // Plain string checks on purpose: no regex alternation, so no precedence trap.
  if (name.includes('linuxmusl') || name.endsWith('-musl')) return 'musl';
  if (name.endsWith('-gnu') || name.endsWith('-glibc')) return 'glibc';
  // sharp ships its glibc build under a plain `linux-<cpu>` name.
  if (/^@img\/sharp(-libvips)?-linux-(?!wasm)/.test(name)) return 'glibc';
  return null;
}

const missing = [];
const wrong = [];
let marked = 0;
let checked = 0;

for (const [path, meta] of Object.entries(lock.packages ?? {})) {
  if (!path) continue;
  const name = path.split('node_modules/').pop();
  if (Array.isArray(meta.libc) && meta.libc.length > 0) marked += 1;
  if (!Array.isArray(meta.os) || !meta.os.includes('linux')) continue;
  const want = expectedLibc(name);
  if (!want) continue;
  checked += 1;
  const have = Array.isArray(meta.libc) ? meta.libc : [];
  if (have.length === 0) missing.push(`${name}@${meta.version}  (expected "${want}")`);
  else if (!have.includes(want) || have.length > 1) wrong.push(`${name}@${meta.version}  has ${JSON.stringify(have)}, expected ["${want}"]`);
}

let bad = false;
console.log(`libc-variant native binaries checked: ${checked}; entries with a libc marker: ${marked}`);

if (missing.length) {
  bad = true;
  console.error(`\n✗ ${missing.length} native binar${missing.length === 1 ? 'y has' : 'ies have'} NO libc marker:`);
  for (const m of missing) console.error(`    ${m}`);
}
if (wrong.length) {
  bad = true;
  console.error(`\n✗ ${wrong.length} native binar${wrong.length === 1 ? 'y has a' : 'ies have a'} libc marker that disagrees with the package name:`);
  for (const w of wrong) console.error(`    ${w}`);
}
if (marked < MIN_MARKED) {
  bad = true;
  console.error(`\n✗ only ${marked} libc markers in the lockfile; expected at least ${MIN_MARKED}.`);
}

if (bad) {
  console.error(
    '\nThe lockfile lost (or mislabelled) its libc markers. This is what npm 10.x / 11.x\n' +
      'do whenever they rewrite package-lock.json (Dependabot included). Without the\n' +
      'markers an Alpine (musl) install can pull glibc binaries.\n\n' +
      'Fix: regenerate with npm 12.0.2 in a clean room - see the header of\n' +
      'scripts/check-lockfile-libc.mjs. Do not hand-edit the markers.\n',
  );
  process.exit(1);
}

console.log('\nAll native binaries carry correct libc markers — OK.');
