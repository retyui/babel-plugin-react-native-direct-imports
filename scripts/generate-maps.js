#!/usr/bin/env node
/**
 * Dev-only: generates `maps/<package>/<version>.json` for the supported
 * packages (no nightlies, no prereleases):
 *
 *   react-native      every stable release from 0.70.0
 *   react-native-svg  every stable release from 15.0.0
 *
 * ## react-native
 *
 * For each version it fetches `react-native/index.js` from jsDelivr, parses the
 * lazy getters and turns them into map entries:
 *
 *   get Image() { return require('./Libraries/Image/Image').default; }
 *   // -> Image: ['Libraries/Image/Image', 'default']
 *
 *   get AppRegistry() { return require('./Libraries/ReactNative/AppRegistry').AppRegistry; }
 *   // -> AppRegistry: ['Libraries/ReactNative/AppRegistry', 'AppRegistry']
 *
 *   get Image() { return require('./Libraries/Image/Image'); }
 *   // -> Image: ['Libraries/Image/Image', '*']
 *
 * The getter is mirrored as is, so it works for both CommonJS
 * (`module.exports = Image`) and ESM modules.
 *
 * Getters that don't end with `return require(...)` (removed APIs that throw,
 * no-op shims) are skipped.
 *
 * ## react-native-svg
 *
 * For each version it downloads the published tarball, extracts `src/` and
 * runs the same resolver the plugin uses at runtime for packages without a
 * map (`resolve-package.js`) over every name the entry exports:
 *
 *   Defs -> ['src/elements/Defs', 'default']
 *   FeFuncA -> ['src/elements/filters/FeComponentTransferFunction', 'FeFuncA']
 *
 * Paths are relative to the package root. Names that stay in the entry file
 * (nothing to redirect to) are skipped.
 *
 * Code the entry runs on load (`import './globals'`, `initialize()`) is
 * stored under the reserved `#setup` key, one line per item, with paths
 * rewritten to package paths:
 *
 *   "#setup": ["import 'pkg/src/globals';", "import { initialize } from 'pkg/src/init';", "initialize();"]
 *
 * Usage:
 *   node scripts/generate-maps.js                          # everything
 *   node scripts/generate-maps.js react-native-svg         # one package
 *   node scripts/generate-maps.js react-native-svg 15.16.2 # selected versions
 *   node scripts/generate-maps.js 0.88.1                   # react-native versions
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { parse } = require('hermes-parser');
const babel = require('@babel/core');
const { createPackageResolver } = require('../resolve-package');

const CONCURRENCY = 4;
const MAPS_DIR = path.join(__dirname, '..', 'maps');
const CDN = 'https://cdn.jsdelivr.net/npm/react-native';

const MAX_REQUESTS = 24;
let activeRequests = 0;
const queue = [];

const limited = async (fn) => {
  if (activeRequests >= MAX_REQUESTS) {
    await new Promise((resolve) => queue.push(resolve));
  }
  activeRequests++;
  try {
    return await fn();
  } finally {
    activeRequests--;
    queue.shift()?.();
  }
};

const fetchText = async (url, attempt = 1) => {
  const res = await limited(() => fetch(url));
  if (res.ok) return limited(() => res.text());
  if (attempt < 4 && res.status >= 500) {
    await new Promise((r) => setTimeout(r, attempt * 1000));
    return fetchText(url, attempt + 1);
  }
  throw new Error(`GET ${url} -> ${res.status}`);
};

const fetchJson = async (url) => JSON.parse(await fetchText(url));

const mapLimit = async (items, limit, fn) => {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
  return results;
};

const parseFlow = (code) =>
  parse(code, { flow: 'all', sourceType: 'module', babel: false });

const compareVersions = (a, b) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
};

// Stable releases of `packageName` that pass `isSupported`, ascending.
const getStableVersions = async (packageName, isSupported) => {
  const { versions } = await fetchJson(
    `https://registry.npmjs.org/${packageName}`,
  );
  return Object.keys(versions)
    .filter((v) => /^\d+\.\d+\.\d+$/.test(v) && isSupported(v.split('.').map(Number)))
    .sort(compareVersions);
};

// `require('./X')` / `require('./X').prop` -> { source, prop }
const readRequire = (node) => {
  let prop = null;
  if (node.type === 'MemberExpression' && !node.computed) {
    prop = node.property.name;
    node = node.object;
  }
  if (
    node.type === 'CallExpression' &&
    node.callee.type === 'Identifier' &&
    node.callee.name === 'require' &&
    node.arguments.length === 1 &&
    node.arguments[0].type === 'Literal' &&
    typeof node.arguments[0].value === 'string'
  ) {
    return { source: node.arguments[0].value, prop };
  }
  return null;
};

// Getter body must end with `return require(...)`; preceding statements
// (e.g. `warnOnce(...)` deprecation notices) are allowed.
const readGetter = (fn) => {
  const body = fn.body.body;
  const last = body[body.length - 1];
  if (!last || last.type !== 'ReturnStatement' || !last.argument) return null;
  return readRequire(last.argument);
};

const unwrapCast = (node) =>
  node.type === 'TypeCastExpression' || node.type === 'AsExpression'
    ? unwrapCast(node.expression)
    : node;

const isModuleExports = (node) =>
  node.type === 'MemberExpression' &&
  node.object.type === 'Identifier' &&
  node.object.name === 'module' &&
  node.property.type === 'Identifier' &&
  node.property.name === 'exports';

const keyName = (key) => (key.type === 'Identifier' ? key.name : key.value);

// Returns [[exportName, { source, prop }], ...] in source order.
const extractGetters = (code) => {
  const ast = parseFlow(code);
  const entries = [];

  for (const statement of ast.body) {
    if (statement.type !== 'ExpressionStatement') continue;
    const expr = statement.expression;

    // module.exports = { get View() { ... }, ... }
    if (
      expr.type === 'AssignmentExpression' &&
      isModuleExports(expr.left)
    ) {
      const obj = unwrapCast(expr.right);
      if (obj.type !== 'ObjectExpression') continue;
      for (const prop of obj.properties) {
        if (prop.type !== 'Property' || prop.kind !== 'get') continue;
        const req = readGetter(prop.value);
        if (req) entries.push([keyName(prop.key), req]);
      }
    }

    // Object.defineProperty(module.exports, 'Touchable', { get() { ... } })
    if (
      expr.type === 'CallExpression' &&
      expr.callee.type === 'MemberExpression' &&
      expr.callee.object.name === 'Object' &&
      expr.callee.property.name === 'defineProperty' &&
      isModuleExports(expr.arguments[0]) &&
      expr.arguments[1]?.type === 'Literal' &&
      expr.arguments[2]?.type === 'ObjectExpression'
    ) {
      const getter = expr.arguments[2].properties.find(
        (p) => p.type === 'Property' && keyName(p.key) === 'get',
      );
      const req = getter && readGetter(getter.value);
      if (req) entries.push([expr.arguments[1].value, req]);
    }
  }

  return entries;
};

const generateReactNativeMap = async (version) => {
  const indexCode = await fetchText(`${CDN}@${version}/index.js`);

  return Object.fromEntries(
    extractGetters(indexCode).map(([name, { source, prop }]) => [
      name,
      [path.posix.normalize(source).replace(/^\.\//, ''), prop ?? '*'],
    ]),
  );
};

const downloadTarball = async (url, file) => {
  const res = await limited(() => fetch(url));
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  fs.writeFileSync(file, Buffer.from(await limited(() => res.arrayBuffer())));
};

// Resolves every export of the package's entry to the module defining it.
//
// `config` (see `scripts/packages/*.js`):
//   extract       - tarball paths to extract (default: `src`)
//   entry         - entry file relative to the package root
//   ignoreExports - ignore the package's `exports` field
const generatePackageMap = (packageName, config = {}) => async (version) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'direct-imports-maps-'));
  try {
    const root = path.join(tmp, 'node_modules', packageName);
    fs.mkdirSync(root, { recursive: true });

    const tarball = path.join(tmp, 'package.tgz');
    await downloadTarball(
      `https://registry.npmjs.org/${packageName}/-/${packageName.split('/').pop()}-${version}.tgz`,
      tarball,
    );
    execFileSync('tar', [
      '-xzf',
      tarball,
      '-C',
      root,
      '--strip-components=1',
      'package/package.json',
      ...(config.extract ?? ['src']).map((dir) => `package/${dir}`),
    ]);

    const { resolveImport, listExports, listSetup } = createPackageResolver(babel, {
      entry: config.entry,
      ignoreExports: config.ignoreExports,
    });
    const map = {};
    for (const name of listExports(packageName, tmp).sort()) {
      const resolved = resolveImport(packageName, tmp, name);
      if (!resolved) continue;
      const [source, exportName] = resolved;
      map[name] = [source.slice(packageName.length + 1), exportName];
    }

    // What the entry runs on load (skipped by direct imports): the plugin
    // imports it as a setup module, see `scripts/build-maps.js`.
    const setup = listSetup(packageName, tmp, (message) =>
      console.warn(`  ${packageName} ${version} setup: ${message}`),
    );
    if (setup.length > 0) map['#setup'] = setup;
    return map;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
};

const PACKAGES = {
  'react-native': {
    isSupported: ([major, minor]) => major === 0 && minor >= 70,
    generateMap: generateReactNativeMap,
  },
  'react-native-svg': {
    isSupported: ([major]) => major >= 15,
    generateMap: generatePackageMap('react-native-svg'),
  },
};

// One file per extra package in `scripts/packages/<name>.js` (`/` in scoped
// names becomes `__`):
//
//   module.exports = {
//     name: '@scope/pkg',
//     minVersion: '1.0.0',          // first supported stable release
//     extract: ['src'],             // optional, see generatePackageMap
//     entry: 'src/index.ts',        // optional
//     ignoreExports: false,         // optional
//   };
const PACKAGES_DIR = path.join(__dirname, 'packages');
if (fs.existsSync(PACKAGES_DIR)) {
  for (const file of fs.readdirSync(PACKAGES_DIR).sort()) {
    if (!file.endsWith('.js')) continue;
    const config = require(path.join(PACKAGES_DIR, file));
    const [major, minor, patch] = config.minVersion.split('.').map(Number);
    PACKAGES[config.name] = {
      isSupported: ([a, b, c]) =>
        a > major || (a === major && (b > minor || (b === minor && c >= patch))),
      generateMap: generatePackageMap(config.name, config),
    };
  }
}

const generatePackage = async (packageName, requestedVersions) => {
  const { isSupported, generateMap } = PACKAGES[packageName];
  const dir = path.join(MAPS_DIR, packageName);
  const versions =
    requestedVersions.length > 0
      ? requestedVersions
      : await getStableVersions(packageName, isSupported);

  fs.mkdirSync(dir, { recursive: true });
  console.log(`Generating maps for ${versions.length} ${packageName} versions`);

  let failed = 0;
  await mapLimit(versions, CONCURRENCY, async (version) => {
    try {
      const map = await generateMap(version);
      fs.writeFileSync(
        path.join(dir, `${version}.json`),
        JSON.stringify(map, null, 2) + '\n',
      );
      console.log(`✔ ${packageName} ${version} (${Object.keys(map).length} entries)`);
    } catch (error) {
      failed++;
      console.error(`✖ ${packageName} ${version}: ${error.message}`);
    }
  });

  return failed;
};

const main = async () => {
  const args = process.argv.slice(2);

  // `generate-maps [package] [versions...]`; bare versions mean react-native.
  let packageNames = Object.keys(PACKAGES);
  if (args[0] in PACKAGES) {
    packageNames = [args.shift()];
  } else if (args.length > 0) {
    packageNames = ['react-native'];
  }

  let failed = 0;
  for (const packageName of packageNames) {
    failed += await generatePackage(packageName, args);
  }

  if (failed > 0) process.exitCode = 1;
};

main();
