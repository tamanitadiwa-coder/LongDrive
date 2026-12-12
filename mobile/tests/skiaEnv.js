// Jest environment with the real Skia renderer (CanvasKit). Same as
// @shopify/react-native-skia/jestEnv.js, plus one fix for Jest's sandbox:
// arrays made by test code belong to another JavaScript realm, so
// CanvasKit's `instanceof Array` check refuses gradient colour lists.
// Gradient arguments are copied into this realm before CanvasKit sees them.
const SkiaEnv = require('@shopify/react-native-skia/jestEnv.js').default;

const here = (v) => (Array.isArray(v) ? Array.from(v, (x) => (x && typeof x === 'object' && 'length' in x && !Array.isArray(x) ? x : here(x))) : v);

module.exports = class LongDriveSkiaEnv extends SkiaEnv {
  async setup() {
    await super.setup();
    const S = this.global.CanvasKit.Shader;
    for (const name of ['MakeLinearGradient', 'MakeRadialGradient', 'MakeTwoPointConicalGradient', 'MakeSweepGradient']) {
      const orig = S[name].bind(S);
      S[name] = (...args) => orig(...args.map(here));
    }
  }
};
