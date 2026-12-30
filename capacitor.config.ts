import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.sheetsketch.editor',
  appName: '오선악보 스케치',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;
