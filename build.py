"""Builds the Souls & Acquisitions website into public/.

Each page is a body in pages/<name>.html; this script wraps it in the shared head, header and footer.
Run:  python3 build.py        (no dependencies; Cloudflare Pages serves public/ as is)
"""
import pathlib, re, sys, html as H, datetime

ROOT = pathlib.Path(__file__).parent
SITE = 'https://acquiresouls.com'
EMAIL = 'sang@acquiresouls.com'

PAGES = {  # file: (title, description, og image, nav key)
    'index': ('Souls & Acquisitions — a Hell Co. management game',
              'You are middle management in Hell. Build armies to beat enemies you never see, judging only from battle reports by survivors who may be lying. A detective strategy and management game for PC.',
              'img/shots/tower-street.jpg', ''),
    'board': ('The board — Souls & Acquisitions', 'This week’s challenge at Hell Co., the leaderboards of Skirmish, Special Projects and Endless Audit, and every past record.',
              'img/shots/hall-of-records.jpg', 'board'),
    'gallery': ('Gallery — Souls & Acquisitions', 'Screenshots from Souls & Acquisitions: Hell HQ, the campaign office, the map wall, the muster table and more.',
                'img/shots/hq-tower.jpg', 'gallery'),
    'media': ('Media — Souls & Acquisitions', 'Hell Co. has its own media: PIP, the office sitcom; DECLASSIFIED, the case files; and ORIENTATION, the tutorials.',
              'img/video/pip-s1e01.jpg', 'media'),
    'press': ('Press kit — Souls & Acquisitions', 'Fact sheet, description, features, screenshots and contact for Souls & Acquisitions.',
              'img/shots/campaign-office.jpg', 'press'),
    'news': ('News — Souls & Acquisitions', 'Company bulletins: updates on the game and the dev diary of Souls & Acquisitions.',
             'img/shots/memo-archive.jpg', 'news'),
    'play': ('Play — Souls & Acquisitions', 'The demo: orientation plus your first fiscal year at Hell Co. Coming soon.',
             'img/shots/corridor.jpg', 'play'),
    'privacy': ('Privacy — Souls & Acquisitions', 'What we hold about you when you play Souls & Acquisitions, send feedback or sign in for the challenge boards, and how to delete it.',
                'img/shots/memo-archive.jpg', ''),   # text: pages/privacy.md
    '404': ('Not found — Souls & Acquisitions', 'This page has been misfiled.', 'img/shots/memo-archive.jpg', ''),
}

NAV = [('index.html#game', 'The game', 'game'), ('board.html', 'The board', 'board'), ('gallery.html', 'Gallery', 'gallery'), ('media.html', 'Media', 'media'), ('news.html', 'News', 'news'),
       ('press.html', 'Press kit', 'press'), ('index.html#contact', 'Contact', 'contact')]


def head(name, title, desc, og, kind='website'):
    canon = SITE + ('/' if name == 'index' else f'/{name}')
    return f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{desc}">
<link rel="canonical" href="{canon}">
<meta property="og:type" content="{kind}">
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
<link rel="alternate" type="application/rss+xml" title="Souls &amp; Acquisitions news" href="/news/feed.xml">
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
        <ul><li><a href="/#game">The game</a></li><li><a href="/board.html">The board</a></li><li><a href="/gallery.html">Gallery</a></li><li><a href="/media.html">Media</a></li><li><a href="/news.html">News</a> · <a href="/news/feed.xml">RSS</a></li><li><a href="/press.html">Press kit</a></li><li><a href="/play.html">Play</a></li><li><a href="/privacy.html">Privacy</a></li></ul>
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


# ---------- news (0.99 site: Company bulletin) ----------
# A post is posts/<yyyy-mm-dd>-<slug>.md with a front matter block (title, date, tag: update | diary, cover, summary,
# draft). Drafts are left out unless built with --drafts (for a preview only; never commit a --drafts build).
TAGS = {'update': 'Update', 'diary': 'Dev diary'}


def inline(t):
    t = H.escape(t, quote=False)
    t = re.sub(r'!\[([^\]]*)\]\(([^)\s]+)\)', r'<img src="\2" alt="\1" loading="lazy">', t)
    t = re.sub(r'\[([^\]]+)\]\(([^)\s]+)\)', r'<a href="\2">\1</a>', t)
    t = re.sub(r'\*\*(.+?)\*\*', r'<strong>\1</strong>', t)
    t = re.sub(r'(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])', r'<em>\1</em>', t)
    t = re.sub(r'`([^`]+)`', r'<code>\1</code>', t)
    t = re.sub(r'\[Sang: ([^\]]+)\]', r'<mark class="todo">Sang: \1</mark>', t)
    return t


def markdown(src):
    """The small Markdown the posts use: ## headings, paragraphs, - lists, 1. lists, > quotes, | tables |, images."""
    out, lines, i = [], src.strip('\n').split('\n'), 0
    while i < len(lines):
        ln = lines[i]
        if not ln.strip(): i += 1; continue
        m = re.match(r'(#{2,4})\s+(.*)', ln)
        if m:
            n = len(m.group(1)); out.append(f'<h{n}>{inline(m.group(2))}</h{n}>'); i += 1; continue
        if ln.startswith('|'):
            rows = []
            while i < len(lines) and lines[i].startswith('|'):
                rows.append([c.strip() for c in lines[i].strip().strip('|').split('|')]); i += 1
            head_, body_ = rows[0], [r for r in rows[1:] if not all(re.fullmatch(r':?-+:?', c) for c in r)]
            out.append('<div class="tbl"><table><thead><tr>' + ''.join(f'<th>{inline(c)}</th>' for c in head_) + '</tr></thead><tbody>'
                       + ''.join('<tr>' + ''.join(f'<td>{inline(c)}</td>' for c in r) + '</tr>' for r in body_) + '</tbody></table></div>')
            continue
        for pat, tag in ((r'[-*]\s+', 'ul'), (r'\d+\.\s+', 'ol')):
            if re.match(pat, ln):
                items = []
                while i < len(lines) and re.match(pat, lines[i]):
                    items.append(re.sub('^' + pat, '', lines[i])); i += 1
                    while i < len(lines) and lines[i].startswith('  ') and lines[i].strip():
                        items[-1] += ' ' + lines[i].strip(); i += 1
                out.append(f'<{tag}>' + ''.join(f'<li>{inline(x)}</li>' for x in items) + f'</{tag}>')
                break
        else:
            if ln.startswith('>'):
                q = []
                while i < len(lines) and lines[i].startswith('>'):
                    q.append(lines[i][1:].strip()); i += 1
                out.append(f'<blockquote><p>{inline(" ".join(q))}</p></blockquote>')
                continue
            para = []
            while i < len(lines) and lines[i].strip() and not re.match(r'(#{2,4}\s|[-*]\s|\d+\.\s|>|\|)', lines[i]):
                para.append(lines[i].strip()); i += 1
            out.append(f'<p>{inline(" ".join(para))}</p>')
    return '\n'.join(out)


def read_posts(drafts):
    posts = []
    for f in sorted((ROOT / 'posts').glob('*.md')):
        txt = f.read_text(encoding='utf-8')
        m = re.match(r'---\n(.*?)\n---\n(.*)', txt, re.S)
        meta = {k.strip(): v.strip().strip('"') for k, v in (l.split(':', 1) for l in m.group(1).split('\n') if ':' in l)}
        meta['draft'] = meta.get('draft', 'false').lower() == 'true'
        if meta['draft'] and not drafts: continue
        meta['slug'] = re.sub(r'^\d{4}-\d{2}-\d{2}-', '', f.stem)
        meta['html'] = markdown(m.group(2))
        meta['d'] = datetime.date.fromisoformat(meta['date'])
        assert meta['tag'] in TAGS, f'{f.name}: tag must be one of {list(TAGS)}'
        posts.append(meta)
    return sorted(posts, key=lambda p: (p['d'], int(p.get('order', 0))), reverse=True)   # same day: the higher 'order' is newer


def nice_date(d): return f'{d.day} {d.strftime("%B %Y")}'


def news_card(p):
    return f'''<article class="nw-card" data-tag="{p['tag']}">
  <a class="nw-cover" href="/news/{p['slug']}.html"><img src="/{p['cover']}" alt="" loading="lazy"></a>
  <div class="nw-body">
    <p class="nw-meta"><span class="nw-tag {p['tag']}">{TAGS[p['tag']]}</span> <time datetime="{p['date']}">{nice_date(p['d'])}</time>{' <span class="nw-draft">DRAFT</span>' if p['draft'] else ''}</p>
    <h2><a href="/news/{p['slug']}.html">{H.escape(p['title'])}</a></h2>
    <p>{H.escape(p['summary'])}</p>
  </div>
</article>'''


def build_news(out, drafts):
    posts = read_posts(drafts)
    (out / 'news').mkdir(exist_ok=True)
    cards = '\n'.join(news_card(p) for p in posts) or '<p class="nw-empty">No bulletins yet. The memo is being drafted.</p>'
    body = f'''<section class="page-head">
  <img class="bg" src="/img/shots/memo-archive.jpg" alt="">
  <div class="wrap">
    <p class="eyebrow">Company bulletin</p>
    <h1>News from Hell Co.</h1>
    <p class="lede">Updates on the game, and the dev diary: how Souls &amp; Acquisitions is being made.</p>
  </div>
</section>
<section class="wrap nw-list">
  <div class="nw-filter" role="group" aria-label="Show">
    <button type="button" data-f="all" aria-pressed="true">All</button><button type="button" data-f="update" aria-pressed="false">Updates</button><button type="button" data-f="diary" aria-pressed="false">Dev diary</button>
    <a class="nw-rss" href="/news/feed.xml">RSS feed</a>
  </div>
  {cards}
</section>
<script>
document.querySelector('.nw-filter').addEventListener('click', (e) => {{
  const b = e.target.closest('button'); if (!b) return;
  document.querySelectorAll('.nw-filter button').forEach((x) => x.setAttribute('aria-pressed', x === b));
  document.querySelectorAll('.nw-card').forEach((c) => {{ c.hidden = b.dataset.f !== 'all' && c.dataset.tag !== b.dataset.f; }});
}});
</script>
'''
    title, desc, og, key = PAGES['news']
    (out / 'news.html').write_text(head('news', title.replace('&', '&amp;'), desc.replace('&', '&amp;'), og) + header(key) + body + footer(), encoding='utf-8')
    for k, p in enumerate(posts):
        newer, older = (posts[k - 1] if k > 0 else None), (posts[k + 1] if k + 1 < len(posts) else None)
        nav = '<nav class="nw-pager">' + (f'<a href="/news/{older["slug"]}.html">← {H.escape(older["title"])}</a>' if older else '<span></span>') + \
              (f'<a href="/news/{newer["slug"]}.html">{H.escape(newer["title"])} →</a>' if newer else '<span></span>') + '</nav>'
        body = f'''<article class="nw-post">
  <header class="nw-head">
    <img class="bg" src="/{p['cover']}" alt="">
    <div class="wrap">
      <p class="eyebrow"><a href="/news.html">Company bulletin</a> · {TAGS[p['tag']]}{' · DRAFT' if p['draft'] else ''}</p>
      <h1>{H.escape(p['title'])}</h1>
      <p class="nw-memo">FROM: Sang, Hell Co. Games Division &nbsp;·&nbsp; DATE: <time datetime="{p['date']}">{nice_date(p['d'])}</time></p>
    </div>
  </header>
  <div class="wrap"><div class="nw-sheet">
{p['html']}
  </div>{nav}</div>
</article>
'''
        t = f"{p['title']} — Souls & Acquisitions"
        (out / 'news' / f"{p['slug']}.html").write_text(head(f"news/{p['slug']}", H.escape(t), H.escape(p['summary']), p['cover'], 'article') + header('news') + body + footer(), encoding='utf-8')
    items = ''.join(f'''<item><title>{H.escape(p['title'])}</title><link>{SITE}/news/{p['slug']}</link><guid>{SITE}/news/{p['slug']}</guid><pubDate>{datetime.datetime.combine(p['d'], datetime.time(9)).strftime('%a, %d %b %Y %H:%M:%S +0900')}</pubDate><category>{TAGS[p['tag']]}</category><description>{H.escape(p['summary'])}</description></item>''' for p in posts)
    (out / 'news' / 'feed.xml').write_text(f'''<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Souls &amp; Acquisitions news</title><link>{SITE}/news</link><description>Updates and the dev diary of Souls &amp; Acquisitions.</description><language>en</language>{items}</channel></rss>
''', encoding='utf-8')
    print('built news:', len(posts), 'post(s)' + (' (drafts included)' if drafts else ''))
    return posts


def privacy_page():
    meta, text = re.match(r'---\n(.*?)\n---\n(.*)', (ROOT / 'pages' / 'privacy.md').read_text(encoding='utf-8'), re.S).groups()
    assert '[Sang' not in text, 'privacy.md still has open questions'
    d = datetime.date.fromisoformat(re.search(r'updated: (\S+)', meta).group(1))
    text = markdown(text).replace(EMAIL, f'<a href="mailto:{EMAIL}">{EMAIL}</a>')
    return f'''<article class="nw-post">
  <header class="nw-head">
    <img class="bg" src="/img/shots/memo-archive.jpg" alt="">
    <div class="wrap">
      <h1>Privacy</h1>
      <p class="nw-memo">Last updated <time datetime="{d}">{nice_date(d)}</time></p>
    </div>
  </header>
  <div class="wrap"><div class="nw-sheet">
{text}
  </div></div>
</article>
'''


def build():
    drafts = '--drafts' in sys.argv
    out = ROOT / 'public'
    if '--out' in sys.argv:   # a preview copy somewhere else (used with --drafts so drafts never land in public/)
        import shutil
        out = pathlib.Path(sys.argv[sys.argv.index('--out') + 1])
        if out.exists(): shutil.rmtree(out)
        shutil.copytree(ROOT / 'public', out)
    elif drafts:
        sys.exit('--drafts needs --out <folder>: drafts must not be built into public/')
    posts = build_news(out, drafts)
    for name, (title, desc, og, key) in PAGES.items():
        if name == 'news': continue
        body = privacy_page() if name == 'privacy' else (ROOT / 'pages' / f'{name}.html').read_text(encoding='utf-8')
        html = head(name, title.replace('&', '&amp;'), desc.replace('&', '&amp;'), og) + header(key) + body + footer()
        (out / f'{name}.html').write_text(html, encoding='utf-8')
        print('built', name)
    urls = ['/', '/board', '/gallery', '/media', '/news', '/press', '/play', '/demo/', '/privacy'] + [f"/news/{p['slug']}" for p in posts if not p['draft']]
    (out / 'sitemap.xml').write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + ''.join(f'<url><loc>{SITE}{u}</loc></url>\n' for u in urls) + '</urlset>\n', encoding='utf-8')


if __name__ == '__main__':
    build()
