if (['coach.svtp.duckdns.org','trener.svtp.duckdns.org'].includes(location.hostname)) {
  const preference=matchMedia('(prefers-color-scheme: dark)');
  function updateCoachAuthTheme() {
    let theme;
    try { theme=localStorage.getItem('svoy-landing-theme'); } catch {}
    document.documentElement.dataset.coachAuthTheme=
      theme==='light' || theme==='dark' ? theme : preference.matches ? 'dark' : 'light';
  }
  updateCoachAuthTheme();
  preference.addEventListener('change',updateCoachAuthTheme);
  window.addEventListener('storage',updateCoachAuthTheme);
}

if (location.hostname.startsWith('a.a.a.') && ['', '#registration'].includes(location.hash)) {
  history.replaceState(null,'',location.pathname+location.search+'#login');
}
