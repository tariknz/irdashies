import { defineConfig } from 'eslint/config';
import globals from 'globals';
import architecture from './tools/architecture-lint.mjs';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import eslintReact from '@eslint-react/eslint-plugin';
import storybook from 'eslint-plugin-storybook';

const eslintReactRecommended = eslintReact.configs['recommended-typescript'];
const eslintReactErrorRules = Object.fromEntries(
  Object.entries(eslintReactRecommended.rules).filter(
    ([, severity]) => severity === 'error' || severity === 2
  )
);

// Architectural boundary: prevent cross-imports between frontend and app
const FRONTEND_NO_APP_IMPORTS = {
  group: ['**/app/**', '../app/**', '../../app/**'],
  message:
    'Frontend code cannot import from app/. Use IPC bridges and import types from @irdashies/types instead.',
};

// Enforce context namespace: imports from context subdirectories must go via @irdashies/context
const FRONTEND_CONTEXT_VIA_ALIAS = {
  group: ['**/context/**'],
  message:
    "Import from '@irdashies/context' instead of importing context internals directly.",
};

const DEMO_BRANCH_NAMES =
  /^(isDemoMode|DemoModeContext|useDemoFrame|steppedDemoFrame)$/;
const DEMO_BRANCH_MESSAGE =
  'Widgets must not branch on demo mode. Put widget-specific demo data in widgetDemo.ts: see docs/DEMO_DATA.md.';

const serverImportPatterns = [
  {
    group: [
      '**/frontend/**',
      '@irdashies/frontend/*',
      '@irdashies/utils/*',
      '@irdashies/context',
      '@irdashies/i18n',
    ],
    message: 'Use the main-process bridge or shared types.',
  },
];

export default defineConfig([
  {
    ignores: [
      'tmp-data/**',
      'perf-results/**',
      '**/.vite/**',
      '**/out/**',
      '**/coverage/**',
      'perf-results/**',
      'storybook-static/**',
      '**/dist/**',
      '**/.remember/**',
    ],
  },
  { files: ['**/*.{js,mjs,cjs,ts,jsx,tsx}'] },
  {
    files: ['**/*.{js,mjs,cjs,ts,jsx,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  { plugins: { architecture } },
  {
    files: ['src/frontend/components/**/*.{ts,tsx}'],
    ignores: ['**/*.spec.*', '**/*.stories.*'],
    rules: {
      'architecture/widget-imports': 'error',
      'architecture/plain-ui-text': 'error',
    },
  },
  {
    // Off for a widget until src/locales/translatedWidgets.ts lists it.
    files: ['src/frontend/components/**/*.{ts,tsx}'],
    ignores: ['**/*.spec.*', '**/*.stories.*', '**/widgetDemo.ts'],
    rules: { 'architecture/translated-ui-text': 'error' },
  },
  {
    // The app's own interface. A settings page that belongs to a widget
    // follows its widget, as above.
    files: [
      'src/frontend/components/Settings/**/*.{ts,tsx}',
      'src/frontend/components/{DashboardView,EditMode,OverlayContainer,WidgetContainer,TapeReplayControls}/**/*.{ts,tsx}',
    ],
    ignores: [
      '**/*.spec.*',
      '**/*.stories.*',
      // Prototypes shown in Storybook only.
      'src/frontend/components/Settings/navigationResearch/**',
    ],
    rules: {
      'architecture/translated-ui-text': ['error', { interface: true }],
    },
  },
  {
    files: ['site/src/**/*.{ts,tsx}'],
    ignores: [
      '**/*.spec.*',
      '**/*.stories.*',
      // The page does not use these two.
      '**/sections/{CoachMarks,HowItWorks}.tsx',
    ],
    rules: {
      'architecture/translated-ui-text': ['error', { interface: true }],
    },
  },
  {
    files: ['src/app/storage/**/*.{ts,tsx}'],
    ignores: ['**/*.spec.*'],
    rules: { 'architecture/async-storage': 'error' },
  },
  js.configs.recommended,
  tseslint.configs.strict,
  tseslint.configs.stylistic,
  {
    ...eslintReactRecommended,
    files: ['src/frontend/**/*.{ts,tsx}', 'site/src/**/*.{ts,tsx}'],
    rules: {
      ...eslintReactErrorRules,
      // Preserve dependency checking from react-hooks/recommended-latest.
      '@eslint-react/exhaustive-deps': 'error',
      // These rules are substantially broader than their previous counterparts
      // and require application refactors outside this dependency migration.
      '@eslint-react/no-nested-component-definitions': 'off',
      '@eslint-react/set-state-in-effect': 'off',
      // Registry-selected components have stable identities, but this rule
      // reports them as components created during render.
      '@eslint-react/static-components': 'off',
    },
  },
  storybook.configs['flat/recommended'],
  {
    files: ['**/*.stories.tsx'],
    rules: {
      // Storybook render functions are component-like but intentionally lowercase.
      '@eslint-react/rules-of-hooks': 'off',
    },
  },
  // Frontend import boundaries. In flat config a later block that sets
  // no-restricted-imports replaces the earlier one for overlapping files, so
  // each block lists every pattern that applies to its files.
  {
    files: ['src/frontend/**/*.{ts,tsx}'],
    ignores: ['src/frontend/components/**/*.stories.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [FRONTEND_NO_APP_IMPORTS] },
      ],
    },
  },
  {
    files: ['src/frontend/**/*.{ts,tsx}'],
    ignores: [
      'src/frontend/context/**',
      'src/frontend/components/**/*.stories.tsx',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [FRONTEND_NO_APP_IMPORTS, FRONTEND_CONTEXT_VIA_ALIAS] },
      ],
    },
  },
  {
    files: ['src/frontend/components/**/*.stories.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [FRONTEND_CONTEXT_VIA_ALIAS] },
      ],
    },
  },
  {
    files: ['src/frontend/components/**/*.{ts,tsx}'],
    ignores: [
      '**/*.spec.{ts,tsx}',
      '**/*.stories.{ts,tsx}',
      '**/widgetDemo.ts',
      'src/frontend/components/Settings/**',
      'src/frontend/components/OverlayContainer/**',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: `Identifier[name=${DEMO_BRANCH_NAMES}]`,
          message: DEMO_BRANCH_MESSAGE,
        },
        {
          selector: `Literal[value=${DEMO_BRANCH_NAMES}]`,
          message: DEMO_BRANCH_MESSAGE,
        },
        {
          selector: 'ImportDeclaration[source.value=/steppedDemoFrame/]',
          message: DEMO_BRANCH_MESSAGE,
        },
      ],
    },
  },
  {
    files: ['src/app/**/*.ts', 'src/preload.ts'],
    ignores: ['src/app/bridge/defineBridge.ts', '**/*.spec.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'contextBridge',
          property: 'exposeInMainWorld',
          message: 'Use the typed defineBridge helper.',
        },
      ],
    },
  },
  // Disallow console.* — use logger utilities instead
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/frontend/utils/logger.ts'],
    rules: {
      'no-console': 'error',
    },
  },
  {
    files: ['src/types/**/*.{ts,tsx}'],
    ignores: ['**/*.spec.*'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/app/**',
                '**/frontend/**',
                '@irdashies/context',
                '@irdashies/i18n',
                '@irdashies/domain',
                '@irdashies/domain/*',
                '@irdashies/utils/*',
              ],
              message:
                'Shared types must be independent of the main process and renderer.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/app/**/*.{ts,tsx}'],
    ignores: ['src/app/webserver/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: serverImportPatterns,
        },
      ],
    },
  },
  {
    files: ['src/app/storage/**/*.ts'],
    ignores: ['**/*.spec.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...serverImportPatterns,
            {
              group: ['**/bridge/**', '**/processors/**'],
              message: 'Inject storage dependencies from the calling layer.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/app/processors/**/*Processor.ts'],
    rules: {
      'no-restricted-imports': 'off',
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            ...serverImportPatterns,
            {
              group: [
                'fs',
                'fs/**',
                'node:fs',
                'node:fs/**',
                'http',
                'https',
                'node:http',
                'node:https',
                '**/storage/**',
              ],
              allowTypeImports: true,
              message: 'Inject processor I/O through the constructor.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/app/**/*.ts'],
    ignores: ['**/*.spec.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'Property[key.name=/^(nodeIntegration)$/][value.value=true], Property[key.name=/^(contextIsolation|webSecurity|sandbox)$/][value.value=false]',
          message: 'Keep renderer isolation enabled.',
        },
        {
          selector:
            'MemberExpression[object.name=logger][computed=true]:not([property.type=Literal]):not([property.type=ConditionalExpression][property.consequent.type=Literal][property.alternate.type=Literal])',
          message: 'Dispatch to a known log level.',
        },
      ],
    },
  },
]);
