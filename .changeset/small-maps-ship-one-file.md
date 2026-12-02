---
'babel-plugin-react-native-direct-imports': minor
---

Ship all version maps as a single `maps.json` with version ranges instead of 142 per-version files, cutting the installed package size by ~98% (≈980 KB of maps -> ≈15 KB) and the npm tarball from ≈19 KB to ≈10 KB.

Behaviour is unchanged: the per-version files in `maps/` remain the source of truth in the repo and `maps.json` is generated on `prepack`.
