#!/usr/bin/env node
// Collects <results>/*/summary.json (written by run.mjs) into
// <results>/index.html and <results>/summary.md.
//
//   node benchmark/report.mjs [results-dir]

import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const resultsDir = path.resolve(process.argv[2] ?? path.join(here, '..', 'benchmark-results'));

const apps = fs
  .readdirSync(resultsDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && fs.existsSync(path.join(resultsDir, d.name, 'summary.json')))
  .map((d) => JSON.parse(fs.readFileSync(path.join(resultsDir, d.name, 'summary.json'), 'utf8')))
  .sort((a, b) => a.name.localeCompare(b.name));

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
const signedKb = (bytes) => `${bytes > 0 ? '+' : bytes < 0 ? '−' : ''}${kb(Math.abs(bytes))}`;
const variantIds = ['react-native', 'all'];
const variantTitle = { 'react-native': "`['react-native']`", all: 'All supported packages' };

const rows = apps.map((app) => {
  const cells = Object.fromEntries(
    variantIds.map((id) => {
      const c = app.compare.find((x) => x.variant === id)?.compare.summary;
      return [id, c && { delta: c.deltaInBytes, percent: c.deltaPercent, modules: c.after.modules - c.before.modules }];
    }),
  );
  const base = app.compare[0]?.compare.summary.before;
  return { app, base, cells };
});

// Markdown (job summary / PR comment).
const md = [
  '## babel-plugin-react-native-direct-imports: bundle size on real apps',
  '',
  `Plugin \`${apps[0]?.plugin ?? '?'}\`, platform \`${apps[0]?.platform ?? '?'}\`, minified Metro bundle as measured by react-native-bundle-discovery.`,
  '',
  `| App | RN | Without plugin | ${variantIds.map((id) => variantTitle[id]).join(' | ')} |`,
  `| --- | --- | ---: | ${variantIds.map(() => '---:').join(' | ')} |`,
  ...rows.map(({ app, base, cells }) => {
    const cell = (c) => (c ? `${signedKb(c.delta)} (${c.percent > 0 ? '+' : ''}${c.percent}%), ${c.modules > 0 ? '+' : ''}${c.modules} modules` : '—');
    return `| [${app.name}](https://github.com/${app.repo}/tree/${app.ref}) | ${app.reactNative} | ${base ? `${kb(base.sizeInBytes)}, ${base.modules} modules` : '—'} | ${variantIds.map((id) => cell(cells[id])).join(' | ')} |`;
  }),
  '',
  `"All supported packages" = every package with a shipped map that the app has installed (\`@sentry/*\` excluded): ${apps
    .map((a) => `${a.name}: ${a.variants.find((v) => v.id === 'all')?.packages.join(', ') ?? 'react-native only'}`)
    .join('; ')}.`,
  '',
].join('\n');
fs.writeFileSync(path.join(resultsDir, 'summary.md'), md);

// HTML index linking every bundle-discovery report.
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const htmlCell = (app, id, c) => {
  if (!c) return '<td class="num muted">—</td>';
  const cls = c.delta < 0 ? 'good' : c.delta > 0 ? 'bad' : '';
  return `<td class="num ${cls}"><a href="${esc(app.name)}/report-${id}/index.html">${esc(signedKb(c.delta))}</a><small>${c.percent > 0 ? '+' : ''}${c.percent}% · ${c.modules > 0 ? '+' : ''}${c.modules} modules</small></td>`;
};
const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Direct imports: bundle size on real apps</title>
<style>
  :root { color-scheme: light dark; --fg: #1a1a1a; --muted: #6b6b6b; --bg: #fff; --line: #e5e5e5; --good: #1a7f37; --bad: #cf222e; }
  @media (prefers-color-scheme: dark) { :root { --fg: #e6e6e6; --muted: #9a9a9a; --bg: #111; --line: #2a2a2a; --good: #3fb950; --bad: #f85149; } }
  body { font: 15px/1.5 system-ui, sans-serif; color: var(--fg); background: var(--bg); max-width: 1100px; margin: 40px auto; padding: 0 20px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  p { color: var(--muted); margin: 0 0 24px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { padding: 10px 12px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
  th { font-weight: 600; font-size: 13px; color: var(--muted); }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  td small { display: block; color: var(--muted); font-size: 12px; }
  .good a { color: var(--good); } .bad a { color: var(--bad); } .muted { color: var(--muted); }
  a { color: inherit; }
</style>
</head>
<body>
<h1>babel-plugin-react-native-direct-imports: bundle size on real apps</h1>
<p>Plugin ${esc(apps[0]?.plugin ?? '?')} · ${esc(apps[0]?.platform ?? '?')} · minified Metro bundle, measured with react-native-bundle-discovery. Each delta links to the full report (Compare tab: against the build without the plugin).</p>
<table>
<thead><tr><th>App</th><th>React Native</th><th>Bundler</th><th class="num">Without plugin</th><th class="num">packages: ['react-native']</th><th class="num">All supported packages</th></tr></thead>
<tbody>
${rows
  .map(
    ({ app, base, cells }) => `<tr>
<td><a href="https://github.com/${esc(app.repo)}/tree/${esc(app.ref)}">${esc(app.name)}</a><small>${esc(app.repo)}@${esc(app.ref.slice(0, 7))}</small></td>
<td>${esc(app.reactNative)}</td>
<td>${esc(app.bundler)}</td>
<td class="num">${base ? `${esc(kb(base.sizeInBytes))}<small>${base.modules} modules</small>` : '—'}</td>
${variantIds.map((id) => htmlCell(app, id, cells[id])).join('\n')}
</tr>`,
  )
  .join('\n')}
</tbody>
</table>
</body>
</html>
`;
fs.writeFileSync(path.join(resultsDir, 'index.html'), html);
console.log(md);
