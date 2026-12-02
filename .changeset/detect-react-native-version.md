---
'babel-plugin-react-native-direct-imports': major
---

`packages` is now required, and `react-native` is rewritten only when it is listed there, so you choose what gets optimized:

```js
['react-native-direct-imports', { packages: ['react-native', 'react-native-svg'] }];
```

Without `packages` the plugin throws. To keep the old behavior, add `{ packages: ['react-native'] }`.

`reactNativeVersion` is now optional: by default the plugin reads the installed `react-native` version (looked up from each compiled file), like it does for the other packages, instead of using the latest known map. Passing `reactNativeVersion` still overrides it.
