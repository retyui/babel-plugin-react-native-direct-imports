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

## Results on real apps

Size change of a minified Android Metro bundle in open-source apps, measured with [react-native-bundle-discovery](https://github.com/retyui/react-native-bundle-discovery) (plugin 2.0.1, `benchmark/run.mjs`). "All packages" means every [supported package](./docs/packages.md) the app has installed.

| App | RN | Without plugin | `['react-native']` | All packages |
| --- | --- | ---: | ---: | ---: |
| [Joplin](https://github.com/laurent22/joplin)¹ | 0.86 | 32.6 MB | −4268 KB (−12.78%) | −4360 KB (−13.05%) |
| [Standard Notes](https://github.com/standardnotes/app) | 0.78 | 2.3 MB | −120 KB (−5.12%) | — |
| [Onyx](https://github.com/onyx-dot-app/onyx) | 0.86 | 3.4 MB | −51 KB (−1.44%) | −178 KB (−5.07%) |
| [Linkwarden](https://github.com/linkwarden/linkwarden) | 0.86 | 6.0 MB | −50 KB (−0.81%) | −215 KB (−3.51%) |
| [Rowboat](https://github.com/rowboatlabs/rowboat) | 0.86 | 7.2 MB | −52 KB (−0.72%) | −189 KB (−2.58%) |
| [AO Mobile](https://github.com/OrchestratorInc/agent-orchestrator) | 0.86 | 6.8 MB | −55 KB (−0.79%) | −148 KB (−2.11%) |
| [Chatwoot](https://github.com/chatwoot/chatwoot-mobile-app) | 0.86 | 6.3 MB | −0.2 KB (0%) | −115 KB (−1.79%) |
| [Rakazo](https://github.com/elie222/rakazo) | 0.88 | 12.8 MB | +2.8 KB (+0.02%) | −163 KB (−1.24%) |
| [Orca](https://github.com/stablyai/orca) | 0.88 | 8.1 MB | +1.7 KB (+0.02%) | −84 KB (−1.02%) |
| [Rainbow](https://github.com/rainbow-me/rainbow) | 0.81 | 26.7 MB | +2.6 KB (+0.01%) | −188 KB (−0.69%) |
| [Mindwtr](https://github.com/dongdongbh/Mindwtr) | 0.81 | 20.0 MB | −53 KB (−0.26%) | −99 KB (−0.48%) |
| [BlueWallet](https://github.com/BlueWallet/BlueWallet) | 0.88 | 13.2 MB | +8.7 KB (+0.06%) | −51 KB (−0.38%) |
| [Pixy](https://github.com/mrzmyr/pixy-mood-tracker-app) | 0.86 | 11.1 MB | −56 KB (−0.49%) | −38 KB (−0.33%) |
| [Rocket.Chat](https://github.com/RocketChat/Rocket.Chat.ReactNative) | 0.88 | 13.3 MB | +4.0 KB (+0.03%) | −40 KB (−0.29%) |
| [Uniswap](https://github.com/Uniswap/interface) | 0.86 | 32.6 MB | −5.0 KB (−0.02%) | −62 KB (−0.19%) |
| [Reactive Resume](https://github.com/reactive-resume/reactive-resume) | 0.88 | 21.4 MB | −0.1 KB (0%) | −40 KB (−0.18%) |
| [Mattermost](https://github.com/mattermost/mattermost-mobile) | 0.83 | 30.6 MB | +11.4 KB (+0.04%) | −51 KB (−0.16%) |
| [Bluesky](https://github.com/bluesky-social/social-app) | 0.88 | 31.8 MB | +19.7 KB (+0.06%) | −34 KB (−0.10%) |
| [OneKey](https://github.com/OneKeyHQ/app-monorepo) | 0.88 | 59.2 MB | −8.9 KB (−0.01%) | −33 KB (−0.05%) |
| [Jitsi Meet](https://github.com/jitsi/jitsi-meet) | 0.85 | 11.6 MB | +3.1 KB (+0.03%) | +2.7 KB (+0.02%) |

¹ Joplin bundles 4 copies of `react-native`, so its result is not typical.
"—" means the app has no other supported package installed.

`react-native` alone rarely helps: when any file still imports the barrel, all of React Native stays in the bundle. Most of the saving comes from the other packages.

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
