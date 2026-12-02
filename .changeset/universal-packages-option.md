---
'babel-plugin-react-native-direct-imports': minor
---

Add a `packages` option to rewrite barrel imports of other packages, not only `react-native`:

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
