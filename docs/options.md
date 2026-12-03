# Options

```js
// babel.config.js
plugins: [
  [
    'react-native-direct-imports',
    {
      packages: ['react-native', 'react-native-svg'], // required
      onModuleReexport: 'error',
      silenceBatchedUpdatesWarning: false,
    },
  ],
];
```

## `packages`

Required.

The packages to rewrite imports of. Only these are rewritten, `react-native` included, so you choose what gets optimized. `{ packages: [] }` rewrites nothing. See [Other packages](./packages.md).

## `onModuleReexport`

Default: `'error'`. One of `'error'`, `'warn'`, `'silent'`.

What happens on `module.exports = require('react-native')` (or of a listed package). This re-exports the whole package, so all of it stays in the bundle.

- `'error'` fails the build.
- `'warn'` logs a warning and leaves the code as it is.
- `'silent'` leaves the code as it is.

For listed packages it also covers `const x = require('pkg'); module.exports = x`.

## `silenceBatchedUpdatesWarning`

Default: `false`.

Hides the warning that is logged once when `unstable_batchedUpdates` is imported on React Native 0.86+. There it [does nothing](https://github.com/react/react-native/commit/1a623a826654db4238cddc22fb958ccb76207a74) and only calls the callback.

## React Native version

There is no option for it. The plugin reads the installed version from `node_modules/react-native/package.json`, like it does for every other package. It looks it up from each compiled file, so a monorepo with several versions works too.

- If React Native can't be found, the latest known map is used.
- An unknown version uses the closest older map. A `0.88.2` or `0.89.0` app builds with the `0.88.1` map, so upgrading React Native doesn't break the build. Update the plugin to get the exact map.
- A nightly (`0.0.0-...`) uses the latest map.
- A version older than every map (`< 0.70.0`) fails the build on the first `react-native` import.
