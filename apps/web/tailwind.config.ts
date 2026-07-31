import type { Config } from 'tailwindcss';
import preset from '@filmo/ui/tailwind-preset';

const config: Config = {
  presets: [preset as Config],
  content: [
    './src/**/*.{ts,tsx}',
    // Components live in the workspace package, so Tailwind must scan it too —
    // otherwise their classes get purged from the production bundle.
    '../../packages/ui/src/**/*.{ts,tsx}',
  ],
};

export default config;
