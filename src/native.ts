import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';

/** Android only (phone, tablet, TV). Everything here does nothing in a browser. */
export const isApp = Capacitor.isNativePlatform();

/** Light or dark status and navigation bar icons, to match the page's theme. */
export function setSystemBars(dark: boolean): void {
  if (isApp) SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => undefined);
}

/** Reopened after this long, the app reloads to pick up the day's data. */
const STALE_MS = 6 * 3_600_000;

/**
 * Back (phone gesture, or the remote's back key on TV): close an open tooltip, then go back to the dashboard,
 * then leave the app.
 */
export async function initNative(): Promise<void> {
  if (!isApp) return;
  document.documentElement.classList.add('is-app');
  const { App } = await import('@capacitor/app');
  const loadedAt = Date.now();
  App.addListener('backButton', () => {
    const tip = document.querySelector('.co-tip.on');
    if (tip) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    else if (location.hash && location.hash !== '#/') location.hash = '#/';
    else App.exitApp();
  });
  App.addListener('resume', () => {
    if (Date.now() - loadedAt > STALE_MS) location.reload();
  });
}
