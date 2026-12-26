import type { Preview } from '@storybook/react-vite';
import '../src/frontend/theme.css';
import {
  languageDecorator,
  languageGlobalTypes,
  languageLoader,
} from './language';

const preview: Preview = {
  initialGlobals: {
    backgrounds: { value: 'dark' },
    language: 'en',
  },
  globalTypes: languageGlobalTypes,
  loaders: [languageLoader],
  decorators: [languageDecorator],
};

export default preview;
