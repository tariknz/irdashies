import { defineConfig } from 'vite';
import { execSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { validReleaseApiSettings } from './src/app/api/releaseSettings';

const project = process.env.IRDASHIES_API_PROJECT ?? '';
const publishableKey = process.env.IRDASHIES_API_PUBLISHABLE_KEY ?? '';
if (
  process.env.IRDASHIES_REQUIRE_API === 'true' &&
  !validReleaseApiSettings(project, publishableKey)
) {
  throw new Error(
    'Set valid IRDASHIES_API_PROJECT and IRDASHIES_API_PUBLISHABLE_KEY before packaging a release.'
  );
}

// Get git hash
const getGitHash = () => {
  try {
    return execSync('git rev-parse --short HEAD').toString().trim();
  } catch (ex) {
    console.warn('Error getting git hash', ex);
    return 'unknown';
  }
};

export default defineConfig({
  plugins: [
    irsdkNativeModule(
      [
        'build/Release/irsdk_node.node',
        'build/Release/irsdk_node_replay.node',
        'build/Release/irsdk_tape_node.node',
        'build/Release/lmu_node.node',
        'build/Release/lmu_tape_node.node',
      ],
      '.vite/build/Release/'
    ),
  ],
  build: {
    rollupOptions: {
      external: ['bufferutil', 'utf-8-validate'],
    },
  },
  resolve: {
    // Some dependencies have Node.js specific imports
    // This ensures they are properly resolved in Electron
    mainFields: ['module', 'jsnext:main', 'jsnext'],
    tsconfigPaths: true,
  },
  define: {
    IRDASHIES_API_PROJECT: JSON.stringify(project),
    IRDASHIES_API_PUBLISHABLE_KEY: JSON.stringify(publishableKey),
    APP_GIT_HASH: JSON.stringify(getGitHash()),
    POSTHOG_KEY: JSON.stringify(process.env.POSTHOG_KEY || ''),
  },
});

// this handles the native module for irsdk-node so vite can bundle it as its currently cjs only
// this plugin will import it using createRequire and copy the native module to the vite build directory
function irsdkNativeModule(nodeFiles: string[], outDir: string) {
  const nodeFileMap = new Map(
    nodeFiles.map((file) => [path.basename(file), file])
  );

  return {
    name: 'irsdk-native-module-plugin',
    resolveId(source: string) {
      return nodeFileMap.has(path.basename(source)) ? source : null;
    },
    transform(code: string, id: string) {
      const file = nodeFileMap.get(path.basename(id));
      if (file) {
        return {
          code: `
            import { createRequire } from 'module';
            const customRequire = createRequire(__filename);
            const nativeModule = customRequire('./Release/${path.basename(file)}');
            export const iRacingSdkNode = nativeModule.iRacingSdkNode;
            export const LmuSdkNode = nativeModule.LmuSdkNode;
          `,
          moduleType: 'js',
        };
      }
      return code;
    },
    load(id: string) {
      return nodeFileMap.has(path.basename(id)) ? '' : null;
    },
    generateBundle() {
      nodeFileMap.forEach((fileAbs, file) => {
        const out = `${outDir}/${file}`;
        if (!fs.existsSync(fileAbs)) {
          console.warn(
            `[irsdkNativeModule] Native module not found at: ${fileAbs}`
          );
          return;
        }
        const nodeFile = fs.readFileSync(fileAbs);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, nodeFile);
      });
    },
  };
}
