import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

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
      'no-restricted-syntax': [
        'error',
        { selector: "CallExpression[callee.property.name='clone'][arguments.length=0]", message: 'Use copyMat() from src/cv/image.ts: Mat.clone() shares pixels in OpenCV.js.' },
      ],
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
