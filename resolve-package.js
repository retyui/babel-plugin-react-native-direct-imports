/**
 * Resolves named/default exports of an arbitrary package to the module that
 * actually defines them. Used at runtime for packages without a shipped map,
 * and by `scripts/generate-maps.js` to generate the maps of the ones that
 * have one, by statically following the ES re-exports of the
 * installed package's entry file ("barrel"):
 *
 *   // react-native-svg/src/index.ts
 *   export * from './ReactNativeSVG';
 *   export { default } from './ReactNativeSVG';
 *   // ...
 *   // react-native-svg/src/elements.ts
 *   import Defs from './elements/Defs';
 *   export { Defs };
 *
 *   resolveImport('react-native-svg', dir, 'Defs')
 *   // -> ['react-native-svg/src/elements/Defs', 'default']
 *
 * The entry file is picked like Metro does: `exports["."]` when the package has
 * an `exports` field, otherwise `react-native`, then `module`, then `main` of
 * its `package.json`. Names are resolved lazily, one at a time, so only the
 * files on the path to a name are parsed.
 *
 * With an `exports` field, the emitted path is the public specifier the file
 * is exposed as, not its location (`"./elements/*": "./src/elements/*.ts"`
 * turns `src/elements/Defs.ts` into `pkg/elements/Defs`). A file that no
 * `exports` entry exposes can't be imported from outside, so the import is
 * kept as it is.
 *
 * Supported: `export { a } from`, `export { default as a } from`,
 * `export * from`, `export * as ns from`, `import x from; export { x }`,
 * `export default <imported binding>` and local declarations. Types
 * (`export type`, interfaces, ...) are ignored. A name that can't be traced to
 * a file inside the package (bare specifiers, CommonJS, ...) resolves to
 * `null`, so the original import is kept.
 */

const fs = require('fs');
const nodePath = require('path');

const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs'];
const ENTRY_FIELDS = ['react-native', 'module', 'main'];

const isFile = (path) => {
  try {
    return fs.statSync(path).isFile();
  } catch {
    return false;
  }
};

// `./elements` may be `elements.ts` or `elements/index.ts` (files win, like
// in Node and Metro).
const resolveFile = (base) => {
  if (isFile(base)) return base;
  for (const ext of EXTENSIONS) {
    if (isFile(base + ext)) return base + ext;
  }
  for (const ext of EXTENSIONS) {
    const index = nodePath.join(base, `index${ext}`);
    if (isFile(index)) return index;
  }
  return null;
};

// Walks up from `fromDir` like Node's `node_modules` lookup, without going
// through `require.resolve` so packages with an `exports` field still work.
const findPackageRoot = (name, fromDir) => {
  for (let dir = fromDir; ; dir = nodePath.dirname(dir)) {
    const root = nodePath.join(dir, 'node_modules', name);
    if (isFile(nodePath.join(root, 'package.json'))) return root;
    if (nodePath.dirname(dir) === dir) return null;
  }
};

// Conditions a bundler like Metro matches in `exports`, in the order the
// package lists them.
const CONDITIONS = new Set(['react-native', 'import', 'module', 'default']);

// A target is a path, a list of fallbacks or an object of conditions.
const pickTarget = (target) => {
  if (typeof target === 'string') return target;
  if (Array.isArray(target)) {
    for (const item of target) {
      const picked = pickTarget(item);
      if (picked !== null) return picked;
    }
    return null;
  }
  if (target && typeof target === 'object') {
    for (const [condition, value] of Object.entries(target)) {
      if (!CONDITIONS.has(condition)) continue;
      const picked = pickTarget(value);
      if (picked !== null) return picked;
    }
  }
  return null;
};

// `exports` is a map of subpaths ("." or "./x"), or a bare target meaning ".".
const normalizeExports = (exportsField) => {
  if (exportsField === undefined || exportsField === null) return null;
  const isMap =
    typeof exportsField === 'object' &&
    !Array.isArray(exportsField) &&
    Object.keys(exportsField).some((key) => key.startsWith('.'));
  return isMap ? exportsField : { '.': exportsField };
};

const splitPattern = (pattern) => {
  const star = pattern.indexOf('*');
  return star === -1
    ? null
    : { prefix: pattern.slice(0, star), suffix: pattern.slice(star + 1) };
};

const matchPattern = (pattern, value) => {
  const parts = splitPattern(pattern);
  return parts &&
    value.length >= pattern.length &&
    value.startsWith(parts.prefix) &&
    value.endsWith(parts.suffix)
    ? value.slice(parts.prefix.length, value.length - parts.suffix.length)
    : null;
};

// Node's resolution of a subpath ("./elements/Defs") through `exports`:
// the file it points to ("./src/elements/Defs.ts"), or `null`.
const resolveExport = (exportsMap, subpath) => {
  if (Object.hasOwn(exportsMap, subpath) && !subpath.includes('*')) {
    return pickTarget(exportsMap[subpath]);
  }

  let best = null;
  for (const key of Object.keys(exportsMap)) {
    const captured = matchPattern(key, subpath);
    if (captured === null) continue;
    // The longest prefix wins.
    if (!best || splitPattern(key).prefix.length > best.prefixLength) {
      best = { key, captured, prefixLength: splitPattern(key).prefix.length };
    }
  }
  const target = best && pickTarget(exportsMap[best.key]);
  return target === null || target === undefined
    ? null
    : target.split('*').join(best.captured);
};

// The public subpath ("./elements/Defs") a file ("./src/elements/Defs.ts") is
// exposed as, or `null` when nothing exposes it. Candidates come from the
// entries pointing at the file; the winner has to resolve back to it.
const findExportedSubpath = (exportsMap, file) => {
  for (const [key, value] of Object.entries(exportsMap)) {
    if (key === '.' || !key.startsWith('./')) continue;
    const target = pickTarget(value);
    if (target === null) continue;

    let subpath = null;
    if (!target.includes('*')) {
      if (target === file && !key.includes('*')) subpath = key;
    } else {
      const captured = matchPattern(target, file);
      if (captured !== null && key.includes('*')) {
        subpath = key.split('*').join(captured);
      }
    }

    if (subpath !== null && resolveExport(exportsMap, subpath) === file) {
      return subpath;
    }
  }
  return null;
};

const parserPlugins = (file) => {
  if (file.endsWith('.ts')) return ['typescript'];
  if (file.endsWith('.tsx')) return ['typescript', 'jsx'];
  return ['jsx', 'flow'];
};

const isTypeOnly = (node) =>
  node.importKind === 'type' ||
  node.importKind === 'typeof' ||
  node.exportKind === 'type';

// `options` (used by the map generator, not at runtime):
//   entry         - entry file relative to the package root, instead of the
//                   one `package.json` points at
//   ignoreExports - ignore the `exports` field: paths are file locations, for
//                   packages whose deep paths are meant to be imported anyway
const createPackageResolver = (
  { types: t, parseSync, traverse },
  options = {},
) => {
  const nameOf = (node) => (t.isIdentifier(node) ? node.name : node.value);

  const analyses = new Map();

  // { locals: Set<name>, reexports: Map<name, {source, imported}>, stars: [source] }
  // `imported` is an export name of `source`, `'default'` or `'*'`.
  const analyze = (file) => {
    const cached = analyses.get(file);
    if (cached) return cached;

    const ast = parseSync(fs.readFileSync(file, 'utf8'), {
      filename: file,
      babelrc: false,
      configFile: false,
      sourceType: 'module',
      parserOpts: { plugins: parserPlugins(file) },
    });
    const { body } = ast.program;

    const info = { locals: new Set(), reexports: new Map(), stars: [] };
    const imports = new Map();
    const typeNames = new Set();

    for (const node of body) {
      if (!t.isImportDeclaration(node)) continue;
      for (const spec of node.specifiers) {
        if (isTypeOnly(node) || isTypeOnly(spec)) {
          typeNames.add(spec.local.name);
          continue;
        }
        imports.set(spec.local.name, {
          source: node.source.value,
          imported: t.isImportDefaultSpecifier(spec)
            ? 'default'
            : t.isImportNamespaceSpecifier(spec)
              ? '*'
              : nameOf(spec.imported),
        });
      }
    }

    // `export { X }` / `export default X`: X is either an import (a re-export)
    // or something declared in this file.
    const exportBinding = (exported, local) => {
      if (typeNames.has(local)) return;
      const imported = imports.get(local);
      if (imported) info.reexports.set(exported, imported);
      else info.locals.add(exported);
    };

    for (const node of body) {
      if (t.isExportAllDeclaration(node)) {
        if (!isTypeOnly(node)) info.stars.push(node.source.value);
      } else if (t.isExportDefaultDeclaration(node)) {
        const { declaration } = node;
        if (t.isIdentifier(declaration)) {
          exportBinding('default', declaration.name);
        } else if (
          !t.isTSInterfaceDeclaration(declaration) &&
          !t.isTSDeclareFunction(declaration)
        ) {
          info.locals.add('default');
        }
      } else if (t.isExportNamedDeclaration(node)) {
        if (isTypeOnly(node)) continue;

        if (node.source) {
          for (const spec of node.specifiers) {
            if (isTypeOnly(spec)) continue;
            info.reexports.set(nameOf(spec.exported), {
              source: node.source.value,
              imported: t.isExportNamespaceSpecifier(spec)
                ? '*'
                : t.isExportDefaultSpecifier(spec)
                  ? 'default'
                  : nameOf(spec.local),
            });
          }
          continue;
        }

        const { declaration } = node;
        if (declaration) {
          if (declaration.declare) continue;
          if (t.isVariableDeclaration(declaration)) {
            for (const name of Object.keys(t.getBindingIdentifiers(declaration))) {
              info.locals.add(name);
            }
          } else if (
            t.isFunctionDeclaration(declaration) ||
            t.isClassDeclaration(declaration) ||
            (t.isTSEnumDeclaration(declaration) && !declaration.const)
          ) {
            info.locals.add(declaration.id.name);
          }
          continue;
        }

        for (const spec of node.specifiers) {
          if (!isTypeOnly(spec)) {
            exportBinding(nameOf(spec.exported), spec.local.name);
          }
        }
      }
    }

    analyses.set(file, info);
    return info;
  };

  const resolveSource = (fromFile, source) =>
    source.startsWith('.')
      ? resolveFile(nodePath.resolve(nodePath.dirname(fromFile), source))
      : null;

  // Finds the file that defines `name` as seen from `file`:
  // `{ file, name }`, or `null` if it can't be traced.
  const lookup = (file, name, seen = new Set()) => {
    const key = `${file}\0${name}`;
    if (seen.has(key)) return null;
    seen.add(key);

    const info = analyze(file);
    if (info.locals.has(name)) return { file, name };

    const reexport = info.reexports.get(name);
    if (reexport) {
      const target = resolveSource(file, reexport.source);
      if (!target) return null;
      if (reexport.imported === '*') return { file: target, name: '*' };
      // Not traceable any further (e.g. a CommonJS file): the barrel itself
      // says the name comes from `target`.
      return (
        lookup(target, reexport.imported, seen) ?? {
          file: target,
          name: reexport.imported,
        }
      );
    }

    // `export *` never re-exports `default`.
    if (name !== 'default') {
      for (const source of info.stars) {
        const target = resolveSource(file, source);
        const found = target && lookup(target, name, seen);
        if (found) return found;
      }
    }

    return null;
  };

  const packages = new Map();

  const loadPackage = (name, fromDir) => {
    const cacheKey = `${name}\0${fromDir}`;
    const cached = packages.get(cacheKey);
    if (cached) return cached;

    const root = findPackageRoot(name, fromDir);
    if (!root) {
      throw new Error(
        `[react-native-direct-imports] Can't find the package "${name}" listed in \`packages\`, looked in node_modules from ${fromDir}`,
      );
    }

    const manifest = JSON.parse(
      fs.readFileSync(nodePath.join(root, 'package.json'), 'utf8'),
    );
    const exportsMap = options.ignoreExports
      ? null
      : normalizeExports(manifest.exports);
    const field =
      options.entry ??
      (exportsMap && pickTarget(exportsMap['.'])) ??
      ENTRY_FIELDS.map((key) => manifest[key]).find(
        (value) => typeof value === 'string',
      );
    const entry = resolveFile(nodePath.join(root, field ?? 'index'));
    if (!entry) {
      throw new Error(
        `[react-native-direct-imports] Can't find the entry file of "${name}" (${field ?? 'index'})`,
      );
    }

    const { locals, reexports, stars } = analyze(entry);
    if (locals.size + reexports.size + stars.length === 0) {
      throw new Error(
        `[react-native-direct-imports] "${name}" can't be resolved: its entry ${nodePath.relative(root, entry)} has no ES module exports (only packages that ship ES module sources or builds are supported)`,
      );
    }

    const loaded = { root, entry, exportsMap };
    packages.set(cacheKey, loaded);
    return loaded;
  };

  // Every name the package's entry exports (`'default'` included), however
  // it is reached. Used to generate maps.
  const listExports = (packageName, fromDir) => {
    const { entry } = loadPackage(packageName, fromDir);
    const names = new Set();
    const visited = new Set();

    const visit = (file, viaStar) => {
      if (visited.has(file)) return;
      visited.add(file);

      const info = analyze(file);
      for (const name of [...info.locals, ...info.reexports.keys()]) {
        // `export *` never re-exports `default`.
        if (!(viaStar && name === 'default')) names.add(name);
      }
      for (const source of info.stars) {
        const target = resolveSource(file, source);
        if (target) visit(target, true);
      }
    };

    visit(entry, false);
    return [...names];
  };

  // The import specifier of `file` from outside the package
  // (`'<package>/<path>'`), or `null` when its `exports` field hides it.
  const specifierOf = ({ root, exportsMap }, packageName, file) => {
    const relative = nodePath.relative(root, file).split(nodePath.sep).join('/');
    if (exportsMap) {
      const subpath = findExportedSubpath(exportsMap, `./${relative}`);
      return subpath === null ? null : `${packageName}/${subpath.slice(2)}`;
    }
    return `${packageName}/${relative.replace(/\.(?:[cm]?[jt]sx?)$/, '')}`;
  };

  const resolved = new Map();

  // Returns `['<package>/<path>', exportName]` for the module defining
  // `importedName` (`'default'` for the default export), or `null` if the
  // import should stay as it is.
  const resolveImport = (packageName, fromDir, importedName) => {
    const loaded = loadPackage(packageName, fromDir);
    const { entry } = loaded;

    const cacheKey = `${entry}\0${importedName}`;
    if (resolved.has(cacheKey)) return resolved.get(cacheKey);

    const origin = lookup(entry, importedName);
    let result = null;
    // Names declared in the entry file itself have nowhere else to go.
    if (origin && origin.file !== entry) {
      const specifier = specifierOf(loaded, packageName, origin.file);
      if (specifier !== null) result = [specifier, origin.name];
    }

    resolved.set(cacheKey, result);
    return result;
  };

  // The code the package's entry runs when it is loaded, which a direct
  // import skips, as lines of a standalone ES module (used to generate maps):
  //
  //   import './publicGlobals';
  //   import { initialize } from './init';
  //   export { View } from './View';
  //   const local = 1;
  //   initialize();
  //   // ->
  //   import 'pkg/src/publicGlobals';
  //   import { initialize } from 'pkg/src/init';
  //   initialize();
  //
  // Kept: bare imports, top-level expression statements (calls) that only
  // use imports and globals, and the imports those use. Everything else
  // (exports, declarations, statements using entry-local bindings) is dropped;
  // `warn` is called for each dropped statement that runs code.
  const listSetup = (packageName, fromDir, warn = () => {}) => {
    const loaded = loadPackage(packageName, fromDir);
    const { entry } = loaded;
    const code = fs.readFileSync(entry, 'utf8');
    const ast = parseSync(code, {
      filename: entry,
      babelrc: false,
      configFile: false,
      sourceType: 'module',
      parserOpts: { plugins: parserPlugins(entry) },
    });

    // `./x` -> 'pkg/x'; a file that only exists as `x.native.ts` / `x.ios.ts`
    // keeps the bare path, which Metro resolves per platform.
    const PLATFORMS = ['native', 'ios', 'android'];
    const setupSource = (source) => {
      if (!source.startsWith('.')) return source;
      const base = nodePath.resolve(nodePath.dirname(entry), source);
      const file = resolveFile(base);
      if (file) return specifierOf(loaded, packageName, file);
      const candidates = [base, nodePath.join(base, 'index')];
      for (const candidate of candidates) {
        for (const platform of PLATFORMS) {
          if (EXTENSIONS.some((ext) => isFile(`${candidate}.${platform}${ext}`))) {
            return specifierOf(loaded, packageName, `${candidate}.ts`);
          }
        }
      }
      return null;
    };

    // Names each top-level statement reads, and whether it reads a binding
    // declared in the entry itself (not an import).
    const usage = new Map();
    traverse(ast, {
      ReferencedIdentifier(path) {
        const statement = path.find((p) => p.parentPath?.isProgram());
        if (!statement) return;
        const binding = path.scope.getBinding(path.node.name);
        if (!binding || binding.scope !== path.scope.getProgramParent()) return;
        const entryUsage = usage.get(statement.node) ?? {
          imports: new Set(),
          usesLocals: false,
        };
        if (binding.kind === 'module') entryUsage.imports.add(path.node.name);
        else entryUsage.usesLocals = true;
        usage.set(statement.node, entryUsage);
      },
    });

    const imports = new Map(); // local name -> { source, specifier node }
    for (const node of ast.program.body) {
      if (!t.isImportDeclaration(node) || isTypeOnly(node)) continue;
      for (const spec of node.specifiers) {
        if (!isTypeOnly(spec)) {
          imports.set(spec.local.name, { source: node.source.value, spec });
        }
      }
    }

    const importLine = (source, spec) => {
      const local = spec.local.name;
      if (t.isImportDefaultSpecifier(spec)) {
        return `import ${local} from '${source}';`;
      }
      if (t.isImportNamespaceSpecifier(spec)) {
        return `import * as ${local} from '${source}';`;
      }
      const imported = nameOf(spec.imported);
      if (imported === local) return `import { ${local} } from '${source}';`;
      const name = t.isValidIdentifier(imported, false)
        ? imported
        : JSON.stringify(imported);
      return `import { ${name} as ${local} } from '${source}';`;
    };

    const lines = [];
    const imported = new Set();
    const where = (node) =>
      `${nodePath.relative(loaded.root, entry)}:${node.loc.start.line}`;

    for (const node of ast.program.body) {
      // import './publicGlobals';
      if (t.isImportDeclaration(node) && node.specifiers.length === 0) {
        if (isTypeOnly(node)) continue;
        const source = setupSource(node.source.value);
        if (source === null) {
          warn(`can't resolve side-effect import '${node.source.value}' (${where(node)})`);
          continue;
        }
        lines.push(`import '${source}';`);
        continue;
      }

      if (!t.isExpressionStatement(node)) continue;

      const { imports: names = new Set(), usesLocals = false } =
        usage.get(node) ?? {};
      if (usesLocals) {
        warn(`skipped, uses a binding declared in the entry (${where(node)})`);
        continue;
      }

      const needed = [];
      let resolvable = true;
      for (const name of names) {
        if (imported.has(name)) continue;
        const { source, spec } = imports.get(name);
        const resolvedSource = setupSource(source);
        if (resolvedSource === null) {
          resolvable = false;
          break;
        }
        needed.push([name, importLine(resolvedSource, spec)]);
      }
      if (!resolvable) {
        warn(`skipped, can't resolve one of its imports (${where(node)})`);
        continue;
      }

      const statement = code.slice(node.start, node.end);
      try {
        // The setup module is plain JavaScript.
        parseSync(statement, {
          babelrc: false,
          configFile: false,
          sourceType: 'module',
        });
      } catch {
        warn(`skipped, not plain JavaScript (${where(node)})`);
        continue;
      }

      for (const [name, line] of needed) {
        imported.add(name);
        lines.push(line);
      }
      lines.push(statement.endsWith(';') ? statement : `${statement};`);
    }

    return lines;
  };

  return { resolveImport, listExports, listSetup };
};

module.exports = { createPackageResolver, findPackageRoot };
