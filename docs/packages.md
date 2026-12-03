# Other packages

List a package in [`packages`](./options.md#packages) to rewrite its imports the same way as `react-native`:

```js
['react-native-direct-imports', { packages: ['react-native', 'react-native-svg'] }];
```

```js
import Svg, { Defs, Path } from 'react-native-svg';

// ↓ becomes

import Svg from 'react-native-svg/src/elements/Svg';
import Defs from 'react-native-svg/src/elements/Defs';
import Path from 'react-native-svg/src/elements/Path';
```

## Packages with a map

These ship a map per version:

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

The map is picked from the **installed** version, so there is nothing to configure.

- An unknown version uses the closest older map (a `15.99.0` install uses the `15.16.2` map).
- A version older than the first map (`< 15.0.0` for `react-native-svg`) fails the build.

> [!NOTE]
> The deep paths of `@sentry/*` aren't listed in their [`exports`](https://nodejs.org/api/packages.html#exports) field. Metro needs package exports off (or a `resolveRequest` that allows them) to resolve them.

## Setup modules

![Setup modules](../assets/setup-modules.png)

Some entry files run **setup code** when they load. A direct import alone would skip it:

| Package | Setup code |
| --- | --- |
| `react-native-reanimated` | `initializeReanimatedModule(...)` |
| `react-native-gesture-handler` | `initialize()`, starts the native event receiver |
| `react-native-skia` | `NativeSetup` |
| `react-native-screens` | `NativeScreensModule` |
| `@sentry/core` 11.x | two side-effect imports |

For these, the plugin ships only that setup code (not the re-exports) as a small module per version. It imports that module where the package used to load: right before the first rewritten `import` of the package in each file (imports above it, like polyfills, still run first), or at the `require()` itself, so a conditional or lazy `require('pkg')` only runs the setup when it runs:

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

Modules are cached, so the setup runs once per app.

Setup modules are generated from each version's entry file. Side-effect imports, top-level calls and the imports they use are kept. Exports and declarations (like `react-native-notify-kit`'s `new NotifeeApiModule()`) are not. Packages without a shipped map get no setup module.

## Any other package

A package without a shipped map is resolved from the **installed** package:

1. The entry file comes from its `package.json`: `exports["."]`, then `react-native`, `module`, `main`. Unlike Metro, it prefers `module`, so it can read an ES build when `main` is CommonJS.
2. The plugin follows the re-exports (`export * from`, `export { default as X } from`, `import X from '...'; export { X }`, ...) to the file that defines each name.
3. Only the files on the way to the names you import are parsed, once per process.

A package that isn't installed, or whose entry has no ES module exports (a CommonJS-only build), fails the build instead of silently doing nothing.

### `exports` field

Packages with an [`exports`](https://nodejs.org/api/packages.html#exports) field are resolved through it:

- The entry is `exports["."]` (conditions `react-native`, `import`, `module`, `default`).
- Each import gets the public subpath its file is exposed as. `"./shapes/*": "./src/elements/*.ts"` turns `src/elements/Circle.ts` into `pkg/shapes/Circle`.
- A file that `exports` doesn't expose can't be imported from outside, so that import stays as it is.

## What gets rewritten

| Code | Rewritten? |
| --- | --- |
| `import X, { A, B } from 'pkg'` | ✅ each name gets its own `import` |
| `export { A } from 'pkg'` | ✅ each name gets its own `export ... from` |
| `require('pkg')`, see below | ✅ all or nothing |
| `import * as P from 'pkg'` | ❌ |
| `import type { T } from 'pkg'` | ❌ |
| `export * from 'pkg'` | ❌ |
| A name that isn't in the map, or can't be traced to a file in the package | ❌ |

Direct imports skip everything else the barrel does, including its side effects, except the [setup modules](#setup-modules).

### `require()`

These are rewritten:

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

If a binding is used in any other way, the whole `require` stays as written, because the whole package is loaded through it anyway:

```js
fn(RNSvg);
const x = RNSvg;
RNSvg.Unknown;
RNSvg.G = ...;
delete RNSvg.G;
({ ...RNSvg });
Object.keys(RNSvg);
RNSvg[name];
export const RNSvg = require('react-native-svg');
const { Svg, ...rest } = require('react-native-svg');
const { Svg = fallback } = require('react-native-svg');
```

`module.exports = require('pkg')` and `module.exports = RNSvg` follow [`onModuleReexport`](./options.md#onmodulereexport).
