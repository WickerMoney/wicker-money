/* global document, localStorage */
// Applies the remembered theme before first paint; otherwise a dark-mode user
// gets a white flash while the bundle loads. index.html loads this as a plain,
// render-blocking <script src> in <head>, so it runs before the body paints.
//
// It lives in its own file rather than inline in index.html because the API
// serves the app with `script-src 'self'`, which blocks inline scripts.
//
// The key must match THEME_STORAGE_KEY in src/theme/themeStorage.ts (a test
// checks). Storage can throw (private windows, blocked cookies), hence the
// try/catch; the app applies the theme again once the bundle loads.
try {
  var theme = localStorage.getItem('wickermoney.theme');
  // A theme a plugin contributes is remembered apart, as "<mode>|<plugin id>|<theme id>"; only its mode is
  // applied here (the tokens come from the plugin's manifest once the app has loaded and validated it).
  // The key must match PLUGIN_THEME_STORAGE_KEY in src/theme/pluginThemeStorage.ts (a test checks).
  var plugin = localStorage.getItem('wickermoney.theme.plugin');
  var mode = plugin === null ? null : plugin.split('|')[0];
  if (mode === 'light' || mode === 'dark') {
    document.documentElement.setAttribute('data-theme', mode);
  } else if (theme === 'light' || theme === 'dark') {
    document.documentElement.setAttribute('data-theme', theme);
  }
} catch {
  // Storage is blocked; the app falls back to the system theme once it loads.
}
