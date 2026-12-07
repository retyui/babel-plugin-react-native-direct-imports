#!/usr/bin/env node
// Builds the JS bundle of a real app with and without the plugin and writes
// react-native-bundle-discovery reports for each variant.
//
//   node benchmark/run.mjs <app-name> [--work <dir>] [--out <dir>] [--skip-clone] [--skip-install]
//                                     [--tarball <plugin.tgz>] [--max-workers <n>]
//
// Apps are configured in benchmark/apps/<app-name>.json:
//   repo, ref, appDir, install (runs in the repo root), bundler ("expo" | "react-native"),
//   entry, env?, preBundle? (shell command run in the repo root after install)
//
// The app's own babel.config / metro.config stay as they are: metro.config is
// wrapped (original renamed next to it) to add the bundle-discovery serializer
// and a babel transformer that adds this plugin through Metro's `plugins` arg.

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';

const here = path.dirname(new URL(import.meta.url).pathname);
const pluginRoot = path.resolve(here, '..');
const appsDir = path.join(here, 'apps');
const appNames = fs.readdirSync(appsDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
const tools = {
  'react-native-bundle-discovery': '2.13.0',
  'react-native-bundle-discovery-ui': '2.13.0',
  'react-native-bundle-discovery-cli': '2.13.0',
};

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    // Outside of this repo, so the apps don't resolve this repo's node_modules.
    work: { type: 'string', default: path.join(os.tmpdir(), 'direct-imports-bench') },
    out: { type: 'string', default: path.join(pluginRoot, 'benchmark-results') },
    platform: { type: 'string', default: 'android' },
    'skip-clone': { type: 'boolean', default: false },
    'skip-install': { type: 'boolean', default: false },
    // A packed plugin to use instead of running `npm pack` (which rewrites maps.json in this repo).
    tarball: { type: 'string' },
    'max-workers': { type: 'string' },
  },
});

if (!appNames.includes(positionals[0])) {
  console.error(`Usage: run.mjs <app>. Apps: ${appNames.join(', ')}`);
  process.exit(1);
}
const app = { name: positionals[0], ...JSON.parse(fs.readFileSync(path.join(appsDir, `${positionals[0]}.json`), 'utf8')) };

const work = path.resolve(values.work);
const repoDir = path.join(work, 'apps', app.name);
const appDir = path.join(repoDir, app.appDir);
const toolsDir = path.join(work, 'tools');
const outDir = path.join(path.resolve(values.out), app.name);
// Raw reports are big (they include module code), keep them out of the uploaded results.
const statsDir = path.join(work, 'stats', app.name);
const benchDir = path.join(appDir, '.direct-imports-bench');

const sh = (cmd, opts = {}) => {
  console.log(`\n$ ${cmd}${opts.cwd ? `   (in ${path.relative(work, opts.cwd) || '.'})` : ''}`);
  return execSync(cmd, { stdio: 'inherit', ...opts });
};
const step = (msg) => console.log(`\n=== [${app.name}] ${msg}`);

// 1. Tools: bundle-discovery serializer, UI and CLI, outside of the app.
step('tools');
fs.mkdirSync(toolsDir, { recursive: true });
if (!fs.existsSync(path.join(toolsDir, 'package.json'))) {
  fs.writeFileSync(path.join(toolsDir, 'package.json'), '{"private":true}');
}
const toolSpecs = Object.entries(tools).map(([n, v]) => `${n}@${v}`);
const toolsOk = Object.entries(tools).every(([n, v]) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(toolsDir, 'node_modules', n, 'package.json'), 'utf8')).version === v;
  } catch {
    return false;
  }
});
if (!toolsOk) sh(`npm install --no-audit --no-fund --no-save ${toolSpecs.join(' ')}`, { cwd: toolsDir });
const bin = (name) => path.join(toolsDir, 'node_modules', '.bin', name);

// 2. The plugin, packed like it is published.
let tarball = values.tarball && path.resolve(values.tarball);
if (!tarball) {
  step('pack plugin');
  const packDir = path.join(work, 'pack', app.name);
  fs.rmSync(packDir, { recursive: true, force: true });
  fs.mkdirSync(packDir, { recursive: true });
  sh(`npm pack --pack-destination "${packDir}" --silent`, { cwd: pluginRoot });
  tarball = path.join(packDir, fs.readdirSync(packDir).find((f) => f.endsWith('.tgz')));
}

// 3. Clone at the pinned commit.
if (!values['skip-clone']) {
  step(`clone ${app.repo}@${app.ref.slice(0, 10)}`);
  fs.rmSync(repoDir, { recursive: true, force: true });
  fs.mkdirSync(repoDir, { recursive: true });
  sh('git init -q', { cwd: repoDir });
  sh(`git remote add origin https://github.com/${app.repo}.git`, { cwd: repoDir });
  sh(`git fetch -q --depth 1 origin ${app.ref}`, { cwd: repoDir });
  sh('git -c advice.detachedHead=false checkout -q FETCH_HEAD', { cwd: repoDir });
}

// 4. Install.
if (!values['skip-install']) {
  step('install');
  sh(app.install, { cwd: repoDir, env: { ...process.env, CI: '1', HUSKY: '0', ...app.env } });
}
if (app.preBundle) {
  step('preBundle');
  sh(app.preBundle, { cwd: repoDir, env: { ...process.env, CI: '1', ...app.env } });
}

// 5. Put the plugin into the app's node_modules (setup modules are imported
//    by package name, so Metro must resolve it from the app).
step('inject');
const pluginDest = path.join(appDir, 'node_modules', 'babel-plugin-react-native-direct-imports');
fs.rmSync(pluginDest, { recursive: true, force: true });
fs.mkdirSync(pluginDest, { recursive: true });
sh(`tar -xzf "${tarball}" -C "${pluginDest}" --strip-components 1`);

const appRequire = createRequire(path.join(appDir, 'package.json'));
const resolveFromApp = (id) => {
  try {
    return appRequire.resolve(id);
  } catch {
    return null;
  }
};
const installedVersion = (pkg) => {
  // Not every package exports ./package.json, so walk node_modules by hand.
  let dir = appDir;
  for (;;) {
    const p = path.join(dir, 'node_modules', pkg, 'package.json');
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8')).version;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
};

// Wrap metro.config.{js,cjs}; keep the original next to it.
fs.mkdirSync(benchDir, { recursive: true });
const metroNames = ['metro.config.js', 'metro.config.cjs'];
const existing = metroNames.find((n) => fs.existsSync(path.join(appDir, n)));
const originalMetro = path.join(benchDir, 'metro.config.original.cjs');
if (fs.existsSync(path.join(benchDir, 'wrapped'))) {
  // Already wrapped by an earlier run with --skip-clone.
} else if (existing) {
  fs.renameSync(path.join(appDir, existing), path.join(appDir, `${existing}.bench-original`));
  fs.writeFileSync(originalMetro, `module.exports = require(${JSON.stringify(path.join(appDir, `${existing}.bench-original`))});\n`);
} else {
  if (['.ts', '.mjs'].some((e) => fs.existsSync(path.join(appDir, `metro.config${e}`)))) {
    throw new Error('metro.config.ts / .mjs is not supported yet');
  }
  const defaults = app.bundler === 'expo' ? 'expo/metro-config' : '@react-native/metro-config';
  fs.writeFileSync(
    originalMetro,
    `module.exports = require(${JSON.stringify(resolveFromApp(defaults))}).getDefaultConfig(${JSON.stringify(appDir)});\n`,
  );
}
fs.writeFileSync(path.join(benchDir, 'wrapped'), '');

const transformerPath = path.join(benchDir, 'transformer.cjs');
fs.writeFileSync(
  path.join(appDir, existing ?? 'metro.config.js'),
  `// Generated by babel-plugin-react-native-direct-imports/benchmark. Original: ${existing ?? '(none)'}.bench-original
const fs = require('fs');
const { createSerializer } = require(${JSON.stringify(path.join(toolsDir, 'node_modules', 'react-native-bundle-discovery'))});

const load = (m) => (m && m.__esModule ? m.default : m);

module.exports = async (...args) => {
  let config = load(require(${JSON.stringify(originalMetro)}));
  if (typeof config === 'function') config = await config(...args);
  config = await config;
  const upstream = (config.transformer && config.transformer.babelTransformerPath) ||
    require.resolve('metro-babel-transformer', { paths: [__dirname] });
  fs.writeFileSync(${JSON.stringify(path.join(benchDir, 'upstream.json'))}, JSON.stringify(upstream));
  return {
    ...config,
    // No transform cache: every variant must be transformed from scratch.
    cacheStores: [],
    transformer: { ...config.transformer, babelTransformerPath: ${JSON.stringify(transformerPath)} },
    serializer: {
      ...config.serializer,
      customSerializer: createSerializer({
        projectRoot: ${JSON.stringify(repoDir)},
        outputJsonPath: process.env.DIRECT_IMPORTS_BENCH_STATS,
        serializer: config.serializer && config.serializer.customSerializer,
        fetchPackagesMetadata: false,
      }),
    },
  };
};
`,
);

fs.writeFileSync(
  transformerPath,
  `// Adds the plugin to the app's own babel transformer.
const upstream = require(require(${JSON.stringify(path.join(benchDir, 'upstream.json'))}));
const pluginPath = ${JSON.stringify(pluginDest)};
const packages = JSON.parse(process.env.DIRECT_IMPORTS_BENCH_PACKAGES || '[]');

module.exports = {
  ...upstream,
  transform(args) {
    if (!packages.length) return upstream.transform(args);
    return upstream.transform({
      ...args,
      plugins: [...(args.plugins || []), [pluginPath, { packages, onModuleReexport: 'warn' }]],
    });
  },
  getCacheKey(...args) {
    return [upstream.getCacheKey ? upstream.getCacheKey(...args) : '', JSON.stringify(packages)].join('$');
  },
};
`,
);

// 6. Variants.
const maps = JSON.parse(fs.readFileSync(path.join(pluginDest, 'maps.json'), 'utf8'));
const cmpVersion = (a, b) => {
  const pa = a.split(/[.-]/).map(Number);
  const pb = b.split(/[.-]/).map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
};
const supported = Object.keys(maps).filter((pkg) => {
  // @sentry/* deep paths need Metro package exports off, which changes the app's config.
  if (pkg.startsWith('@sentry/')) return false;
  const v = installedVersion(pkg);
  return v && cmpVersion(v, maps[pkg].versions[0]) >= 0;
});
const variants = [
  { id: 'baseline', label: 'Without plugin', packages: [] },
  { id: 'react-native', label: "packages: ['react-native']", packages: ['react-native'] },
];
if (supported.length > 1) {
  variants.push({ id: 'all', label: 'All supported packages', packages: supported });
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.rmSync(statsDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(statsDir, { recursive: true });
const bundleDir = path.join(work, 'bundles', app.name);
fs.mkdirSync(bundleDir, { recursive: true });

for (const variant of variants) {
  step(`bundle: ${variant.id} ${JSON.stringify(variant.packages)}`);
  const bundleOut = path.join(bundleDir, `${variant.id}.${values.platform}.jsbundle`);
  const common = `--platform ${values.platform} --dev false --entry-file ${app.entry} --bundle-output "${bundleOut}" --assets-dest "${bundleDir}/assets" --reset-cache${values['max-workers'] ? ` --max-workers ${values['max-workers']}` : ''}`;
  const cmd =
    app.bundler === 'expo' ? `npx expo export:embed ${common}` : `npx react-native bundle ${common}`;
  sh(cmd, {
    cwd: appDir,
    env: {
      ...process.env,
      ...app.env,
      NODE_ENV: 'production',
      CI: '1',
      // The serializer lives in the tools dir; its `metro` peer comes from the app.
      NODE_PATH: [path.join(appDir, 'node_modules'), path.join(repoDir, 'node_modules'), process.env.NODE_PATH]
        .filter(Boolean)
        .join(path.delimiter),
      DIRECT_IMPORTS_BENCH_STATS: path.join(statsDir, `${variant.id}.json`),
      DIRECT_IMPORTS_BENCH_PACKAGES: JSON.stringify(variant.packages),
    },
  });
  variant.bundleBytes = fs.statSync(bundleOut).size;
}

// 7. Reports.
step('reports');
const results = [];
const baseStats = path.join(statsDir, 'baseline.json');
for (const variant of variants.slice(1)) {
  const stats = path.join(statsDir, `${variant.id}.json`);
  const json = execSync(`"${bin('react-native-bundle-discovery-cli')}" compare --before "${baseStats}" --after "${stats}" --format json`, {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_ACTIONS: '' },
  });
  fs.writeFileSync(path.join(outDir, `compare-${variant.id}.json`), json);
  const md = execSync(`"${bin('react-native-bundle-discovery-cli')}" compare --before "${baseStats}" --after "${stats}" --format markdown --limit 30`, {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_ACTIONS: '' },
  });
  fs.writeFileSync(path.join(outDir, `compare-${variant.id}.md`), md);
  sh(`"${bin('react-native-bundle-discovery-ui')}" build "${stats}" --compare "${baseStats}" --output "${path.join(outDir, `report-${variant.id}`)}"`);
  results.push({ variant: variant.id, compare: JSON.parse(json) });
}

const summary = {
  name: app.name,
  repo: app.repo,
  ref: app.ref,
  bundler: app.bundler,
  platform: values.platform,
  reactNative: installedVersion('react-native'),
  plugin: JSON.parse(fs.readFileSync(path.join(pluginDest, 'package.json'), 'utf8')).version,
  variants: variants.map(({ id, label, packages, bundleBytes }) => ({ id, label, packages, bundleBytes })),
  compare: results,
};
fs.writeFileSync(path.join(outDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
step(`done → ${outDir}`);
for (const v of summary.variants) console.log(`  ${v.id.padEnd(14)} ${(v.bundleBytes / 1024).toFixed(1).padStart(10)} KB`);
