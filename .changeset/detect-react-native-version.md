---
'babel-plugin-react-native-direct-imports': major
---

`packages` is now required, and `react-native` is rewritten only when it is listed there, so you choose what gets optimized:

```js
['react-native-direct-imports', { packages: ['react-native', 'react-native-svg'] }];
```

Without `packages` the plugin throws. To keep the old behavior, add `{ packages: ['react-native'] }`.

The `reactNativeVersion` option is removed: the plugin reads the installed `react-native` version (looked up from each compiled file), like it does for the other packages. If `react-native` can't be found, the latest known map is used. Remove `reactNativeVersion` from your config.
