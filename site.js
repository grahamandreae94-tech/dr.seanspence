// Shared page behaviour: mobile menu, scroll reveal, pipeline bars.
(function () {
  const menu = document.getElementById('menu');
  const menuBtn = document.querySelector('.menu-btn');
  if (menu && menuBtn) {
    menuBtn.addEventListener('click', () => {
      const open = menu.classList.toggle('open');
      menuBtn.setAttribute('aria-expanded', String(open));
    });
    menu.querySelectorAll('a').forEach(a => a.addEventListener('click', () => menu.classList.remove('open')));
  }

  const io = new IntersectionObserver(entries => {
    entries.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
  }, { threshold: .12 });
  document.querySelectorAll('.reveal').forEach(el => io.observe(el));

  // Animated pipeline bars, scaled to the largest project (issues page).
  const pipeline = document.getElementById('pipeline');
  if (pipeline) {
    const fills = [...pipeline.querySelectorAll('.fill')];
    const max = Math.max(...fills.map(f => +f.dataset.v));
    const pio = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        fills.forEach(f => { f.style.width = (f.dataset.v / max * 92) + '%'; });
        pio.disconnect();
      }
    }, { threshold: .3 });
    pio.observe(pipeline);
  }
})();
