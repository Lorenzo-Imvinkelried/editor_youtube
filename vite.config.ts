import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { localAudioVaultPlugin } from './viteLocalAudioVaultPlugin.mjs';
import { localBrandLogoPlugin } from './viteLocalBrandPlugin.mjs';
import { localColabChatterboxPlugin } from './viteColabChatterboxPlugin.mjs';
import { localEdgeTtsPlugin } from './viteEdgeTtsPlugin.mjs';
import { localSfxLibraryPlugin } from './viteLocalSfxPlugin.mjs';

export default defineConfig({
  plugins: [
    react(),
    localAudioVaultPlugin(),
    localBrandLogoPlugin(),
    localColabChatterboxPlugin(),
    localEdgeTtsPlugin(),
    localSfxLibraryPlugin()
  ],
  server: {
    port: 5173
  }
});
