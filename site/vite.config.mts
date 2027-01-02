import { defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/postcss';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { languagePages } from './languagePages.ts';

const APP_LOGGER = path.resolve(import.meta.dirname, '../src/app/logger.ts');
const LOGGER_STUB = path.resolve(import.meta.dirname, 'src/shims/logger.ts');
const APP_ICON_MAP = path.resolve(
  import.meta.dirname,
  '../src/frontend/utils/phosphorIconMap.ts'
);
const PREVIEW_ICON_MAP = path.resolve(
  import.meta.dirname,
  'src/shims/phosphorIconMap.ts'
);
const APP_TRACK_DIRECTORY = path.resolve(
  import.meta.dirname,
  '../src/frontend/domain/track/tracks/by-id'
);
const APP_TRACK_LOADER = path.resolve(
  import.meta.dirname,
  '../src/frontend/domain/track/trackDrawingLoader.ts'
);
const MOCK_SESSION = path.resolve(
  import.meta.dirname,
  '../src/app/irsdk/node/utils/mock-data/session.json'
);

/**
 * The preview reuses the app's processors, which log through the Electron
 * main-process logger. Swap that module for a browser-safe console logger --
 * see src/shims/logger.ts for why it crashes otherwise.
 */
function previewModules(): Plugin {
  return {
    name: 'preview-modules',
    enforce: 'pre',
    async load(id) {
      if (path.resolve(id.split('?')[0]) !== APP_TRACK_LOADER) return null;
      // Only ship the explorer circuit and the Road Atlanta recording.
      this.addWatchFile(MOCK_SESSION);
      const session = JSON.parse(await readFile(MOCK_SESSION, 'utf8')) as {
        WeekendInfo: { TrackID: number };
      };
      const trackId = session.WeekendInfo.TrackID;
      if (!Number.isSafeInteger(trackId) || trackId < 0) {
        throw new Error('Invalid track ID for preview');
      }
      const drawings: Record<number, unknown> = {};
      for (const id of new Set([trackId, 127])) {
        const drawingFile = path.join(APP_TRACK_DIRECTORY, `${id}.json`);
        this.addWatchFile(drawingFile);
        drawings[id] = JSON.parse(await readFile(drawingFile, 'utf8'));
      }
      return `
        const drawings = ${JSON.stringify(drawings)};
        export const availableTrackIds = Object.keys(drawings).map(Number);
        export const loadTrackDrawing = async (id) => drawings[id] ?? null;
      `;
    },
    async resolveId(source, importer, options) {
      if (!importer || source === LOGGER_STUB) return null;
      if (
        source === './inputTraceDrawing' &&
        importer.endsWith('/InputTrace/InputTrace.tsx')
      ) {
        return normalizePath(
          path.resolve(import.meta.dirname, 'src/shims/recordedInput.ts')
        );
      }
      // Only the desktop catalogue exporter hashes observations. The site
      // imports the lane lookup from that module, never the exporter.
      if (
        source === 'node:crypto' &&
        importer.endsWith('/pitStop/pitTimingCatalogue.ts')
      ) {
        return path.resolve(
          import.meta.dirname,
          'src/shims/catalogueCrypto.ts'
        );
      }
      const resolved = await this.resolve(source, importer, {
        ...options,
        skipSelf: true,
      });
      if (!resolved) return null;
      const file = path.resolve(resolved.id.split('?')[0]);
      if (file === APP_LOGGER) return LOGGER_STUB;
      if (file === APP_ICON_MAP) return PREVIEW_ICON_MAP;
      return null;
    },
  };
}

export default defineConfig({
  plugins: [previewModules(), react(), languagePages()],
  define: {
    // The preview runs main-process code in the browser, and some of it reads
    // process.env. The production build already compiles that to `{}`; this
    // makes the dev server behave the same instead of throwing.
    'process.env': '{}',
  },
  server: {
    // Use a dedicated port so the site dev server doesn't clash with the
    // main app's renderer dev server (electron-forge vite plugin on 5173).
    port: 5174,
    fs: {
      allow: [path.resolve(import.meta.dirname, '..')],
    },
  },
  resolve: {
    tsconfigPaths: true,
  },
  css: {
    postcss: {
      plugins: [tailwindcss()],
    },
  },
  build: {
    outDir: 'dist',
    rolldownOptions: {
      input: {
        home: path.resolve(import.meta.dirname, 'index.html'),
        lapTrace: path.resolve(import.meta.dirname, 'index-lap-trace.html'),
        preview: path.resolve(import.meta.dirname, 'index-widget-preview.html'),
      },
    },
    minify: 'terser',
    terserOptions: {
      compress: {
        drop_console: true,
        drop_debugger: true,
      },
    },
  },
});
