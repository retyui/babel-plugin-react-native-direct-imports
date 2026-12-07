---
'babel-plugin-react-native-direct-imports': patch
---

Drop `react-native` names that a Flow file imports as values but only uses in types. `import { NativeSyntheticEvent } from 'react-native'` in `@react-native-picker/picker` kept `react-native/index.js` in the bundle: the name isn't in the map, and Flow strip types only removes `import type`. A name that is only used in Flow types is now removed from the import, and the import is removed when nothing is left.
