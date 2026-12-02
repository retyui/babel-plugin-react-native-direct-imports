# Generating maps

Each map exists in two shapes:

- [`maps/<package>/<version>.json`](../maps): one pretty-printed file per package version (`maps/@scope/<name>/` for scoped packages). This is the committed source of truth, so adding a version is a small diff to review.
- `maps.json`: all packages and versions folded into one file, with version ranges and interned values (≈140 KB). It is generated before tests and before packing, is gitignored, and is the only map that ships.

```bash
yarn generate-maps                          # all packages, all versions -> maps/<package>/*.json
yarn generate-maps react-native-svg         # one package
yarn generate-maps react-native-svg 15.16.2 # specific versions
yarn generate-maps 0.88.1                   # bare versions are react-native versions
yarn build-maps                             # fold maps/**/*.json -> maps.json (also runs on test/prepack)
```

- `react-native` maps are read from the lazy getters of `react-native/index.js`.
- Every other package's maps come from its published tarballs. The script downloads each one and runs the same resolver the plugin uses for [unmapped packages](./packages.md#any-other-package) over every name the entry exports. It needs `tar`.

## Add a package

1. Create `scripts/packages/<name>.js`. A `/` in a scoped name becomes `__` (`@scope/pkg` → `@scope__pkg.js`).
2. Run `yarn generate-maps <name>`.
3. Run `yarn test`.

```js
module.exports = {
  name: '@scope/pkg',
  minVersion: '1.0.0',          // first stable release to support
  extract: ['src'],             // tarball folders to extract (default: src)
  entry: 'src/index.ts',        // entry file, when package.json points at a build
  ignoreExports: true,          // paths are file locations, ignoring `exports`
};
```
