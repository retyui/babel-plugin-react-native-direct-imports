module.exports = {
  name: '@sentry/core',
  minVersion: '10.0.0',
  extract: ['build/esm'],
  entry: 'build/esm/index.js',
  // `exports` only lists `.`, `./browser`, `./server`: no `build/esm/*` deep paths.
  ignoreExports: true,
};
