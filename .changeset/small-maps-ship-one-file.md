---
'babel-plugin-react-native-direct-imports': minor
---

Ship all version maps as a single `maps.json` with version ranges instead of 142 per-version files, cutting the installed package size by ~98% (≈980 KB of maps -> ≈15 KB) and the npm tarball from ≈19 KB to ≈10 KB.

An unknown `reactNativeVersion` now falls back to the closest older map instead of failing the build, so upgrading React Native before updating the plugin no longer breaks it. Only a version older than every known map (< 0.70.0) throws.
