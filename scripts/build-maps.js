#!/usr/bin/env node
/**
 * Dev-only: folds the per-version `maps/<package>/<version>.json` files into a
 * single `maps.json` with Format B encoding (version ranges + interned
 * values), which is what gets published to npm. The per-version files stay the
 * source of truth in the repo so they keep diffing cleanly in PRs.
 *
 * `maps.json` has one Format B block per package:
 *
 *   {
 *     "react-native": { ...Format B... },
 *     "react-native-svg": { ...Format B... }
 *   }
 *
 * Format B:
 *   {
 *     "format": 1,
 *     "latest": "0.88.1",
 *     "versions": ["0.70.0", ..., "0.88.1"],   // every known map, ascending
 *     "values": ["Libraries/Image/Image|default", ...], // interned "path|export"
 *     "exports": {
 *       "View": 12,                            // one value for every version
 *       "Image": [                             // value changes across versions
 *         ["0.70.0", "0.76.9", 5],            // [fromVersion, toVersion, valueIdx]
 *         ["0.77.0", "0.88.1", 88]
 *       ]
 *     }
 *   }
 *
 * A name is present only inside the version windows listed for it, so names
 * added (`TurboModuleRegistry`) or removed (`unstable_batchedUpdates` on 0.86+)
 * are encoded exactly. A bare number means the value is identical for every
 * version, so it appears once in the whole file.
 *
 * Usage:
 *   node scripts/build-maps.js
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MAPS_DIR = path.join(ROOT, 'maps');
const OUT = path.join(ROOT, 'maps.json');
const SETUP_DIR = path.join(ROOT, 'setup');
const SETUP_KEY = '#setup';

const FORMAT_VERSION = 1;

const compareVersions = (a, b) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
};

const readVersionMaps = (packageDir) => {
  const dir = path.join(MAPS_DIR, packageDir);
  const versions = fs
    .readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.slice(0, -'.json'.length))
    .sort(compareVersions);

  return versions.map((version) => ({
    version,
    map: JSON.parse(fs.readFileSync(path.join(dir, `${version}.json`), 'utf8')),
  }));
};

const buildPackage = (packageDir) => {
  const entries = readVersionMaps(packageDir);
  if (entries.length === 0) {
    throw new Error(
      `No maps found in maps/${packageDir}/ — run \`yarn generate-maps\` first.`,
    );
  }

  const versions = entries.map(({ version }) => version);
  const latest = versions[versions.length - 1];

  // Intern "path|export" strings so a value shared across names/versions is
  // stored once. No map value contains a `|`, so the separator is unambiguous.
  const values = [];
  const valueIndexes = new Map();
  const internValue = ([modulePath, exportName]) => {
    const key = `${modulePath}|${exportName}`;
    let index = valueIndexes.get(key);
    if (index === undefined) {
      index = values.length;
      values.push(key);
      valueIndexes.set(key, index);
    }
    return index;
  };

  // Walk every version in order and group consecutive versions with the same
  // value (`valueOf(map)`, `null` = absent) into windows. Absent versions break
  // the run, so the presence window is exact.
  const windowsOf = (valueOf) => {
    const windows = [];
    let current = null;
    let previousValue = null;

    for (const { version, map } of entries) {
      const value = valueOf(map);

      if (value !== null && value === previousValue) {
        current.to = version;
      } else {
        current = { from: version, to: version, value };
        windows.push(current);
      }
      previousValue = value;
    }
    return windows;
  };

  const names = new Set();
  for (const { map } of entries) {
    for (const name of Object.keys(map)) {
      if (name !== SETUP_KEY) names.add(name);
    }
  }

  const exports = {};
  for (const name of [...names].sort()) {
    const windows = windowsOf((map) => (map[name] ? internValue(map[name]) : null));
    const present = windows.filter((window) => window.value !== null);

    // One value covering every version: store the bare index.
    if (windows.length === 1 && windows[0].value !== null) {
      exports[name] = windows[0].value;
      continue;
    }

    exports[name] = present.map(({ from, to, value }) => [from, to, value]);
  }

  const uniqueContents = new Set(
    entries.map(({ map }) => JSON.stringify(map)),
  ).size;
  const windowCount = Object.values(exports).reduce(
    (sum, value) => sum + (typeof value === 'number' ? 1 : value.length),
    0,
  );
  console.log(
    `${packageDir}: ${entries.length} versions -> ${uniqueContents} distinct maps, ` +
      `${values.length} values, ${windowCount} windows`,
  );

  // Setup modules: the code the package's entry runs on load, one file per
  // distinct setup in `setup/<package>/<index>.js`. `setup` holds the
  // `[from, to, index]` windows of the versions that have one.
  const setupFiles = [];
  const setupIndexes = new Map();
  const setup = windowsOf((map) => {
    const lines = map[SETUP_KEY];
    if (!lines) return null;
    const content = lines.join('\n');
    let index = setupIndexes.get(content);
    if (index === undefined) {
      index = setupFiles.length;
      setupFiles.push(content);
      setupIndexes.set(content, index);
    }
    return index;
  })
    .filter((window) => window.value !== null)
    .map(({ from, to, value }) => [from, to, value]);

  const block = { format: FORMAT_VERSION, latest, versions, values, exports };
  if (setup.length > 0) block.setup = setup;
  return { block, setupFiles };
};

const build = () => {
  // `maps/<package>/` or, for scoped packages, `maps/@scope/<name>/`.
  const subdirs = (dir) =>
    fs
      .readdirSync(path.join(MAPS_DIR, dir), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.posix.join(dir, entry.name));
  const packageDirs = fs
    .readdirSync(MAPS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) =>
      entry.name.startsWith('@') ? subdirs(entry.name) : [entry.name],
    )
    .sort();

  if (packageDirs.length === 0) {
    throw new Error('No maps found in maps/ — run `yarn generate-maps` first.');
  }

  const output = {};
  fs.rmSync(SETUP_DIR, { recursive: true, force: true });
  for (const packageDir of packageDirs) {
    const { block, setupFiles } = buildPackage(packageDir);
    output[packageDir] = block;

    setupFiles.forEach((content, index) => {
      const file = path.join(SETUP_DIR, packageDir, `${index}.js`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(
        file,
        `// Generated by scripts/build-maps.js: what ${packageDir}'s entry runs on load.\n` +
          `// Imported by files the plugin rewrites, so direct imports don't skip it.\n` +
          `${content}\n`,
      );
    });
    if (setupFiles.length > 0) {
      console.log(`  setup: ${setupFiles.length} file(s) in setup/${packageDir}/`);
    }
  }

  fs.writeFileSync(OUT, JSON.stringify(output) + '\n');
  console.log(`maps.json: ${fs.statSync(OUT).size} bytes`);
};

build();
