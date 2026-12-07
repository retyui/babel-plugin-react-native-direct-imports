# babel-plugin-react-native-direct-imports

## 2.0.3

### Patch Changes

- [#18](https://github.com/retyui/babel-plugin-react-native-direct-imports/pull/18) [`3d0aa92`](https://github.com/retyui/babel-plugin-react-native-direct-imports/commit/3d0aa92f50e8d25470f8aa7795699d33f0dd6aa6) Thanks [@retyui](https://github.com/retyui)! - Drop `react-native` names that a Flow file imports as values but only uses in types. `import { NativeSyntheticEvent } from 'react-native'` in `@react-native-picker/picker` kept `react-native/index.js` in the bundle: the name isn't in the map, and Flow strip types only removes `import type`. A name that is only used in Flow types is now removed from the import, and the import is removed when nothing is left.

## 2.0.2

### Patch Changes

- [#16](https://github.com/retyui/babel-plugin-react-native-direct-imports/pull/16) [`f674b12`](https://github.com/retyui/babel-plugin-react-native-direct-imports/commit/f674b12ef3cb52bc4eb1a154eb77b21ee0b95d69) Thanks [@retyui](https://github.com/retyui)! - Rewrite the `react-native` namespace import of `@legendapp/list`. Its `react-native.mjs` has `import * as ReactNative from 'react-native'`, which failed the build, and only reads `ReactNative.unstable_batchedUpdates`. In files under `node_modules/@legendapp/list/`, a namespace import whose usages all read a known name is now rewritten to direct `require()`s and removed. `unstable_batchedUpdates` is required from `RendererProxy` before React Native 0.86, and inlined as `(fn, bookkeeping) => fn(bookkeeping)` from 0.86. Namespace imports anywhere else still fail the build.

## 2.0.1

### Patch Changes

- [#14](https://github.com/retyui/babel-plugin-react-native-direct-imports/pull/14) [`ad27e2b`](https://github.com/retyui/babel-plugin-react-native-direct-imports/commit/ad27e2b6f68f6dccf7c9f2335f17a37e74207c00) Thanks [@retyui](https://github.com/retyui)! - Rewrite JSX member tags on a `require()` binding. Compiled CommonJS like `var react_native_1 = require('react-native'); <react_native_1.View />` kept the whole `require('react-native')` in the bundle, because a JSX tag is not a member expression. `<x.View>` is now rewritten to `<_View>` with `var _View = require('react-native/...')` where `x` was required, for `react-native` and every other listed package.

## 2.0.0

### Major Changes

- [#12](https://github.com/retyui/babel-plugin-react-native-direct-imports/pull/12) [`2a99f5f`](https://github.com/retyui/babel-plugin-react-native-direct-imports/commit/2a99f5ffd1b2c7b6a37007208c4e2c04c73237b1) Thanks [@retyui](https://github.com/retyui)! - `packages` is now required, and `react-native` is rewritten only when it is listed there, so you choose what gets optimized:
  
  ```js
  ['react-native-direct-imports', { packages: ['react-native', 'react-native-svg'] }];
  ```
  
  Without `packages` the plugin throws. To keep the old behavior, add `{ packages: ['react-native'] }`.
  
  The `reactNativeVersion` option is removed: the plugin reads the installed `react-native` version (looked up from each compiled file), like it does for the other packages. If `react-native` can't be found, the latest known map is used. Remove `reactNativeVersion` from your config.

### Minor Changes

- [#12](https://github.com/retyui/babel-plugin-react-native-direct-imports/pull/12) [`7922889`](https://github.com/retyui/babel-plugin-react-native-direct-imports/commit/7922889c87027f6ba6afda58577b5d5a58d80c01) Thanks [@retyui](https://github.com/retyui)! - Ship maps for more packages, so listing them in `packages` needs no other config:
  
  - `react-native-reanimated` `4.0.0`+, `react-native-gesture-handler` `2.0.0`+, `react-native-screens` `4.0.0`+, `react-native-skia` `3.0.0`+, `react-native-keyboard-controller` `1.20.0`+, `react-native-notify-kit` `10.0.0`+ and `@gorhom/bottom-sheet` `5.0.0`+ (`src/...` paths)
  - `@sentry/core` `10.0.0`+ (`build/esm/...`) and `@sentry/react-native` `7.0.0`+ (`dist/js/...`)
  
  Packages whose entry runs setup code on load (Reanimated's `initializeReanimatedModule`, Gesture Handler's `initialize()`, Skia's `NativeSetup`, Screens' `NativeScreensModule`) now ship a small setup module per version. The plugin imports it first in every file where it rewrites that package, so direct imports no longer skip the setup (this fixes `Cannot convert undefined value to object` in Reanimated's `processViewUpdates`).
  
  Adding a package is now a config file in `scripts/packages/`.

- [#10](https://github.com/retyui/babel-plugin-react-native-direct-imports/pull/10) [`9f5c4f0`](https://github.com/retyui/babel-plugin-react-native-direct-imports/commit/9f5c4f0f00d7c8f2cd768b463a0bf093c7c98e81) Thanks [@retyui](https://github.com/retyui)! - Add a `packages` option to rewrite barrel imports of other packages, not only `react-native`:
  
  ```js
  ['react-native-direct-imports', { packages: ['react-native-svg'] }];
  ```
  
  ```js
  import Svg, { Defs, Path } from 'react-native-svg';
  // ->
  import Svg from 'react-native-svg/src/elements/Svg';
  import Defs from 'react-native-svg/src/elements/Defs';
  import Path from 'react-native-svg/src/elements/Path';
  ```
  
  `export { ... } from 'pkg'` re-exports are rewritten too, and so is `require('pkg')` (`const { Svg } = require('pkg')`, `const X = require('pkg'); X.Path`, `require('pkg').Path`), all or nothing: a binding that is passed around, mutated or uses an unknown name keeps its original `require`.
  
  New `onModuleReexport` option (`'error'` by default, or `'warn'` / `'silent'`) controls `module.exports = require('react-native')` and the same for listed packages.
  
  `react-native-svg` (`15.0.0` and newer) ships a map per version, picked from the installed version like `react-native`'s. Any other package listed in `packages` is resolved by following the ES re-exports of its installed entry file to the module that defines each name. A package's `exports` field is honored, both for the entry and for aliases: the emitted path is the public subpath a file is exposed as, and files `exports` doesn't expose are left alone.
  
  The per-version source maps moved from `maps/<version>.json` to `maps/<package>/<version>.json`, and `maps.json` is now keyed by package.

## 1.2.0

### Minor Changes

- [#8](https://github.com/retyui/babel-plugin-react-native-direct-imports/pull/8) [`a4c6d6e`](https://github.com/retyui/babel-plugin-react-native-direct-imports/commit/a4c6d6e76448742134745b8c11e9a2ac0aff06f4) Thanks [@retyui](https://github.com/retyui)! - Ship all version maps as a single `maps.json` with version ranges instead of 142 per-version files, cutting the installed package size by ~98% (≈980 KB of maps -> ≈15 KB) and the npm tarball from ≈19 KB to ≈10 KB.
  
  An unknown `reactNativeVersion` now falls back to the closest older map instead of failing the build, so upgrading React Native before updating the plugin no longer breaks it. Only a version older than every known map (< 0.70.0) throws.

## 1.1.2

### Patch Changes

- [`2570f1a`](https://github.com/retyui/babel-plugin-react-native-direct-imports/commit/2570f1acf12e7d79f827fb4ad240bfd850e7ebf9) Thanks [@retyui](https://github.com/retyui)! - Add react-native 0.88.1 map

## 1.1.1

### Patch Changes

- [`cc962c5`](https://github.com/retyui/babel-plugin-react-native-direct-imports/commit/cc962c50b402247d6fce371fe1a8afc2dd429ca3) Thanks [@retyui](https://github.com/retyui)! - Publish via npm trusted publishing with provenance
