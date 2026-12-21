(function () {
  var KEY = 'peaket.theme';
  var media = null;
  try {
    media = window.matchMedia('(prefers-color-scheme: dark)');
  } catch (e) {}
  function stored() {
    try {
      var value = window.localStorage.getItem(KEY);
      return value === 'dark' || value === 'light' ? value : null;
    } catch (e) {
      return null;
    }
  }
  function apply() {
    var theme = stored();
    if (!theme && media) theme = media.matches ? 'dark' : 'light';
    if (theme) document.documentElement.dataset.seedUserColorScheme = theme;
  }
  apply();
  try {
    if (media && media.addEventListener) media.addEventListener('change', apply);
    else if (media && media.addListener) media.addListener(apply);
  } catch (e) {}
  try {
    if (window.addEventListener) {
      window.addEventListener('storage', function (event) {
        if (!event || event.key === KEY || event.key === null) apply();
      });
    }
  } catch (e) {}
})();
