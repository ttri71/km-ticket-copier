// Applies the saved theme before the popup is drawn, so it never flashes the wrong colors.
// Themes: "white" (original white ☀️), "blue" (default, CalCheck style ☁️), "dark" (🌙).
// The header button cycles them (popup.js). Saved per Chrome profile. Older saved values: "light" → blue.
try {
  const t = localStorage.getItem('kmTheme');
  if (t === 'white' || t === 'dark') document.documentElement.dataset.theme = t;
} catch (_) { /* storage unavailable: default blue */ }
