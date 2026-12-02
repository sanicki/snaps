import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Shared so blocks don't silently replace each other: a later block's
// `no-restricted-syntax` overrides an earlier one entirely.
const noLargeSpread = {
  // Spreading a large array into a call overflows the call stack (this
  // crashed processing at full photo resolution). Use maxOf/minOf.
  selector: "CallExpression[callee.object.name='Math'][callee.property.name=/^(max|min)$/] > SpreadElement",
  message: 'Use maxOf()/minOf() from src/cv/geometry.ts: spreading a large array overflows the call stack.',
};
const noMatClone = {
  selector: "CallExpression[callee.property.name='clone'][arguments.length=0]",
  message: 'Use copyMat() from src/cv/image.ts: Mat.clone() shares pixels in OpenCV.js.',
};

export default tseslint.config(
  { ignores: ['dist', 'dev-dist', 'coverage', 'playwright-report', 'test-results'] },
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    extends: [...tseslint.configs.strictTypeChecked, ...tseslint.configs.stylisticTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    rules: {
      'no-restricted-syntax': ['error', noLargeSpread],
    },
  },
  {
    // Pixel loops index typed arrays within checked bounds; with
    // noUncheckedIndexedAccess every read would otherwise need a cast.
    files: ['src/cv/**/*.ts', 'src/**/*.test.ts', 'tests/**/*.ts'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
  {
    // @techstark/opencv-js types constants (cv.CV_8UC4, cv.COLOR_*) and many
    // returns as `any`; the code that calls OpenCV can't avoid touching them.
    files: ['src/cv/**/*.ts', 'src/workers/**/*.ts'],
    rules: {
      // OpenCV.js's Mat.clone() is Emscripten's handle clone (shared pixels); use copyMat().
      'no-restricted-syntax': ['error', noLargeSpread, noMatClone],
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
    },
  },
  {
    files: ['src/workers/**/*.ts'],
    languageOptions: { globals: globals.worker },
  },
  {
    files: ['scripts/**/*.mjs', '*.config.{js,ts}'],
    languageOptions: { globals: globals.node },
  },
);
