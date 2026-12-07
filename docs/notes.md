# Notes and compatibility

## How `react-native` imports are rewritten

This applies when `react-native` is listed in [`packages`](./options.md#packages). Otherwise its imports are left as they are.

- Default and named imports, and re-exports (`export { X } from 'react-native'`), are rewritten.
- `require('react-native')` in compiled CommonJS code (for example in `node_modules`) is rewritten too.
- A JSX tag like `<react_native_1.View />` can't hold a `require()`. It becomes `<_View />`, with `var _View = require(...)` where `react_native_1` was required, so that module loads at that point. Metro's `inlineRequires` makes it lazy again.
- Unknown names and type-only imports are left as they are.
- An unknown name that a Flow file imports as a value but only uses in types (`import { NativeSyntheticEvent } from 'react-native'` with `e: NativeSyntheticEvent<void>`) is removed. Flow strip types would keep that import, and it would load the whole barrel.
- `Platform` stays a local `Platform` variable, so Metro's `Platform.OS` / `Platform.select` inlining keeps working. This doesn't work for aliases like `Platform as P`.
- `import * as RN from 'react-native'` fails the build. So does `module.exports = require('react-native')`, unless [`onModuleReexport`](./options.md#onmodulereexport) says otherwise.
- The one exception is [`@legendapp/list`](https://github.com/LegendApp/legend-list). Its `react-native.mjs` has `import * as ReactNative from 'react-native'` and only reads `ReactNative.unstable_batchedUpdates`. In files of that package, the usages become direct `require()`s and the import is removed, as long as every usage reads a known name.
- The generated paths point to React Native internals. That is why there is a map per version.

## Why `require()` and not `import`?

React Native's modules are CommonJS. If the plugin emitted `import View from '...'`, Babel's CommonJS transform would wrap each one in `_interopRequireDefault()` / `_interopRequireWildcard()` and add those helpers to each file. A plain `require(...).default` gives the same value without the extra code.

## Compatibility

- ✅ [Uniwind](https://github.com/uni-stack/uniwind): `withUniwindConfig` also redirects deep `react-native/Libraries/...` imports of the components it styles, so `className` keeps working.
- ⚠️ `react-native-worklets` bundle mode before `0.14.0`: `getBundleModeMetroConfig` resolves `react-native` to its own [shim](https://github.com/software-mansion/react-native-reanimated/blob/main/packages/react-native-worklets/bundleMode/shims/reactNativeShim.js), which sets up the worklet runtime. The deep paths skip that shim. Upgrade to `react-native-worklets` `0.14.0` or newer.
