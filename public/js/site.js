// Souls & Acquisitions site: mobile menu, scroll reveal, gallery lightbox.
(function () {
  var btn = document.querySelector('.menu-btn'), nav = document.getElementById('nav');
  if (btn && nav) btn.addEventListener('click', function () {
    var open = nav.classList.toggle('open'); btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  var els = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -8% 0px' });
    els.forEach(function (el) { io.observe(el); });
  } else els.forEach(function (el) { el.classList.add('in'); });
  var dlg = document.getElementById('lightbox');
  if (dlg && dlg.showModal) {
    var im = dlg.querySelector('img'), cap = dlg.querySelector('span');
    document.querySelectorAll('[data-lightbox]').forEach(function (a) {
      a.addEventListener('click', function (ev) {
        ev.preventDefault(); var t = a.querySelector('img');
        im.src = a.href; im.alt = t.alt; cap.textContent = t.alt; dlg.showModal();
      });
    });
    dlg.addEventListener('click', function (ev) { if (ev.target === dlg || ev.target.hasAttribute('data-close')) dlg.close(); });
  }
})();
