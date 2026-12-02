---
'babel-plugin-react-native-direct-imports': minor
---

Ship maps for more packages, so listing them in `packages` needs no other config:

- `react-native-reanimated` `4.0.0`+, `react-native-gesture-handler` `2.0.0`+, `react-native-screens` `4.0.0`+, `react-native-skia` `3.0.0`+, `react-native-keyboard-controller` `1.20.0`+, `react-native-notify-kit` `10.0.0`+ and `@gorhom/bottom-sheet` `5.0.0`+ (`src/...` paths)
- `@sentry/core` `10.0.0`+ (`build/esm/...`) and `@sentry/react-native` `7.0.0`+ (`dist/js/...`)

Packages whose entry runs setup code on load (Reanimated's `initializeReanimatedModule`, Gesture Handler's `initialize()`, Skia's `NativeSetup`, Screens' `NativeScreensModule`) now ship a small setup module per version. The plugin imports it first in every file where it rewrites that package, so direct imports no longer skip the setup (this fixes `Cannot convert undefined value to object` in Reanimated's `processViewUpdates`).

Adding a package is now a config file in `scripts/packages/`.
