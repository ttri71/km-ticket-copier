// Applies the saved light/dark theme before the popup is drawn, so it never flashes white.
// The moon/sun button in the popup header switches it (popup.js). Saved per Chrome profile.
try {
  if (localStorage.getItem('kmTheme') === 'dark') document.documentElement.dataset.theme = 'dark';
} catch (_) { /* storage unavailable: stay light */ }
