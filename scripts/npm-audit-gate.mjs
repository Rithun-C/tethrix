// npm audit gate for the frontend (SR-82): fail on any High or Critical advisory,
// except advisories listed in app/frontend/npm-audit-ignore.json whose end date has
// not passed yet.
//
// Why this exists: `npm audit --audit-level=high` has no way to accept one advisory.
// When a fix exists but is younger than our 14-day cooldown
// (docs/dependency-policy.md), the only choices were a red build or breaking the
// cooldown. This works like .trivyignore.yaml: every entry has a finding ID, a reason
// and an end date. When the date passes, the advisory fails the build again.
//
// Usage (inside the frontend dev image, see `make audit-frontend`):
//   node npm-audit-gate.mjs <ignore-file>

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const BLOCKING = new Set(["high", "critical"]);
const today = new Date().toISOString().slice(0, 10);

const ignoreFile = process.argv[2];
if (!ignoreFile) {
  console.error("usage: node npm-audit-gate.mjs <ignore-file>");
  process.exit(2);
}

const ignores = new Map();
for (const entry of JSON.parse(readFileSync(ignoreFile, "utf8"))) {
  for (const key of ["id", "finding", "reason", "expires"]) {
    if (typeof entry[key] !== "string" || entry[key] === "") {
      console.error(`ignore entry without "${key}": ${JSON.stringify(entry)}`);
      process.exit(2);
    }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.expires)) {
    console.error(`ignore entry ${entry.id}: "expires" must be YYYY-MM-DD`);
    process.exit(2);
  }
  ignores.set(entry.id, entry);
}

// npm audit exits with 1 when it finds anything; the JSON is on stdout either way.
let raw;
try {
  raw = execFileSync("npm", ["audit", "--json"], { encoding: "utf8" });
} catch (err) {
  raw = err.stdout;
}
const report = JSON.parse(raw);
if (report.error) {
  console.error(`npm audit failed: ${JSON.stringify(report.error)}`);
  process.exit(2);
}

// Each advisory appears as an object in the "via" list of the package it is in.
// String entries in "via" only point at another package and are skipped here,
// because that package's own entry carries the advisory.
const advisories = new Map();
for (const [pkg, vuln] of Object.entries(report.vulnerabilities ?? {})) {
  for (const via of vuln.via) {
    if (typeof via !== "object") continue;
    const id = String(via.url ?? via.source).split("/").pop();
    advisories.set(id, { id, pkg, severity: via.severity, title: via.title, range: via.range });
  }
}

let blocked = 0;
const used = new Set();
for (const a of [...advisories.values()].sort((x, y) => x.id.localeCompare(y.id))) {
  const entry = ignores.get(a.id);
  let verdict;
  if (!BLOCKING.has(a.severity)) {
    verdict = "below the gate";
  } else if (entry && entry.expires >= today) {
    used.add(a.id);
    verdict = `accepted until ${entry.expires} (${entry.finding})`;
  } else if (entry) {
    verdict = `FAIL: acceptance ended ${entry.expires} (${entry.finding})`;
    blocked += 1;
  } else {
    verdict = "FAIL";
    blocked += 1;
  }
  console.log(`${a.severity.padEnd(8)} ${a.id}  ${a.pkg} ${a.range}  ${verdict}`);
  console.log(`         ${a.title}`);
}

for (const id of ignores.keys()) {
  if (!advisories.has(id)) {
    console.log(`note: ${id} is no longer reported; delete it from the ignore file`);
  }
}

console.log(
  `${advisories.size} advisories, ${used.size} accepted, ${blocked} blocking (High or Critical)`,
);
process.exit(blocked > 0 ? 1 : 0);
