---
'babel-plugin-react-native-direct-imports': minor
---

Ship maps for more packages, so listing them in `packages` needs no other config:

- `react-native-reanimated` `4.0.0`+, `react-native-gesture-handler` `2.0.0`+, `react-native-screens` `4.0.0`+, `react-native-skia` `3.0.0`+, `react-native-keyboard-controller` `1.20.0`+, `react-native-notify-kit` `10.0.0`+ and `@gorhom/bottom-sheet` `5.0.0`+ (`src/...` paths)
- `@sentry/core` `10.0.0`+ (`build/esm/...`) and `@sentry/react-native` `7.0.0`+ (`dist/js/...`)

A direct import skips the package entry's setup code (for example Reanimated's native module init), see the README warning.

Adding a package is now a config file in `scripts/packages/`.
