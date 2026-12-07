---
'babel-plugin-react-native-direct-imports': patch
---

Rewrite the `react-native` namespace import of `@legendapp/list`. Its `react-native.mjs` has `import * as ReactNative from 'react-native'`, which failed the build, and only reads `ReactNative.unstable_batchedUpdates`. In files under `node_modules/@legendapp/list/`, a namespace import whose usages all read a known name is now rewritten to direct `require()`s and removed. `unstable_batchedUpdates` is required from `RendererProxy` before React Native 0.86, and inlined as `(fn, bookkeeping) => fn(bookkeeping)` from 0.86. Namespace imports anywhere else still fail the build.
