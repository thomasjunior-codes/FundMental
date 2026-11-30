/**
 * Where the published site lives. The Android app reads the day's data from there, so it stays current without a
 * new APK; the copy built into the APK is the fallback (offline, or before GitHub Pages is switched on).
 * Set VITE_DATA_URL when building to point elsewhere.
 */
export const LIVE_SITE = (import.meta.env.VITE_DATA_URL || 'https://thomasjunior-codes.github.io/FundMental/').replace(/\/?$/, '/');
