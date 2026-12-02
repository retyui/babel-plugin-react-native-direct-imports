# babel-plugin-react-native-direct-imports

[![npm version](https://badgen.net/npm/v/babel-plugin-react-native-direct-imports)](https://www.npmjs.com/package/babel-plugin-react-native-direct-imports)
[![npm downloads](https://badgen.net/npm/dm/babel-plugin-react-native-direct-imports)](https://www.npmtrends.com/babel-plugin-react-native-direct-imports)
[![license](https://badgen.net/npm/license/babel-plugin-react-native-direct-imports)](https://www.npmjs.com/package/babel-plugin-react-native-direct-imports)

Babel plugin that replaces `react-native` imports with direct requires of the underlying modules, so only what you use ends up in the bundle.

> [!WARNING]
> This plugin is in an early stage. Expect rough edges and breaking changes, and please [report issues](https://github.com/retyui/babel-plugin-react-native-direct-imports/issues) if you run into any.

![How the plugin works](./assets/how-it-works.png)

```js
import { View, AppRegistry, Systrace } from 'react-native';

// ↓ becomes

const View = require('react-native/Libraries/Components/View/View').default;
const AppRegistry = require('react-native/Libraries/ReactNative/AppRegistry').AppRegistry;
const Systrace = require('react-native/Libraries/Performance/Systrace');
```

## Why

`react-native/index.js` is a CommonJS barrel with a lazy `require()` getter for every public API. Bundlers can't tree-shake it, so a single `import { View } from 'react-native'` pulls in all of React Native (`VirtualView`, `PushNotificationIOS`, ...).

Bundle with only `import { ReactNativeVersion } from 'react-native'`, before and after:

![Bundle before and after the plugin](./assets/before-after.png)

To measure your own bundle, use [react-native-bundle-discovery](https://github.com/retyui/react-native-bundle-discovery).

### Why `require()` and not `import`?

React Native's modules are CommonJS. If the plugin emitted `import View from '...'`, Babel's CommonJS transform would wrap every one in `_interopRequireDefault()` / `_interopRequireWildcard()` and add those helpers to each file. A plain `require(...).default` gives the same value without the extra code.

## Install

```bash
npm install --save-dev babel-plugin-react-native-direct-imports
```

## Usage

```js
// babel.config.js
module.exports = {
  presets: [
    // the plugin generates deep imports on purpose
    ['module:@react-native/babel-preset', { disableDeepImportWarnings: true }],
  ],
  plugins: [
    process.env.NODE_ENV !== 'test' && [
      'react-native-direct-imports',
      { reactNativeVersion: require('react-native/package.json').version },
    ],
  ].filter(Boolean),
};
```

Then reset the Metro cache once (`npx react-native start --reset-cache` or `npx expo start --clear`).

`reactNativeVersion` picks the React Native version to generate imports for (default: the latest known). An unknown version falls back to the closest older map — a `0.88.2` or `0.89.0` app keeps building with the `0.88.1` map — so upgrading React Native no longer breaks the build, though updating the plugin still gets you the exact map. Only a version older than everything the plugin knows (`< 0.70.0`) fails.

`packages` (default: `[]`) lists other packages to rewrite imports of, see [Other packages](#other-packages).

`onModuleReexport` (default: `'error'`) is what happens on `module.exports = require('react-native')` (or of a listed package), which re-exports the whole package and keeps all of it in the bundle: `'error'` fails the build, `'warn'` logs a warning and leaves the code as it is, `'silent'` just leaves it. For listed packages it also covers `const x = require('pkg'); module.exports = x`.

`silenceBatchedUpdatesWarning` (default: `false`) hides the warning logged once when `unstable_batchedUpdates` is imported on React Native 0.86+, where it [does nothing](https://github.com/react/react-native/commit/1a623a826654db4238cddc22fb958ccb76207a74) and just calls the callback.

## Other packages

The same idea works for other packages. List them in `packages`:

```js
['react-native-direct-imports', { packages: ['react-native-svg'] }];
```

```js
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

// ↓ becomes

import Svg from 'react-native-svg/src/elements/Svg';
import Defs from 'react-native-svg/src/elements/Defs';
import LinearGradient from 'react-native-svg/src/elements/LinearGradient';
import Path from 'react-native-svg/src/elements/Path';
import Rect from 'react-native-svg/src/elements/Rect';
import Stop from 'react-native-svg/src/elements/Stop';
```

### Packages with a map

| Package | Versions | Rewritten paths |
| --- | --- | --- |
| [`react-native-svg`](https://github.com/software-mansion/react-native-svg) | `15.0.0`+ | `src/...` |
| [`react-native-reanimated`](https://github.com/software-mansion/react-native-reanimated) | `4.0.0`+ | `src/...` |
| [`react-native-gesture-handler`](https://github.com/software-mansion/react-native-gesture-handler) | `2.0.0`+ | `src/...` |
| [`react-native-screens`](https://github.com/software-mansion/react-native-screens) | `4.0.0`+ | `src/...` |
| [`react-native-skia`](https://github.com/wcandillon/react-native-skia) | `3.0.0`+ | `src/...` |
| [`react-native-keyboard-controller`](https://github.com/kirillzyusko/react-native-keyboard-controller) | `1.20.0`+ | `src/...` |
| [`react-native-notify-kit`](https://www.npmjs.com/package/react-native-notify-kit) | `10.0.0`+ | `src/...` |
| [`@gorhom/bottom-sheet`](https://github.com/gorhom/react-native-bottom-sheet) | `5.0.0`+ | `src/...` |
| [`@sentry/core`](https://github.com/getsentry/sentry-javascript) | `10.0.0`+ | `build/esm/...` |
| [`@sentry/react-native`](https://github.com/getsentry/sentry-react-native) | `7.0.0`+ | `dist/js/...` |

Add the ones you use to `packages`. The deep paths of the `@sentry/*` packages aren't listed in their [`exports`](https://nodejs.org/api/packages.html#exports) field, so Metro needs package exports off (or a `resolveRequest` that allows them) to resolve them.

#### Setup modules

Some entry files run **setup code** when they are loaded, which a direct import alone would skip: `react-native-reanimated` (`initializeReanimatedModule(...)`), `react-native-gesture-handler` (`initialize()` starts the native event receiver), `react-native-skia` (`NativeSetup`), `react-native-screens` (`NativeScreensModule`) and `@sentry/core` 11.x. For these, the plugin ships that code (and only that code, not the re-exports) as a small setup module per version, and imports it first in every file where it rewrites the package:

```js
import { useSharedValue } from 'react-native-reanimated';

// ↓ becomes

import 'babel-plugin-react-native-direct-imports/setup/react-native-reanimated/0';
import { useSharedValue } from 'react-native-reanimated/src/hook/useSharedValue';
```

```js
// babel-plugin-react-native-direct-imports/setup/react-native-reanimated/0.js
import 'react-native-reanimated/src/publicGlobals';
import { initializeReanimatedModule } from 'react-native-reanimated/src/initializers';
import { ReanimatedModule } from 'react-native-reanimated/src/ReanimatedModule/index';
initializeReanimatedModule(ReanimatedModule);
```

Modules are cached, so the setup runs once per app. The setup modules are generated from each version's entry file: side-effect imports, top-level calls and the imports they use are kept; exports and declarations (like `react-native-notify-kit`'s `new NotifeeApiModule()`) are not. Packages without a shipped map get no setup module.

Like `react-native`, these ship a map per version. The version is read from the **installed** package, so there is nothing to configure: an unknown version falls back to the closest older map (a `15.99.0` install uses the `15.16.2` map). A version older than the first map (`< 15.0.0` for `react-native-svg`) throws a build error.

### Any other package

A package without a shipped map is resolved from the **installed** package instead: the plugin picks its entry file from the package's `package.json` (`exports["."]`, then `react-native`, `module` and `main`; unlike Metro it prefers `module`, so it can read an ES build when `main` is CommonJS) and follows the re-exports (`export * from`, `export { default as X } from`, `import X from '...'; export { X }`, ...) to the file that defines each name. Only the files on the way to the names you import are parsed, once per process. A package that isn't installed, or whose entry has no ES module exports (a CommonJS-only build), throws a build error instead of silently doing nothing.

### What gets rewritten

- Default and named imports and `export { ... } from 'pkg'` re-exports are rewritten; each one becomes its own `import` / `export ... from`. Namespace imports, type imports and names that aren't in the map (or can't be traced to a file inside the package) stay as they are.
- `require('pkg')` is rewritten like it is for `react-native`, but all or nothing. These are rewritten:

  ```js
  const { Svg, Path: P } = require('react-native-svg');
  const RNSvg = require('react-native-svg');
  RNSvg.G; RNSvg['Rect'];
  require('react-native-svg').Circle;

  // ↓ becomes

  const Svg = require('react-native-svg/src/elements/Svg').default,
    P = require('react-native-svg/src/elements/Path').default;
  require('react-native-svg/src/elements/G').default; // each usage is a lazy inline require
  require('react-native-svg/src/elements/Rect').default;
  require('react-native-svg/src/elements/Circle').default;
  ```

  If a binding is used any other way, the whole `require` stays as written, because the whole package is loaded through it anyway: `fn(RNSvg)`, `const x = RNSvg`, `RNSvg.Unknown`, `RNSvg.G = ...`, `delete RNSvg.G`, `{ ...RNSvg }`, `Object.keys(RNSvg)`, `RNSvg[name]`, `export const RNSvg = require(...)`, `{ Svg, ...rest } = require(...)`, `{ Svg = fallback } = require(...)`. `module.exports = require('pkg')` and `module.exports = RNSvg` follow [`onModuleReexport`](#usage).
- `export * from 'pkg'` is not rewritten.
- Direct imports skip everything else the barrel does, including its side effects, except the setup of the [packages with a map](#setup-modules).
- Packages with an [`exports`](https://nodejs.org/api/packages.html#exports) field are resolved through it: the entry is `exports["."]` (conditions `react-native`, `import`, `module`, `default`), and each import gets the public subpath its file is exposed as (`"./shapes/*": "./src/elements/*.ts"` turns `src/elements/Circle.ts` into `pkg/shapes/Circle`). A file that `exports` doesn't expose can't be imported from outside, so that import stays as it is.

## Notes

- Unknown names and type-only imports are left untouched.
- Re-exports (`export { X } from 'react-native'`) and `require('react-native')` in compiled CommonJS code (e.g. in `node_modules`) are rewritten too.
- `Platform` stays a local `Platform` variable, so Metro's `Platform.OS` / `Platform.select` inlining keeps working (not for aliases like `Platform as P`).
- `import * as RN from 'react-native'` and `module.exports = require('react-native')` throw a build error.
- Generated paths point to React Native internals, which is why the map is per version.

## Compatibility

- ✅ [Uniwind](https://github.com/uni-stack/uniwind): `withUniwindConfig` also redirects deep `react-native/Libraries/...` imports of the components it styles, so `className` keeps working.
- ⚠️ `react-native-worklets` bundle mode: before `0.14.0`, `getBundleModeMetroConfig` resolves `react-native` to its own [shim](https://github.com/software-mansion/react-native-reanimated/blob/main/packages/react-native-worklets/bundleMode/shims/reactNativeShim.js), which sets up the worklet runtime. The deep paths skip it, so don't combine them on `react-native-worklets` < `0.14.0`; upgrade to `0.14.0` or newer.

## Generating maps (development)

Each map lives in two shapes:

- [`maps/<package>/<version>.json`](maps) — one pretty-printed file per package version (`maps/@scope/<name>/` for scoped packages). This is the committed source of truth, so adding a version stays a small reviewable diff.
- `maps.json` — all packages and versions folded into one file with version ranges and interned values (≈140 KB for everything). Generated automatically before tests and before packing, gitignored, and the only map that ships.

```bash
yarn generate-maps                          # all packages, all versions -> maps/<package>/*.json
yarn generate-maps react-native-svg         # one package
yarn generate-maps react-native-svg 15.16.2 # specific versions
yarn generate-maps 0.88.1                   # bare versions are react-native versions
yarn build-maps                             # fold maps/**/*.json -> maps.json (also runs on test/prepack)
```

`react-native` maps are read from the lazy getters of `react-native/index.js`. Every other package's maps are generated by downloading each published tarball and running the same resolver the plugin uses for unmapped packages over every name the entry exports (needs `tar`).

To add a package, create `scripts/packages/<name>.js` (`/` in a scoped name becomes `__`) and run `yarn generate-maps <name>`:

```js
module.exports = {
  name: '@scope/pkg',
  minVersion: '1.0.0',          // first stable release to support
  extract: ['src'],             // tarball folders to extract (default: src)
  entry: 'src/index.ts',        // entry file, when package.json points at a build
  ignoreExports: true,          // paths are file locations, ignoring `exports`
};
```

## License

MIT
