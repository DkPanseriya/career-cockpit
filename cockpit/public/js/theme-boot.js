// Runs before the page paints (loaded first in <head>; the Content-Security-Policy allows no
// inline script): the theme and density chosen in this browser, so nothing flashes.
(function () {
  try {
    var m = JSON.parse(localStorage.getItem('cockpit.ui.v1') || '{}') || {};
    if (m.theme === 'light' || m.theme === 'dark') document.documentElement.setAttribute('data-theme', m.theme);
    if (m.density === 'compact') document.documentElement.setAttribute('data-density', 'compact');
  } catch (e) { /* storage refused: follow the system */ }
}());
