---
'babel-plugin-react-native-direct-imports': patch
---

Rewrite JSX member tags on a `require()` binding. Compiled CommonJS like `var react_native_1 = require('react-native'); <react_native_1.View />` kept the whole `require('react-native')` in the bundle, because a JSX tag is not a member expression. `<x.View>` is now rewritten to `<_View>` with `var _View = require('react-native/...')` where `x` was required, for `react-native` and every other listed package.
