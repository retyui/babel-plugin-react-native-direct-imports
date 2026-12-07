const { test } = require('node:test');
const assert = require('node:assert');
const babel = require('@babel/core');
const plugin = require('..');

// `react-native` is only rewritten when listed in `packages`.
const withRN = (p) => (api, options) => p(api, { packages: ['react-native'], ...options });
const rn = withRN(plugin);

// Runs `run` with the path of a file in a project that has `react-native`
// `version` installed (none when `version` is null).
const withReactNative = (version, run) => {
  const os = require('node:os');
  const fs = require('node:fs');
  const path = require('node:path');
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'direct-imports-rn-'));
  try {
    if (version) {
      const root = path.join(project, 'node_modules', 'react-native');
      fs.mkdirSync(root, { recursive: true });
      fs.writeFileSync(
        path.join(root, 'package.json'),
        JSON.stringify({ name: 'react-native', version }),
      );
    }
    return run(path.join(project, 'App.js'));
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
  }
};

const transformAt = (filename, code, options = {}) =>
  babel.transformSync(code, {
    plugins: [[rn, options]],
    filename,
    babelrc: false,
    configFile: false,
  }).code;

const transform = (code) =>
  babel
    .transformSync(code, {
      plugins: [rn],
      parserOpts: { plugins: ['typescript'] },
      babelrc: false,
      configFile: false,
    })
    .code.trim()
    .replace(/"/g, "'");

test('rewrites default, named and namespace exports', () => {
  assert.strictEqual(
    transform(
      "import { View, AppRegistry, Systrace } from 'react-native';",
    ),
    [
      "const View = require('react-native/Libraries/Components/View/View').default;",
      "const AppRegistry = require('react-native/Libraries/ReactNative/AppRegistry').AppRegistry;",
      "const Systrace = require('react-native/Libraries/Performance/Systrace');",
    ].join('\n'),
  );
});

test('keeps aliases', () => {
  assert.strictEqual(
    transform("import { Text as RNText } from 'react-native';"),
    "const RNText = require('react-native/Libraries/Text/Text').default;",
  );
});

test('leaves unknown names on the original import', () => {
  assert.strictEqual(
    transform("import { View, SomethingUnknown } from 'react-native';"),
    [
      "import { SomethingUnknown } from 'react-native';",
      "const View = require('react-native/Libraries/Components/View/View').default;",
    ].join('\n'),
  );
});

const transformFlow = (code) =>
  babel
    .transformSync(code, {
      plugins: [rn],
      parserOpts: { plugins: ['flow'] },
      babelrc: false,
      configFile: false,
    })
    .code.replace(/"/g, "'");

// @react-native-picker/picker/js/PickerAndroid.android.js
test('drops names that are only used in Flow types', () => {
  const code = transformFlow(
    [
      "import { findNodeHandle, NativeSyntheticEvent } from 'react-native';",
      'type Props = { onBlur?: (e: NativeSyntheticEvent<void>) => mixed };',
      'class C implements NativeSyntheticEvent {}',
      'findNodeHandle(null);',
    ].join('\n'),
  );
  assert.doesNotMatch(code, /from 'react-native'/);
  assert.match(
    code,
    /const findNodeHandle = require\('react-native\/Libraries\/ReactNative\/RendererProxy'\)\.findNodeHandle;/,
  );

  assert.doesNotMatch(
    transformFlow(
      "import { NativeSyntheticEvent } from 'react-native';\ntype Props = { e: NativeSyntheticEvent<void> };",
    ),
    /import/,
  );
});

test('keeps names used in Flow types that are also used as values', () => {
  for (const usage of ['NativeSyntheticEvent;', 'const x = (NativeSyntheticEvent: any);']) {
    assert.match(
      transformFlow(
        `import { NativeSyntheticEvent } from 'react-native';\ntype P = NativeSyntheticEvent<void>;\n${usage}`,
      ),
      /import \{ NativeSyntheticEvent \} from 'react-native';/,
      usage,
    );
  }
});

test('does not add interop helpers with the CommonJS transform', () => {
  const { code } = babel.transformSync(
    "import { View, Platform } from 'react-native';\nexport const x = [View, Platform];",
    {
      plugins: [rn, '@babel/plugin-transform-modules-commonjs'],
      babelrc: false,
      configFile: false,
    },
  );
  assert.doesNotMatch(code, /_interopRequire/);
  assert.match(
    code,
    /const View = require\("react-native\/Libraries\/Components\/View\/View"\)\.default;/,
  );
});

test('requires Platform directly', () => {
  assert.strictEqual(
    transform("import { Platform, View } from 'react-native';"),
    [
      "const Platform = require('react-native/Libraries/Utilities/Platform').default;",
      "const View = require('react-native/Libraries/Components/View/View').default;",
    ].join('\n'),
  );
});

test('ignores other modules', () => {
  const code = "import { View } from 'react-native-web';";
  assert.strictEqual(transform(code), code);
});

test('throws on namespace import of react-native', () => {
  assert.throws(
    () => transform("import * as RN from 'react-native';"),
    /is not allowed/,
  );
});

// Compiles `code` as `@legendapp/list/react-native.mjs` in a project with
// `react-native` `version` installed (none when `version` is null).
const transformInLegendList = (version, code) =>
  withReactNative(version, (filename) =>
    transformAt(
      require('node:path').join(
        filename,
        '../node_modules/@legendapp/list/react-native.mjs',
      ),
      code,
    ),
  );

const legendListCode = [
  "import * as ReactNative from 'react-native';",
  'var unstableBatchedUpdates = ReactNative.unstable_batchedUpdates;',
].join('\n');

test('rewrites the namespace import of @legendapp/list by react-native version', () => {
  assert.strictEqual(
    transformInLegendList(null, legendListCode),
    'var unstableBatchedUpdates = (fn, bookkeeping) => fn(bookkeeping);',
  );
  assert.strictEqual(
    transformInLegendList('0.85.3', legendListCode),
    'var unstableBatchedUpdates = require("react-native/Libraries/ReactNative/RendererProxy").unstable_batchedUpdates;',
  );
});

test('throws on a namespace import outside @legendapp/list', () => {
  assert.throws(() => transform(legendListCode), /is not allowed/);
  assert.throws(
    () => withReactNative(null, (filename) => transformAt(filename, legendListCode)),
    /is not allowed/,
  );
});

test('throws on a namespace import in @legendapp/list that cannot be rewritten', () => {
  for (const usage of ['fn(RN);', 'RN.Unknown;', 'RN.View = null;']) {
    assert.throws(
      () =>
        transformInLegendList(
          null,
          `import * as RN from 'react-native';\nRN.Text;\n${usage}`,
        ),
      /is not allowed/,
      usage,
    );
  }
});

test('uses the map of the installed version', () => {
  withReactNative('0.87.1', (filename) => {
    assert.match(
      transformAt(filename, "import { View } from 'react-native';"),
      /react-native\/Libraries\/Components\/View\/View/,
    );
  });
});

test('throws for an installed version older than every map', () => {
  withReactNative('0.1.0', (filename) => {
    assert.throws(
      () => transformAt(filename, "import { View } from 'react-native';"),
      /No map for react-native 0\.1\.0\. Available versions: .*0\.87\.1/,
    );
  });
});

test('leaves files without react-native imports alone on a version older than every map', () => {
  withReactNative('0.1.0', (filename) => {
    assert.strictEqual(
      transformAt(filename, "import { add } from './math';"),
      "import { add } from './math';",
    );
  });
});

test('uses the latest map for a nightly react-native', () => {
  const imports = "import { View, ActionSheetIOS } from 'react-native';";
  const latest = withReactNative(null, (filename) => transformAt(filename, imports));
  withReactNative('0.0.0-20261201-2152-abcdef0', (filename) => {
    assert.strictEqual(transformAt(filename, imports), latest);
  });
});

test('requires CommonJS modules as a whole in older versions', () => {
  const code = withReactNative('0.70.0', (filename) =>
    transformAt(filename, "import { Image, TurboModuleRegistry } from 'react-native';"),
  );
  assert.match(
    code,
    /const Image = require\("react-native\/Libraries\/Image\/Image"\);/,
  );
  assert.match(
    code,
    /const TurboModuleRegistry = require\("react-native\/Libraries\/TurboModule\/TurboModuleRegistry"\);/,
  );
});

test('rewrites re-exports', () => {
  assert.strictEqual(
    transform(
      "export { findNodeHandle, View as RNView } from 'react-native';",
    ),
    [
      "const _findNodeHandle = require('react-native/Libraries/ReactNative/RendererProxy').findNodeHandle;",
      "const _View = require('react-native/Libraries/Components/View/View').default;",
      'export { _findNodeHandle as findNodeHandle, _View as RNView };',
    ].join('\n'),
  );
});

test('leaves unknown and type-only re-exports on the original export', () => {
  assert.strictEqual(
    transform(
      "export { View, SomethingUnknown } from 'react-native';\nexport type { ViewProps } from 'react-native';",
    ),
    [
      "export { SomethingUnknown } from 'react-native';",
      "const _View = require('react-native/Libraries/Components/View/View').default;",
      'export { _View as View };',
      "export type { ViewProps } from 'react-native';",
    ].join('\n'),
  );
});

test('re-exports work with the CommonJS transform', () => {
  const { code } = babel.transformSync(
    "export { findNodeHandle } from 'react-native';",
    {
      plugins: [rn, '@babel/plugin-transform-modules-commonjs'],
      babelrc: false,
      configFile: false,
    },
  );
  assert.doesNotMatch(code, /require\("react-native"\)/);
  assert.match(
    code,
    /exports\.findNodeHandle = require\("react-native\/Libraries\/ReactNative\/RendererProxy"\)\.findNodeHandle;/,
  );
});

test('inlines unstable_batchedUpdates when it has no module', () => {
  assert.strictEqual(
    transform("import { unstable_batchedUpdates } from 'react-native';"),
    'const unstable_batchedUpdates = (fn, bookkeeping) => fn(bookkeeping);',
  );
});

test('warns once about unstable_batchedUpdates on 0.86+', (t) => {
  // fresh copy, so the once-per-process flag is reset
  delete require.cache[require.resolve('..')];
  const freshPlugin = require('..');
  const warn = t.mock.method(console, 'warn', () => {});
  const run = (options, filename) =>
    babel.transformSync(
      "import { unstable_batchedUpdates } from 'react-native';",
      { plugins: [[withRN(freshPlugin), options]], filename, babelrc: false, configFile: false },
    );

  run({ silenceBatchedUpdatesWarning: true });
  withReactNative('0.85.3', (filename) => run({}, filename));
  assert.strictEqual(warn.mock.callCount(), 0);

  run({});
  run({});
  assert.strictEqual(warn.mock.callCount(), 1);
  assert.match(warn.mock.calls[0].arguments[0], /unstable_batchedUpdates/);
});

test('requires unstable_batchedUpdates in versions that have a getter', () => {
  const code = withReactNative('0.85.3', (filename) =>
    transformAt(filename, "import { unstable_batchedUpdates } from 'react-native';"),
  );
  assert.match(
    code,
    /const unstable_batchedUpdates = require\("react-native\/Libraries\/ReactNative\/RendererProxy"\)\.unstable_batchedUpdates;/,
  );
});

test('rewrites member access on a require() binding', () => {
  assert.strictEqual(
    transform(
      [
        "var react_native_1 = require('react-native');",
        'react_native_1.Alert.alert("Test");',
        'const runCommand = `npx expo run:${react_native_1.Platform.OS}`;',
        'var bridge = react_native_1.NativeModules.ReactNativeBiometrics;',
        'var IS_WEB = !react_native_1.Platform || react_native_1.Platform.OS === "web";',
        "react_native_1.requireNativeComponent('RNHoleView');",
        'new react_native_1.NativeEventEmitter(emitterModule);',
        '(0, react_native_1.View);',
      ].join('\n'),
    ),
    [
      "var Platform = require('react-native/Libraries/Utilities/Platform').default;",
      "require('react-native/Libraries/Alert/Alert').default.alert('Test');",
      'const runCommand = `npx expo run:${Platform.OS}`;',
      "var bridge = require('react-native/Libraries/BatchedBridge/NativeModules').default.ReactNativeBiometrics;",
      "var IS_WEB = !Platform || Platform.OS === 'web';",
      "require('react-native/Libraries/ReactNative/requireNativeComponent').default('RNHoleView');",
      "new (require('react-native/Libraries/EventEmitter/NativeEventEmitter').default)(emitterModule);",
      "0, require('react-native/Libraries/Components/View/View').default;",
    ].join('\n'),
  );
});

test('keeps the require() binding when some usages cannot be rewritten', () => {
  assert.strictEqual(
    transform(
      [
        "const _reactNative = require('react-native');",
        '_reactNative.View;',
        '_reactNative.SomethingUnknown;',
        'foo(_reactNative);',
      ].join('\n'),
    ),
    [
      "const _reactNative = require('react-native');",
      "require('react-native/Libraries/Components/View/View').default;",
      '_reactNative.SomethingUnknown;',
      'foo(_reactNative);',
    ].join('\n'),
  );
});

const transformJsx = (code) =>
  babel
    .transformSync(code, {
      plugins: [rn],
      parserOpts: { plugins: ['jsx'] },
      babelrc: false,
      configFile: false,
    })
    .code.trim()
    .replace(/"/g, "'");

test('rewrites JSX member tags on a require() binding', () => {
  assert.strictEqual(
    transformJsx(
      [
        "var react_native_1 = require('react-native');",
        'module.exports = <react_native_1.View><react_native_1.Text /></react_native_1.View>;',
      ].join('\n'),
    ),
    [
      "var _View = require('react-native/Libraries/Components/View/View').default;",
      "var _Text = require('react-native/Libraries/Text/Text').default;",
      'module.exports = <_View><_Text /></_View>;',
    ].join('\n'),
  );
});

test('rewrites nested JSX member tags and mixes them with member access', () => {
  assert.strictEqual(
    transformJsx(
      [
        "var rn = require('react-native');",
        'rn.Alert.alert();',
        'module.exports = <rn.Animated.View />;',
      ].join('\n'),
    ),
    [
      "var _Animated = require('react-native/Libraries/Animated/Animated').default;",
      "require('react-native/Libraries/Alert/Alert').default.alert();",
      'module.exports = <_Animated.View />;',
    ].join('\n'),
  );
});

test('declares the JSX tag where the binding was required', () => {
  assert.strictEqual(
    transformJsx(
      [
        'function f() {',
        "  var rn = require('react-native');",
        '  return <rn.View />;',
        '}',
      ].join('\n'),
    ),
    [
      'function f() {',
      "  var _View = require('react-native/Libraries/Components/View/View').default;",
      '  return <_View />;',
      '}',
    ].join('\n'),
  );
});

test('registers the JSX tag variable in the scope for plugins that run later', () => {
  const seen = {};
  const probe = () => ({
    visitor: {
      Program: {
        exit(path) {
          seen.view = path.scope.getBinding('_View')?.kind;
        },
      },
    },
  });
  babel.transformSync(
    "var rn = require('react-native'); module.exports = <rn.View />;",
    {
      plugins: [rn, probe],
      parserOpts: { plugins: ['jsx'] },
      babelrc: false,
      configFile: false,
    },
  );
  assert.strictEqual(seen.view, 'var');
});

test('does not reuse a name that is taken for a JSX tag', () => {
  assert.strictEqual(
    transformJsx(
      [
        'var _View = 1;',
        "var rn = require('react-native');",
        'module.exports = <rn.View />;',
      ].join('\n'),
    ),
    [
      'var _View = 1;',
      "var _View2 = require('react-native/Libraries/Components/View/View').default;",
      'module.exports = <_View2 />;',
    ].join('\n'),
  );
});

test('keeps the require() binding when a JSX tag cannot be rewritten', () => {
  assert.strictEqual(
    transformJsx(
      [
        "var rn = require('react-native');",
        'module.exports = <rn.Unknown />;',
      ].join('\n'),
    ),
    [
      "var rn = require('react-native');",
      'module.exports = <rn.Unknown />;',
    ].join('\n'),
  );
  assert.strictEqual(
    transformJsx(
      [
        "var rn = require('react-native');",
        'module.exports = [<rn.View />, <rn.Unknown />];',
      ].join('\n'),
    ),
    [
      "var _View = require('react-native/Libraries/Components/View/View').default;",
      "var rn = require('react-native');",
      'module.exports = [<_View />, <rn.Unknown />];',
    ].join('\n'),
  );
});

test('rewrites two require() bindings of react-native', () => {
  assert.strictEqual(
    transform(
      [
        "var react_native_1 = require('react-native');",
        "var react_native_2 = require('react-native');",
        'react_native_1.NativeModules.RNPurchases;',
        "if (react_native_2.Platform.OS === 'ios') {}",
      ].join('\n'),
    ),
    [
      "var Platform = require('react-native/Libraries/Utilities/Platform').default;",
      "require('react-native/Libraries/BatchedBridge/NativeModules').default.RNPurchases;",
      "if (Platform.OS === 'ios') {}",
    ].join('\n'),
  );
});

test('rewrites destructured require()', () => {
  assert.strictEqual(
    transform(
      [
        "const { TurboModuleRegistry, Text: RNText } = require('react-native');",
        "const { AssetRegistry } = require('react-native');",
        "const { DrawerLayoutAndroid } = require('react-native') as { DrawerLayoutAndroid: any };",
      ].join('\n'),
    ),
    [
      "const TurboModuleRegistry = require('react-native/Libraries/TurboModule/TurboModuleRegistry'),",
      "  RNText = require('react-native/Libraries/Text/Text').default;",
      "const AssetRegistry = require('react-native/src/private/assets/AssetRegistry').AssetRegistry;",
      "const DrawerLayoutAndroid = require('react-native/Libraries/Components/DrawerAndroid/DrawerLayoutAndroid').default;",
    ].join('\n'),
  );
});

test('leaves unknown destructured names on the original require()', () => {
  assert.strictEqual(
    transform(
      "const { View, SomethingUnknown, ...rest } = require('react-native');",
    ),
    [
      "const {",
      '    SomethingUnknown,',
      '    ...rest',
      "  } = require('react-native'),",
      "  View = require('react-native/Libraries/Components/View/View').default;",
    ].join('\n'),
  );
});

test('rewrites inline require() member access', () => {
  assert.strictEqual(
    transform(
      "(_a = require('react-native').Linking) !== null && _a !== void 0 ? _a : null;",
    ),
    "(_a = require('react-native/Libraries/Linking/Linking').default) !== null && _a !== void 0 ? _a : null;",
  );
});

test('ignores a shadowed require', () => {
  const code = "function f(require) {\n  return require('react-native').View;\n}";
  assert.strictEqual(transform(code), code);
});

test('throws on module.exports = require("react-native")', () => {
  assert.throws(
    () => transform("module.exports = require('react-native');"),
    /is not allowed/,
  );
});

test('points inline require() Platform usages at a shared Platform variable', () => {
  assert.strictEqual(
    transform("const os = require('react-native').Platform.OS;"),
    [
      "var Platform = require('react-native/Libraries/Utilities/Platform').default;",
      'const os = Platform.OS;',
    ].join('\n'),
  );
});

test('inlines the Platform require() when Platform is already taken', () => {
  assert.strictEqual(
    transform(
      [
        "const Platform = 'web';",
        "const x = require('react-native');",
        'x.Platform.OS;',
      ].join('\n'),
    ),
    [
      "const Platform = 'web';",
      "require('react-native/Libraries/Utilities/Platform').default.OS;",
    ].join('\n'),
  );
});

test('works with other plugins visiting the same require() call', () => {
  // Mimics @nkzw/babel-plugin-fbtee, which reads `path.parentPath.parent.type`
  const other = () => ({
    visitor: {
      CallExpression(path) {
        path.parentPath.parent.type;
      },
    },
  });
  const { code } = babel.transformSync(
    [
      "const { TurboModuleRegistry } = require('react-native');",
      "const x = require('react-native');",
      'x.View;',
      "require('react-native').Linking;",
    ].join('\n'),
    { plugins: [rn, other], babelrc: false, configFile: false },
  );
  assert.doesNotMatch(code, /require\("react-native"\)/);
});

test('the shipped maps.json resolves identically to every committed per-version map', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const mapsDir = path.join(__dirname, '..', 'maps');
  // Every committed package: `maps/<package>` and `maps/@scope/<package>`.
  const packageNames = fs
    .readdirSync(mapsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) =>
      entry.name.startsWith('@')
        ? fs
            .readdirSync(path.join(mapsDir, entry.name))
            .map((name) => `${entry.name}/${name}`)
        : [entry.name],
    );
  const minVersions = { 'react-native': 100, 'react-native-svg': 25 };
  assert.ok(packageNames.includes('@sentry/core'), 'scoped packages are found');

  for (const packageName of packageNames) {
    const minVersionCount = minVersions[packageName] ?? 1;
    const versions = fs
      .readdirSync(path.join(mapsDir, packageName))
      .filter((file) => file.endsWith('.json'))
      .map((file) => file.slice(0, -'.json'.length));

    assert.ok(
      versions.length >= minVersionCount,
      `expected all ${packageName} versions, got ${versions.length}`,
    );

    for (const version of versions) {
      const { '#setup': setup, ...map } = JSON.parse(
        fs.readFileSync(path.join(mapsDir, packageName, `${version}.json`), 'utf8'),
      );
      assert.deepStrictEqual(
        plugin.loadPackageMap(packageName, version),
        map,
        `maps.json disagrees with maps/${packageName}/${version}`,
      );

      // The setup module that ships for this version has exactly its setup.
      const setupIndex = plugin.loadPackageSetup(packageName, version);
      if (!setup) {
        assert.strictEqual(setupIndex, null, `${packageName}@${version} has no setup`);
        continue;
      }
      const setupFile = path.join(__dirname, '..', 'setup', packageName, `${setupIndex}.js`);
      const lines = fs.readFileSync(setupFile, 'utf8').trim().split('\n');
      assert.deepStrictEqual(
        lines.filter((line) => !line.startsWith('//')),
        setup,
        `setup/${packageName}/${setupIndex}.js disagrees with maps/${packageName}/${version}`,
      );
    }
  }
});

test('defaults to the latest known version', () => {
  const data = require('../maps.json')['react-native'];
  assert.deepStrictEqual(plugin.loadMap(), plugin.loadMap(data.latest));
});

test('names only present on some versions stay absent outside their window', () => {
  // `unstable_batchedUpdates` lost its getter in 0.86, so it must not resolve
  // there; names added later must not resolve before their window.
  assert.strictEqual(plugin.loadMap('0.85.3').unstable_batchedUpdates.length, 2);
  assert.strictEqual('unstable_batchedUpdates' in plugin.loadMap('0.86.0'), false);
});

test('falls back to the closest older map for an unknown version', () => {
  const data = require('../maps.json')['react-native'];
  const latest = data.latest;

  // a patch/minor newer than anything known (the common case: the user
  // upgraded react-native before updating the plugin)
  assert.deepStrictEqual(plugin.loadMap('99.0.0'), plugin.loadMap(latest));
  assert.deepStrictEqual(
    plugin.loadMap('0.88.2'),
    plugin.loadMap(data.versions.at(-1)),
  );

  // a patch that was never published (0.72.16 and 0.86.1 don't exist)
  assert.deepStrictEqual(plugin.loadMap('0.72.16'), plugin.loadMap('0.72.15'));
  assert.deepStrictEqual(plugin.loadMap('0.86.1'), plugin.loadMap('0.86.0'));

  // never resolves a version to a map that post-dates it
  assert.deepStrictEqual(plugin.loadMap('0.76.0'), plugin.loadMap('0.76.0'));
  assert.deepStrictEqual(plugin.loadMap('0.76.1'), plugin.loadMap('0.76.1'));
  assert.notDeepStrictEqual(plugin.loadMap('0.76.0'), plugin.loadMap('0.77.0'));
});

test('throws only when the version predates every known map', () => {
  const first = require('../maps.json')['react-native'].versions[0];
  assert.deepStrictEqual(plugin.loadMap(first), plugin.loadMap(first));
  assert.throws(
    () => plugin.loadMap('0.1.0'),
    /No map for react-native 0\.1\.0\. Available versions: /,
  );
});

// ---- installed react-native version ----



// A name whose module moved between 0.76 and the latest map.
const movedName = () => {
  const old = plugin.loadMap('0.76.0');
  const latest = plugin.loadMap();
  return Object.keys(old).find(
    (name) => latest[name] && JSON.stringify(old[name]) !== JSON.stringify(latest[name]),
  );
};

test('uses the installed react-native version, without its prerelease', () => {
  const name = movedName();
  assert.ok(name, 'some name moved between 0.76 and the latest version');
  const code = `import { ${name} } from 'react-native';`;

  const latest = withReactNative(null, (filename) => transformAt(filename, code));
  withReactNative('0.76.0-rc.1', (filename) => {
    const out = transformAt(filename, code);
    assert.match(out, new RegExp(plugin.loadMap('0.76.0')[name][0]));
    assert.notStrictEqual(out, latest);
  });
});


test('falls back to the latest map when react-native is not installed', () => {
  const name = movedName();
  const code = `import { ${name} } from 'react-native';`;
  withReactNative(null, (filename) => {
    assert.match(transformAt(filename, code), new RegExp(plugin.loadMap()[name][0]));
  });
});

test('throws when packages is missing', () => {
  assert.throws(
    () => babel.transformSync('', { plugins: [plugin], babelrc: false, configFile: false }),
    /`packages` is required/,
  );
});

test('leaves react-native alone when it is not listed in packages', () => {
  const code = [
    "import { View } from 'react-native';",
    'const {',
    '  Text',
    "} = require('react-native');",
    "module.exports = require('react-native');",
  ].join('\n');
  const out = babel.transformSync(code, {
    plugins: [[plugin, { packages: [] }]],
    babelrc: false,
    configFile: false,
  }).code;
  assert.strictEqual(out, code);
});
