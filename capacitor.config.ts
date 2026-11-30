import type { CapacitorConfig } from '@capacitor/cli';

// The Android app (phone, tablet and Android TV) wraps the built page in dist/. See README → Android app.
const config: CapacitorConfig = {
  appId: 'com.buttermilkstudios.fundmental',
  appName: 'FundMental',
  webDir: 'dist',
  backgroundColor: '#0e1116',
  android: {
    backgroundColor: '#0e1116',
    allowMixedContent: false,
  },
  plugins: {
    SystemBars: {
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
      style: 'DARK',
    },
  },
};

export default config;
