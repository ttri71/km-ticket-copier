// Applies the saved theme before the popup is drawn, so it never flashes the wrong colors.
// Themes: "white" (original white, sun icon), "blue" (default, CalCheck style, half-circle icon), "dark" (moon icon).
// The header button cycles them (popup.js). Saved per Chrome profile. Older saved values: "light" → blue.
try {
  const t = localStorage.getItem('kmTheme');
  if (t === 'white' || t === 'dark') document.documentElement.dataset.theme = t;
} catch (_) { /* storage unavailable: default blue */ }
