const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const babel = require('@babel/core');
const plugin = require('..');

// A package laid out like `react-native-svg`: the entry (`react-native` field)
// is a chain of ES re-exports, `elements.ts` sits next to an `elements/`
// directory, and `fabric/` is a nested barrel.
const FILES = {
  'node_modules/fake-svg/package.json': JSON.stringify({
    main: 'lib/commonjs/index.js',
    module: 'lib/module/index.js',
    'react-native': 'src/index.ts',
  }),
  'node_modules/fake-svg/src/index.ts': `
    export * from './ReactNativeSVG';
    export { default } from './ReactNativeSVG';
    export const version = '1';
  `,
  'node_modules/fake-svg/src/ReactNativeSVG.ts': `
    import Shape from './elements/Shape';
    import { RNSVGCircle } from './fabric';
    import type { Middleware } from './xml';
    export { LocalSvg } from './deprecated';
    export type { CircleProps } from './elements/Circle';
    export { RNSVGCircle, Shape };
    export type { Middleware };
    export * from './elements';
    export * from './lib/types';
    export { default } from './elements';
  `,
  'node_modules/fake-svg/src/elements.ts': `
    import Circle from './elements/Circle';
    import Defs from './elements/Defs';
    import Svg from './elements/Svg';
    import { FeFuncA } from './elements/filters/FeComponentTransferFunction';
    import * as Utils from './utils';
    export { Circle, Defs, FeFuncA, Utils };
    export { Svg };
    export default Svg;
  `,
  'node_modules/fake-svg/src/elements/Circle.tsx':
    'export default class Circle {}',
  'node_modules/fake-svg/src/elements/Defs.tsx': 'export default class Defs {}',
  'node_modules/fake-svg/src/elements/Shape.tsx':
    'export default class Shape {}',
  'node_modules/fake-svg/src/elements/Svg.tsx': `
    export interface SvgProps {}
    export default class Svg {}
  `,
  'node_modules/fake-svg/src/elements/filters/FeComponentTransferFunction.tsx':
    'export class FeFuncA {}',
  'node_modules/fake-svg/src/utils/index.ts': 'export const noop = () => {};',
  'node_modules/fake-svg/src/fabric/index.ts':
    "export { default as RNSVGCircle } from './CircleNativeComponent';",
  'node_modules/fake-svg/src/fabric/CircleNativeComponent.ts':
    'export default {};',
  'node_modules/fake-svg/src/deprecated.tsx': 'export const LocalSvg = 1;',
  'node_modules/fake-svg/src/lib/types.ts': `
    export interface Matrix {}
    export const identity = 1;
  `,

  // `exports` aliases: files are exposed under other names, some are not
  // exposed at all, and the entry comes from the `react-native` condition.
  'node_modules/fake-exports/package.json': JSON.stringify({
    main: 'lib/index.js',
    exports: {
      '.': {
        types: './types/index.d.ts',
        'react-native': './src/index.ts',
        default: './lib/index.js',
      },
      './shapes/*': './src/elements/*.ts',
      './shapes/Star': null,
      './core': './src/core/Core.ts',
      './package.json': './package.json',
    },
  }),
  'node_modules/fake-exports/lib/index.js': 'module.exports = {};',
  'node_modules/fake-exports/src/index.ts': `
    export { Circle } from './elements/Circle';
    export { Star } from './elements/Star';
    export { default as Core } from './core/Core';
    export { Hidden } from './internal/Hidden';
  `,
  'node_modules/fake-exports/src/elements/Circle.ts': 'export class Circle {}',
  'node_modules/fake-exports/src/elements/Star.ts': 'export class Star {}',
  'node_modules/fake-exports/src/core/Core.ts': 'export default class Core {}',
  'node_modules/fake-exports/src/internal/Hidden.ts': 'export class Hidden {}',

  'node_modules/fake-exports-string/package.json': JSON.stringify({
    exports: './src/index.ts',
  }),
  'node_modules/fake-exports-string/src/index.ts':
    "export { A } from './A';",
  'node_modules/fake-exports-string/src/A.ts': 'export class A {}',

  'node_modules/fake-cjs/package.json': JSON.stringify({ main: 'index.js' }),
  'node_modules/fake-cjs/index.js': 'module.exports = { a: 1 };',
};

let dir;

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'direct-imports-'));
  for (const [file, content] of Object.entries(FILES)) {
    const target = path.join(dir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
});

after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const transform = (code, options = { packages: ['fake-svg'] }) =>
  babel
    .transformSync(code, {
      plugins: [[plugin, options]],
      parserOpts: { plugins: ['typescript'] },
      filename: path.join(dir, 'App.tsx'),
      babelrc: false,
      configFile: false,
    })
    .code.trim()
    .replace(/"/g, "'");

test('resolves default and named imports to the defining modules', () => {
  assert.strictEqual(
    transform("import Svg, { Defs, Circle } from 'fake-svg';"),
    [
      "import Svg from 'fake-svg/src/elements/Svg';",
      "import Defs from 'fake-svg/src/elements/Defs';",
      "import Circle from 'fake-svg/src/elements/Circle';",
    ].join('\n'),
  );
});

test('keeps aliases', () => {
  assert.strictEqual(
    transform("import { Defs as D, Svg as S } from 'fake-svg';"),
    [
      "import D from 'fake-svg/src/elements/Defs';",
      "import S from 'fake-svg/src/elements/Svg';",
    ].join('\n'),
  );
});

test('uses named imports for non-default exports', () => {
  assert.strictEqual(
    transform("import { FeFuncA, identity as id } from 'fake-svg';"),
    [
      "import { FeFuncA } from 'fake-svg/src/elements/filters/FeComponentTransferFunction';",
      "import { identity as id } from 'fake-svg/src/lib/types';",
    ].join('\n'),
  );
});

test('follows nested barrels to the defining module', () => {
  assert.strictEqual(
    transform("import { RNSVGCircle, LocalSvg } from 'fake-svg';"),
    [
      "import RNSVGCircle from 'fake-svg/src/fabric/CircleNativeComponent';",
      "import { LocalSvg } from 'fake-svg/src/deprecated';",
    ].join('\n'),
  );
});

test('resolves `export * as` / `import * as` re-exports to a namespace import', () => {
  assert.strictEqual(
    transform("import { Utils } from 'fake-svg';"),
    "import * as Utils from 'fake-svg/src/utils/index';",
  );
});

test('leaves unknown names and names declared in the entry itself', () => {
  assert.strictEqual(
    transform("import { Defs, Nope, version } from 'fake-svg';"),
    [
      "import { Nope, version } from 'fake-svg';",
      "import Defs from 'fake-svg/src/elements/Defs';",
    ].join('\n'),
  );
});

test('leaves type imports and type-only names', () => {
  const code = [
    "import type { SvgProps } from 'fake-svg';",
    "import { type Middleware, Defs } from 'fake-svg';",
  ].join('\n');
  assert.strictEqual(
    transform(code),
    [
      "import type { SvgProps } from 'fake-svg';",
      "import { type Middleware } from 'fake-svg';",
      "import Defs from 'fake-svg/src/elements/Defs';",
    ].join('\n'),
  );
});

test('keeps namespace imports', () => {
  const code = "import * as Svg from 'fake-svg';";
  assert.strictEqual(transform(code), code);
});

test('ignores packages that are not listed in `packages`', () => {
  const code = "import { Defs } from 'fake-svg';";
  assert.strictEqual(transform(code, { packages: [] }), code);
});

test('does not add extra interop with the CommonJS transform', () => {
  const { code } = babel.transformSync(
    "import Svg, { Defs } from 'fake-svg';\nexport const x = [Svg, Defs];",
    {
      plugins: [
        [plugin, { packages: ['fake-svg'] }],
        '@babel/plugin-transform-modules-commonjs',
      ],
      parserOpts: { plugins: ['typescript'] },
      filename: path.join(dir, 'App.tsx'),
      babelrc: false,
      configFile: false,
    },
  );
  assert.match(code, /require\("fake-svg\/src\/elements\/Svg"\)/);
  assert.match(code, /require\("fake-svg\/src\/elements\/Defs"\)/);
  assert.doesNotMatch(code, /require\("fake-svg"\)/);
});

test('rewrites react-native next to other packages', () => {
  assert.strictEqual(
    transform(
      "import { Defs } from 'fake-svg';\nimport { Systrace } from 'react-native';",
      { packages: ['fake-svg', 'react-native'] },
    ),
    [
      "import Defs from 'fake-svg/src/elements/Defs';",
      "const Systrace = require('react-native/Libraries/Performance/Systrace');",
    ].join('\n'),
  );
});

test('rewrites re-exports', () => {
  assert.strictEqual(
    transform(
      "export { Defs, default as Svg, FeFuncA as A, Utils } from 'fake-svg';",
    ),
    [
      "export { default as Defs } from 'fake-svg/src/elements/Defs';",
      "export { default as Svg } from 'fake-svg/src/elements/Svg';",
      "export { FeFuncA as A } from 'fake-svg/src/elements/filters/FeComponentTransferFunction';",
      "export * as Utils from 'fake-svg/src/utils/index';",
    ].join('\n'),
  );
});

test('rewrites a re-exported default', () => {
  assert.strictEqual(
    transform("export { default } from 'fake-svg';"),
    "export { default } from 'fake-svg/src/elements/Svg';",
  );
});

test('leaves unknown and type-only re-exports on the original export', () => {
  assert.strictEqual(
    transform(
      [
        "export { Defs, Nope, version } from 'fake-svg';",
        "export type { SvgProps } from 'fake-svg';",
        "export { type Middleware } from 'fake-svg';",
      ].join('\n'),
    ),
    [
      "export { Nope, version } from 'fake-svg';",
      "export { default as Defs } from 'fake-svg/src/elements/Defs';",
      "export type { SvgProps } from 'fake-svg';",
      "export { type Middleware } from 'fake-svg';",
    ].join('\n'),
  );
});

test('does not rewrite re-exports of packages that are not listed', () => {
  const code = "export { Defs } from 'fake-svg';";
  assert.strictEqual(transform(code, { packages: [] }), code);
});

test('re-exports work with the CommonJS transform', () => {
  const { code } = babel.transformSync("export { Defs, Svg } from 'fake-svg';", {
    plugins: [
      [plugin, { packages: ['fake-svg'] }],
      '@babel/plugin-transform-modules-commonjs',
    ],
    filename: path.join(dir, 'App.tsx'),
    babelrc: false,
    configFile: false,
  });
  assert.match(code, /require\("fake-svg\/src\/elements\/Defs"\)/);
  assert.match(code, /require\("fake-svg\/src\/elements\/Svg"\)/);
  assert.doesNotMatch(code, /require\("fake-svg"\)/);
});

test('exports field: emits the public specifier of an aliased file', () => {
  assert.strictEqual(
    transform("import { Circle, Core } from 'fake-exports';", {
      packages: ['fake-exports'],
    }),
    [
      "import { Circle } from 'fake-exports/shapes/Circle';",
      "import Core from 'fake-exports/core';",
    ].join('\n'),
  );
});

test('exports field: keeps imports of files that are not exposed or are excluded', () => {
  assert.strictEqual(
    transform("import { Hidden, Star } from 'fake-exports';", {
      packages: ['fake-exports'],
    }),
    "import { Hidden, Star } from 'fake-exports';",
  );
});

test('exports field: rewrites re-exports with the public specifier', () => {
  assert.strictEqual(
    transform("export { Circle } from 'fake-exports';", {
      packages: ['fake-exports'],
    }),
    "export { Circle } from 'fake-exports/shapes/Circle';",
  );
});

test('exports field: a string `exports` is the entry, and exposes no deep paths', () => {
  assert.strictEqual(
    transform("import { A } from 'fake-exports-string';", {
      packages: ['fake-exports-string'],
    }),
    "import { A } from 'fake-exports-string';",
  );
});

// Babel reformats untouched code, so compare without whitespace.
const squash = (code) => code.replace(/\s+/g, '');

test('require: destructuring becomes one direct require per name', () => {
  assert.strictEqual(
    transform("const { Svg, Defs: D } = require('fake-svg');"),
    [
      "const Svg = require('fake-svg/src/elements/Svg').default,",
      "  D = require('fake-svg/src/elements/Defs').default;",
    ].join('\n'),
  );
});

test('require: member usages of a binding get inline requires and the binding goes away', () => {
  assert.strictEqual(
    transform(
      [
        "const S = require('fake-svg');",
        'const a = new S.Svg();',
        "const b = S['Defs'];",
        'function f() { return S.FeFuncA; }',
        'S.default;',
      ].join('\n'),
    ),
    [
      "const a = new (require('fake-svg/src/elements/Svg').default)();",
      "const b = require('fake-svg/src/elements/Defs').default;",
      'function f() {',
      "  return require('fake-svg/src/elements/filters/FeComponentTransferFunction').FeFuncA;",
      '}',
      "require('fake-svg/src/elements/Svg').default;",
    ].join('\n'),
  );
});

test('require: JSX member tags of a binding get a variable each', () => {
  const transformJsx = (code) =>
    babel
      .transformSync(code, {
        plugins: [[plugin, { packages: ['fake-svg'] }]],
        parserOpts: { plugins: ['jsx'] },
        filename: path.join(dir, 'App.js'),
        babelrc: false,
        configFile: false,
      })
      .code.trim()
      .replace(/"/g, "'");

  assert.strictEqual(
    transformJsx(
      [
        "const S = require('fake-svg');",
        'module.exports = <S.Svg><S.Circle /></S.Svg>;',
      ].join('\n'),
    ),
    [
      "var _Svg = require('fake-svg/src/elements/Svg').default;",
      "var _Circle = require('fake-svg/src/elements/Circle').default;",
      'module.exports = <_Svg><_Circle /></_Svg>;',
    ].join('\n'),
  );

  // all or nothing, like the member access
  const unknown = [
    "const S = require('fake-svg');",
    'module.exports = <S.Svg><S.Nope /></S.Svg>;',
  ].join('\n');
  assert.strictEqual(squash(transformJsx(unknown)), squash(unknown));
});

test('require: rewrites `require(pkg).Name`', () => {
  assert.strictEqual(
    transform("const x = require('fake-svg').Circle;"),
    "const x = require('fake-svg/src/elements/Circle').default;",
  );
});

test('require: leaves everything alone when the binding is used any other way', () => {
  for (const code of [
    "const S = require('fake-svg');\nS.Svg;\nfn(S);", // escapes
    "const S = require('fake-svg');\nS.Svg;\nconst T = S;", // aliased
    "const S = require('fake-svg');\nS.Svg;\nS.Nope;", // unknown name
    "const S = require('fake-svg');\nS.Svg = 1;", // mutation
    "const S = require('fake-svg');\nS.Svg;\ndelete S.Defs;",
    "const S = require('fake-svg');\nS.Svg;\nconst { ...all } = S;",
    "const S = require('fake-svg');\nS.Svg;\nObject.keys(S);",
    "const S = require('fake-svg');\nS.Svg;\nS[name];", // dynamic
    "const S = require('fake-svg');", // unused
    "let S = require('fake-svg');\nS.Svg;\nS = null;", // reassigned
    "export const S = require('fake-svg');\nS.Svg;", // exported
  ]) {
    assert.strictEqual(squash(transform(code)), squash(code), code);
  }
});

test('require: leaves a destructuring alone when any property cannot be rewritten', () => {
  for (const code of [
    "const { Svg, ...rest } = require('fake-svg');",
    "const { Svg, Nope } = require('fake-svg');",
    "const { Svg = fallback } = require('fake-svg');",
    "const { [key]: x } = require('fake-svg');",
    "const { Svg: { a } } = require('fake-svg');",
  ]) {
    assert.strictEqual(squash(transform(code)), squash(code), code);
  }
});

test('require: does not touch unlisted packages or a shadowed `require`', () => {
  assert.strictEqual(
    transform("const { a } = require('other');"),
    "const {\n  a\n} = require('other');",
  );
  assert.strictEqual(
    transform("function f(require) { return require('fake-svg').Circle; }"),
    "function f(require) {\n  return require('fake-svg').Circle;\n}",
  );
});

test('require: `module.exports = require(pkg)` throws by default', () => {
  assert.throws(
    () => transform("module.exports = require('fake-svg');"),
    /is not allowed/,
  );
  assert.throws(
    () => transform("const S = require('fake-svg');\nS.Svg;\nmodule.exports = S;"),
    /is not allowed/,
  );
});

test('onModuleReexport: warn keeps the code and logs, silent only keeps the code', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const code = "module.exports = require('fake-svg');";

  assert.strictEqual(
    transform(code, { packages: ['fake-svg'], onModuleReexport: 'warn' }),
    code,
  );
  assert.strictEqual(warn.mock.callCount(), 1);
  assert.match(warn.mock.calls[0].arguments[0], /keeps the whole package/);

  assert.strictEqual(
    transform(code, { packages: ['fake-svg'], onModuleReexport: 'silent' }),
    code,
  );
  assert.strictEqual(warn.mock.callCount(), 1);
});

test('onModuleReexport: also controls `module.exports = require("react-native")`', () => {
  const code = "module.exports = require('react-native');";
  assert.throws(() => transform(code, { packages: ['react-native'] }), /is not allowed/);
  assert.strictEqual(transform(code, { packages: ['react-native'], onModuleReexport: 'silent' }), code);
});

test('onModuleReexport: also controls a re-exported react-native binding', () => {
  const code = "const RN = require('react-native');\nmodule.exports = RN;";
  assert.throws(
    () => transform(code, { packages: ['react-native'] }),
    /`module.exports = require\('react-native'\)` is not allowed/,
  );
  assert.strictEqual(transform(code, { packages: ['react-native'], onModuleReexport: 'silent' }), code);
});

test('onModuleReexport: rejects unknown values', () => {
  assert.throws(
    () => transform('1', { packages: [], onModuleReexport: 'nope' }),
    /`onModuleReexport` must be 'error', 'warn' or 'silent'/,
  );
});

test('throws when a listed package is not installed', () => {
  assert.throws(
    () => transform("import { a } from 'missing-pkg';", { packages: ['missing-pkg'] }),
    /Can't find the package "missing-pkg"/,
  );
});

test('throws when the entry has no ES module exports', () => {
  assert.throws(
    () => transform("import { a } from 'fake-cjs';", { packages: ['fake-cjs'] }),
    /has no ES module exports/,
  );
});

// `react-native-svg` ships maps, so the installed version picks the map and
// none of its files are read.
const transformSvg = (version, code) => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'direct-imports-svg-'));
  try {
    const root = path.join(project, 'node_modules', 'react-native-svg');
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: 'react-native-svg', version }),
    );
    return babel
      .transformSync(code, {
        plugins: [[plugin, { packages: ['react-native-svg'] }]],
        parserOpts: { plugins: ['typescript'] },
        filename: path.join(project, 'App.tsx'),
        babelrc: false,
        configFile: false,
      })
      .code.trim()
      .replace(/"/g, "'");
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
};

test('react-native-svg: rewrites imports with the map of the installed version', () => {
  assert.strictEqual(
    transformSvg(
      '15.16.2',
      "import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';",
    ),
    [
      "import Svg from 'react-native-svg/src/elements/Svg';",
      "import Defs from 'react-native-svg/src/elements/Defs';",
      "import LinearGradient from 'react-native-svg/src/elements/LinearGradient';",
      "import Path from 'react-native-svg/src/elements/Path';",
      "import Rect from 'react-native-svg/src/elements/Rect';",
      "import Stop from 'react-native-svg/src/elements/Stop';",
    ].join('\n'),
  );
});

test('react-native-svg: rewrites re-exports', () => {
  assert.strictEqual(
    transformSvg('15.16.2', "export { Defs, default } from 'react-native-svg';"),
    [
      "export { default as Defs } from 'react-native-svg/src/elements/Defs';",
      "export { default } from 'react-native-svg/src/elements/Svg';",
    ].join('\n'),
  );
});

test('react-native-svg: names stay absent outside their version window', () => {
  const code = "import { FeBlend, Defs } from 'react-native-svg';";
  // `FeBlend` was added in 15.5.0
  assert.strictEqual(
    transformSvg('15.4.0', code),
    [
      "import { FeBlend } from 'react-native-svg';",
      "import Defs from 'react-native-svg/src/elements/Defs';",
    ].join('\n'),
  );
  assert.strictEqual(
    transformSvg('15.5.0', code),
    [
      "import FeBlend from 'react-native-svg/src/elements/filters/FeBlend';",
      "import Defs from 'react-native-svg/src/elements/Defs';",
    ].join('\n'),
  );
});

test('react-native-svg: paths follow the installed version', () => {
  const code = "import { fetchText } from 'react-native-svg';";
  assert.strictEqual(
    transformSvg('15.5.0', code),
    "import { fetchText } from 'react-native-svg/src/xml';",
  );
  assert.strictEqual(
    transformSvg('15.6.0', code),
    "import { fetchText } from 'react-native-svg/src/utils/fetchData';",
  );
});

test('react-native-svg: falls back to the closest older map and ignores prereleases', () => {
  const code = "import { Defs } from 'react-native-svg';";
  const expected = "import Defs from 'react-native-svg/src/elements/Defs';";
  assert.strictEqual(transformSvg('99.0.0', code), expected);
  assert.strictEqual(transformSvg('15.99.0-rc.1', code), expected);
});

test('react-native-svg: throws for a version older than every known map', () => {
  assert.throws(
    () => transformSvg('14.1.0', "import { Defs } from 'react-native-svg';"),
    /No map for react-native-svg 14\.1\.0\. Available versions: 15\.0\.0/,
  );
});

test('react-native-svg: throws when it is not installed', () => {
  assert.throws(
    () =>
      babel.transformSync("import { Defs } from 'react-native-svg';", {
        plugins: [[plugin, { packages: ['react-native-svg'] }]],
        filename: path.join(dir, 'App.tsx'),
        babelrc: false,
        configFile: false,
      }),
    /Can't find the package "react-native-svg"/,
  );
});

// ---- the other packages with a shipped map ----

const transformWithMap = (packageName, version, code) => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'direct-imports-map-'));
  try {
    const root = path.join(project, 'node_modules', packageName);
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ name: packageName, version }),
    );
    return babel
      .transformSync(code, {
        plugins: [[plugin, { packages: [packageName] }]],
        parserOpts: { plugins: ['typescript'] },
        filename: path.join(project, 'App.tsx'),
        babelrc: false,
        configFile: false,
      })
      .code.trim()
      .replace(/"/g, "'");
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
};

test('shipped maps: react-native-reanimated (src)', () => {
  assert.strictEqual(
    transformWithMap(
      'react-native-reanimated',
      '4.8.0',
      "import { useSharedValue, withTiming } from 'react-native-reanimated';",
    ),
    [
      "import 'babel-plugin-react-native-direct-imports/setup/react-native-reanimated/0';",
      "import { useSharedValue } from 'react-native-reanimated/src/hook/useSharedValue';",
      "import { withTiming } from 'react-native-reanimated/src/animation/timing';",
    ].join('\n'),
  );
});

test('shipped maps: react-native-gesture-handler differs between 2.x and 3.x', () => {
  const code = "import { Swipeable } from 'react-native-gesture-handler';";
  assert.strictEqual(
    transformWithMap('react-native-gesture-handler', '2.33.1', code),
    [
      `import 'babel-plugin-react-native-direct-imports/setup/react-native-gesture-handler/${plugin.loadPackageSetup('react-native-gesture-handler', '2.33.1')}';`,
      "import Swipeable from 'react-native-gesture-handler/src/components/Swipeable';",
    ].join('\n'),
  );
  // not exported from the 3.x entry, so it stays
  assert.strictEqual(
    transformWithMap('react-native-gesture-handler', '3.5.1', code),
    code,
  );
});

test('shipped maps: scoped @sentry/core uses build/esm paths', () => {
  assert.strictEqual(
    transformWithMap(
      '@sentry/core',
      '10.0.0',
      "import { captureException, startSpan } from '@sentry/core';",
    ),
    [
      "import { captureException } from '@sentry/core/build/esm/exports';",
      "import { startSpan } from '@sentry/core/build/esm/tracing/trace';",
    ].join('\n'),
  );
});

test('shipped maps: @sentry/react-native uses dist/js paths', () => {
  assert.strictEqual(
    transformWithMap(
      '@sentry/react-native',
      '8.37.0',
      "import { init, wrap } from '@sentry/react-native';",
    ),
    [
      "import { init } from '@sentry/react-native/dist/js/sdk';",
      "import { wrap } from '@sentry/react-native/dist/js/sdk';",
    ].join('\n'),
  );
});

test('shipped maps: remaining packages resolve their well-known exports', () => {
  const cases = [
    ['react-native-skia', '3.13.1', 'Canvas'],
    ['react-native-screens', '4.30.1', 'enableScreens'],
    ['react-native-keyboard-controller', '1.24.0', 'KeyboardProvider'],
    ['react-native-notify-kit', '10.10.2', 'AndroidImportance'],
    ['@gorhom/bottom-sheet', '5.2.14', 'BottomSheetModal'],
  ];
  for (const [packageName, version, name] of cases) {
    const output = transformWithMap(
      packageName,
      version,
      `import { ${name} } from '${packageName}';`,
    );
    assert.match(output, new RegExp(`from '${packageName}/src/`), packageName);
  }
});

// ---- setup modules ----

test('listSetup: keeps bare imports and top-level calls with the imports they use', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'direct-imports-setup-'));
  try {
    const files = {
      'node_modules/fake-setup/package.json': JSON.stringify({
        'react-native': 'src/index.ts',
      }),
      'node_modules/fake-setup/src/index.ts': `
        'use strict';
        import './globals';
        import type { T } from './types';
        import { initialize, unused } from './init';
        import * as Registry from './registry';
        import Platform from 'react-native';
        export { View } from './View';
        export * from './more';
        const local = { start() {} };
        initialize(Platform.OS);
        Registry.register(globalThis.__DEV__);
        local.start();
        export default local;
      `,
      'node_modules/fake-setup/src/globals.ts': 'globalThis.x = 1;',
      'node_modules/fake-setup/src/init.native.ts': 'export const initialize = () => {}; export const unused = 1;',
      'node_modules/fake-setup/src/registry.ts': 'export const register = () => {};',
      'node_modules/fake-setup/src/View.ts': 'export const View = 1;',
      'node_modules/fake-setup/src/more.ts': 'export const more = 1;',
      'node_modules/fake-setup/src/types.ts': 'export type T = 1;',
    };
    for (const [file, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), content);
    }

    const { createPackageResolver } = require('../resolve-package');
    const warnings = [];
    const lines = createPackageResolver(babel).listSetup(
      'fake-setup',
      root,
      (message) => warnings.push(message),
    );

    assert.deepStrictEqual(lines, [
      "import 'fake-setup/src/globals';",
      // `init` only exists as `init.native.ts`: Metro picks the platform file
      "import { initialize } from 'fake-setup/src/init';",
      "import Platform from 'react-native';",
      'initialize(Platform.OS);',
      "import * as Registry from 'fake-setup/src/registry';",
      'Registry.register(globalThis.__DEV__);',
    ]);
    // `local.start()` uses a binding declared in the entry
    assert.strictEqual(warnings.length, 1);
    assert.match(warnings[0], /declared in the entry/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

const REANIMATED_SETUP = /^import 'babel-plugin-react-native-direct-imports\/setup\/react-native-reanimated\/\d+';$/;

test('setup: the first rewrite of a package with setup adds its setup module, once per file', () => {
  const output = transformWithMap(
    'react-native-reanimated',
    '4.8.0',
    [
      "import { useSharedValue } from 'react-native-reanimated';",
      "import { withTiming } from 'react-native-reanimated';",
    ].join('\n'),
  ).split('\n');

  assert.match(output[0], REANIMATED_SETUP);
  assert.strictEqual(output.filter((line) => line.includes('/setup/')).length, 1);
  assert.deepStrictEqual(output.slice(1), [
    "import { useSharedValue } from 'react-native-reanimated/src/hook/useSharedValue';",
    "import { withTiming } from 'react-native-reanimated/src/animation/timing';",
  ]);
});

test('setup: goes right before the first rewritten import, after the imports above it', () => {
  const output = transformWithMap(
    'react-native-reanimated',
    '4.8.0',
    [
      "import './polyfills';",
      "import { View } from './View';",
      "import { useSharedValue } from 'react-native-reanimated';",
    ].join('\n'),
  ).split('\n');

  assert.deepStrictEqual(output.slice(0, 2), [
    "import './polyfills';",
    "import { View } from './View';",
  ]);
  assert.match(output[2], REANIMATED_SETUP);
  assert.strictEqual(
    output[3],
    "import { useSharedValue } from 'react-native-reanimated/src/hook/useSharedValue';",
  );
});

test('setup: a require() binding gets it before its declaration', () => {
  const output = transformWithMap(
    'react-native-reanimated',
    '4.8.0',
    [
      "require('./polyfills');",
      "const Reanimated = require('react-native-reanimated');",
      'function useIt() { return Reanimated.useSharedValue(0); }',
    ].join('\n'),
  ).split('\n');

  assert.strictEqual(output[0], "require('./polyfills');");
  assert.match(output[1], /^require\('babel-plugin-react-native-direct-imports\/setup\/react-native-reanimated\/\d+'\);$/);
});

test('setup: a conditional or lazy require() only runs the setup when it runs', () => {
  const output = transformWithMap(
    'react-native-gesture-handler',
    '2.20.0',
    [
      'if (cond) {',
      "  require('react-native-gesture-handler').Gesture;",
      '}',
      'function later() {',
      "  return require('react-native-gesture-handler').Gesture;",
      '}',
    ].join('\n'),
  );
  const setup = "require('babel-plugin-react-native-direct-imports/setup/react-native-gesture-handler/0')";
  assert.doesNotMatch(output, /^require\(/m);
  assert.strictEqual(output.split(`(${setup}, require('react-native-gesture-handler/src/`).length, 3);
});

test('setup: a top-level require() covers the later rewrites of the file', () => {
  const output = transformWithMap(
    'react-native-gesture-handler',
    '2.20.0',
    [
      "const { Gesture } = require('react-native-gesture-handler');",
      "if (cond) require('react-native-gesture-handler').GestureDetector;",
    ].join('\n'),
  );
  assert.strictEqual(output.split('/setup/').length, 2);
  assert.match(output.split('\n')[0], /^require\('babel-plugin-react-native-direct-imports\/setup\//);
});

test('setup: CommonJS files get a require() of the setup module', () => {
  const output = transformWithMap(
    'react-native-reanimated',
    '4.8.0',
    "const { useSharedValue } = require('react-native-reanimated');",
  ).split('\n');

  assert.match(
    output[0],
    /^require\('babel-plugin-react-native-direct-imports\/setup\/react-native-reanimated\/\d+'\);$/,
  );
  assert.strictEqual(
    output[1],
    "const useSharedValue = require('react-native-reanimated/src/hook/useSharedValue').useSharedValue;",
  );
});

test('setup: JSX member tags get the setup first, then their variable', () => {
  const transformJsx = (code) => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'direct-imports-jsx-'));
    try {
      const root = path.join(project, 'node_modules', 'react-native-reanimated');
      fs.mkdirSync(root, { recursive: true });
      fs.writeFileSync(
        path.join(root, 'package.json'),
        JSON.stringify({ name: 'react-native-reanimated', version: '4.8.0' }),
      );
      return babel
        .transformSync(code, {
          plugins: [[plugin, { packages: ['react-native-reanimated'] }]],
          parserOpts: { plugins: ['jsx'] },
          filename: path.join(project, 'App.js'),
          babelrc: false,
          configFile: false,
        })
        .code.trim()
        .replace(/"/g, "'");
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  };

  const output = transformJsx(
    [
      "const R = require('react-native-reanimated');",
      'module.exports = <R.BounceIn />;',
    ].join('\n'),
  ).split('\n');

  assert.match(
    output[0],
    /^require\('babel-plugin-react-native-direct-imports\/setup\/react-native-reanimated\/\d+'\);$/,
  );
  assert.match(
    output[1],
    /^var _BounceIn = require\('react-native-reanimated\/src\/.*'\)\.BounceIn;$/,
  );
  assert.strictEqual(output[2], 'module.exports = <_BounceIn />;');
});

test('setup: re-exports add it too', () => {
  const output = transformWithMap(
    'react-native-gesture-handler',
    '3.5.1',
    "export { GestureDetector } from 'react-native-gesture-handler';",
  ).split('\n');
  assert.match(output[0], /\/setup\/react-native-gesture-handler\/\d+'/);
});

test('setup: nothing is added when nothing is rewritten, or the package has no setup', () => {
  // only a type import: nothing rewritten
  assert.strictEqual(
    transformWithMap(
      'react-native-reanimated',
      '4.8.0',
      "import type { SharedValue } from 'react-native-reanimated';",
    ),
    "import type { SharedValue } from 'react-native-reanimated';",
  );
  assert.doesNotMatch(
    transformWithMap('react-native-svg', '15.16.2', "import { Defs } from 'react-native-svg';"),
    /\/setup\//,
  );
});

test('setup: the shipped setup module runs the entry setup', () => {
  const index = plugin.loadPackageSetup('react-native-reanimated', '4.8.0');
  const content = fs.readFileSync(
    path.join(__dirname, '..', 'setup', 'react-native-reanimated', `${index}.js`),
    'utf8',
  );
  assert.match(content, /import 'react-native-reanimated\/src\/publicGlobals';/);
  assert.match(content, /\ninitializeReanimatedModule\(ReanimatedModule\);/);
  assert.doesNotMatch(content, /from 'react-native-reanimated'/);
});
