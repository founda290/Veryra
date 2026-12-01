/*
 * Pre-paint theme bootstrap.
 *
 * Why a file and not an inline <script>: the Content-Security-Policy is
 * `script-src 'self'` (next.config.mjs), so an inline snippet would be blocked
 * and the theme would silently stay dark. An external same-origin file satisfies
 * the policy and still runs before first paint, which is the whole point — a
 * stored light theme must not flash dark on every navigation.
 *
 * It must agree with src/components/ThemeToggle.tsx: same storage key, same
 * fallback order (stored value, then the OS preference, then dark).
 *
 * No modules, no framework, no globals: this runs before React exists.
 */
(function () {
  var KEY = 'veyra-theme';
  try {
    var root = document.documentElement;
    var stored = null;
    try {
      stored = window.localStorage.getItem(KEY);
    } catch {
      stored = null; /* storage blocked (private mode) — fall back to the OS preference */
    }
    var theme =
      stored === 'light' || stored === 'dark'
        ? stored
        : typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: light)').matches
          ? 'light'
          : 'dark';
    root.setAttribute('data-theme', theme);
  } catch {
    /* leave the server-rendered data-theme="dark" in place */
  }
})();
