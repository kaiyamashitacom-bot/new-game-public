import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// sim と worldgen は「どの端末でも同じ結果」にするため、端末で結果が変わる関数・時計・乱数を禁止する。
const BANNED_IN_SIM = [
  ...[
    'sin',
    'cos',
    'tan',
    'asin',
    'acos',
    'atan',
    'atan2',
    'exp',
    'expm1',
    'log',
    'log2',
    'log10',
    'log1p',
    'pow',
    'hypot',
    'cbrt',
    'sinh',
    'cosh',
    'tanh',
    'random',
  ].map((property) => ({
    object: 'Math',
    property,
    message: '端末で結果が変わる。整数の計算 (fixed.ts) を使う',
  })),
  { object: 'Date', property: 'now', message: 'sim の中で時計を読まない' },
  { object: 'performance', property: 'now', message: 'sim の中で時計を読まない' },
];

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['packages/sim/src/**/*.ts', 'packages/worldgen/src/**/*.ts'],
    rules: {
      'no-restricted-properties': ['error', ...BANNED_IN_SIM],
      'no-restricted-syntax': [
        'error',
        { selector: "NewExpression[callee.name='Date']", message: 'sim の中で時計を読まない' },
        { selector: 'BinaryExpression[operator="**"]', message: '累乗は整数の掛け算で書く' },
      ],
      'no-restricted-globals': ['error', 'window', 'document', 'self', 'fetch', 'setTimeout', 'setInterval'],
    },
  },
);
