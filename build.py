"""Builds the Souls & Acquisitions website into public/.

Each page is a body in pages/<name>.html; this script wraps it in the shared head, header and footer.
Run:  python3 build.py        (no dependencies; Cloudflare Pages serves public/ as is)
"""
import pathlib, re

ROOT = pathlib.Path(__file__).parent
SITE = 'https://acquiresouls.com'
EMAIL = 'sang@acquiresouls.com'

PAGES = {  # file: (title, description, og image, nav key)
    'index': ('Souls & Acquisitions — a Hell Co. management game',
              'You are middle management in Hell. Build armies to beat enemies you never see, judging only from battle reports by survivors who may be lying. A detective strategy and management game for PC.',
              'img/shots/tower-street.jpg', ''),
    'gallery': ('Gallery — Souls & Acquisitions', 'Screenshots from Souls & Acquisitions: Hell HQ, the campaign office, the map wall, the muster table and more.',
                'img/shots/hq-tower.jpg', 'gallery'),
    'media': ('Media — Souls & Acquisitions', 'Hell Co. has its own media: PIP, the office sitcom; DECLASSIFIED, the case files; and ORIENTATION, the tutorials.',
              'img/video/pip-s1e01.jpg', 'media'),
    'press': ('Press kit — Souls & Acquisitions', 'Fact sheet, description, features, screenshots and contact for Souls & Acquisitions.',
              'img/shots/campaign-office.jpg', 'press'),
    'play': ('Play — Souls & Acquisitions', 'The demo: orientation plus your first fiscal year at Hell Co. Coming soon.',
             'img/shots/corridor.jpg', 'play'),
    '404': ('Not found — Souls & Acquisitions', 'This page has been misfiled.', 'img/shots/memo-archive.jpg', ''),
}

NAV = [('index.html#game', 'The game', 'game'), ('gallery.html', 'Gallery', 'gallery'), ('media.html', 'Media', 'media'),
       ('press.html', 'Press kit', 'press'), ('index.html#contact', 'Contact', 'contact')]


def head(name, title, desc, og):
    canon = SITE + ('/' if name == 'index' else f'/{name}')
    return f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{desc}">
<link rel="canonical" href="{canon}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Souls &amp; Acquisitions">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{desc}">
<meta property="og:url" content="{canon}">
<meta property="og:image" content="{SITE}/{og}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#1c110c">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/BigShouldersStencilDisplay-VF.ttf" as="font" type="font/ttf" crossorigin>
<link rel="stylesheet" href="/css/site.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
'''


def header(key):
    cur = ' aria-current="page"'
    links = ''.join(f'<a href="/{href}"{cur if k == key else ""}>{label}</a>' for href, label, k in NAV)
    play = '<a class="cta" href="/play.html"' + (' aria-current="page"' if key == 'play' else '') + '>Play</a>'
    return f'''<header class="site-head">
  <div class="wrap">
    <a class="brand" href="/"><b>SOULS &amp; ACQUISITIONS</b><small>A Hell Co. management game</small></a>
    <button class="menu-btn" type="button" aria-expanded="false" aria-controls="nav">Menu</button>
    <nav class="nav" id="nav" aria-label="Main">{links}{play}</nav>
  </div>
</header>
<main id="main">
'''


def footer():
    return f'''</main>
<footer class="site-foot">
  <div class="wrap">
    <div class="cols">
      <div>
        <h2>Souls &amp; Acquisitions</h2>
        <p>A detective strategy and management game for PC. You are middle management in Hell.</p>
        <p><a href="mailto:{EMAIL}">{EMAIL}</a></p>
      </div>
      <div>
        <h2>The site</h2>
        <ul><li><a href="/#game">The game</a></li><li><a href="/gallery.html">Gallery</a></li><li><a href="/media.html">Media</a></li><li><a href="/press.html">Press kit</a></li><li><a href="/play.html">Play</a></li></ul>
      </div>
      <div>
        <h2>Follow</h2>
        <ul><li>Steam page: coming soon</li><li>YouTube and TikTok: coming soon</li><li><a href="mailto:{EMAIL}?subject=Playtest">Join the playtest</a></li></ul>
      </div>
    </div>
    <p class="fine">© 2026 Sangwoo Kang. Hell Co. is a fictional company. Any resemblance to your actual employer is, regrettably, a coincidence.</p>
  </div>
</footer>
<script src="/js/site.js" defer></script>
</body>
</html>
'''


def build():
    out = ROOT / 'public'
    for name, (title, desc, og, key) in PAGES.items():
        body = (ROOT / 'pages' / f'{name}.html').read_text(encoding='utf-8')
        html = head(name, title.replace('&', '&amp;'), desc.replace('&', '&amp;'), og) + header(key) + body + footer()
        (out / f'{name}.html').write_text(html, encoding='utf-8')
        print('built', name)


if __name__ == '__main__':
    build()
