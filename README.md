# babel-plugin-react-native-direct-imports

[![npm version](https://badgen.net/npm/v/babel-plugin-react-native-direct-imports)](https://www.npmjs.com/package/babel-plugin-react-native-direct-imports)
[![npm downloads](https://badgen.net/npm/dm/babel-plugin-react-native-direct-imports)](https://www.npmtrends.com/babel-plugin-react-native-direct-imports)
[![license](https://badgen.net/npm/license/babel-plugin-react-native-direct-imports)](https://www.npmjs.com/package/babel-plugin-react-native-direct-imports)

Babel plugin that turns barrel imports (`react-native`, `react-native-svg`, ...) into direct imports of the modules you use, so only those end up in the bundle.

> [!WARNING]
> Early stage. Expect rough edges and breaking changes, and please [report issues](https://github.com/retyui/babel-plugin-react-native-direct-imports/issues).

![How the plugin works](./assets/how-it-works.png)

```js
import { View, AppRegistry } from 'react-native';

// ↓ becomes

const View = require('react-native/Libraries/Components/View/View').default;
const AppRegistry = require('react-native/Libraries/ReactNative/AppRegistry').AppRegistry;
```

## Why

`react-native/index.js` is a barrel with a lazy getter for every public API. Metro can't tree-shake it, so one `import { View } from 'react-native'` pulls in all of React Native.

![Bundle before and after the plugin](./assets/before-after.png)

Measure your own bundle with [react-native-bundle-discovery](https://github.com/retyui/react-native-bundle-discovery).

## Setup

1. Install:

   ```bash
   npm install --save-dev babel-plugin-react-native-direct-imports
   ```

2. Add it to `babel.config.js`:

   ```js
   module.exports = {
     presets: [
       // the plugin generates deep imports on purpose
       ['module:@react-native/babel-preset', { disableDeepImportWarnings: true }],
     ],
     plugins: [
       process.env.NODE_ENV !== 'test' && [
         'react-native-direct-imports',
         // required: only the packages listed here are rewritten
         { packages: ['react-native'] },
       ],
     ].filter(Boolean),
   };
   ```

3. Reset the Metro cache once: `npx react-native start --reset-cache` or `npx expo start --clear`.

The installed React Native version is detected automatically. See [all options](./docs/options.md).

## Other packages

The same works for other barrel packages. Add them to `packages`:

```js
['react-native-direct-imports', { packages: ['react-native', 'react-native-svg', 'react-native-reanimated'] }];
```

![Other packages](./assets/packages.png)

Read more: [Other packages](./docs/packages.md) (versions, setup modules, what gets rewritten).

## Good to know

- With `react-native` listed, `import * as RN from 'react-native'` and `module.exports = require('react-native')` fail the build.
- `@sentry/*` deep paths need Metro package exports off. See [details](./docs/packages.md#packages-with-a-map).
- On `react-native-worklets` bundle mode, use `0.14.0` or newer. See [compatibility](./docs/notes.md#compatibility).

## Docs

- [Options](./docs/options.md)
- [Other packages](./docs/packages.md)
- [Notes and compatibility](./docs/notes.md)
- [Generating maps](./docs/contributing.md)

## License

MIT
