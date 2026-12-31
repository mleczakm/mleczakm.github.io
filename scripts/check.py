#!/usr/bin/env python3
"""Check static-page links, shared locale structure, metadata and local assets."""
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit, unquote
import json
import re
import struct
import subprocess
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]

class Page(HTMLParser):
    def __init__(self, path):
        super().__init__(); self.path=path; self.ids=set(); self.refs=[]; self.tags=[]; self.duplicate=[]
        self.feed(path.read_text())
    def handle_starttag(self, tag, attrs):
        a=dict(attrs); self.tags.append((tag,a))
        if a.get('id'):
            if a['id'] in self.ids: self.duplicate.append(a['id'])
            self.ids.add(a['id'])
        for key in ('href','src'):
            if a.get(key): self.refs.append(a[key])
        if tag=='img': assert 'alt' in a, f'{self.path}: image missing alt'

for generated in ('index.html','en/index.html'):
    assert (ROOT/generated).is_file(), f'{generated} not generated. Run: python3 scripts/build.py'
blog_pages=sorted(str(p.relative_to(ROOT)) for p in (ROOT/'blog').rglob('index.html'))
assert 'blog/index.html' in blog_pages and len(blog_pages)>1, 'Blog not built. Run: cd blog-src && npm ci && npm run build'
tester_page = 'aplikacje/szkatulka-bajek/index.html'
tester_pages = {'pl': tester_page, 'en': 'aplikacje/szkatulka-bajek/en/index.html'}
audio_editions = {'pl': 'aplikacje/grajtam/index.html', 'en': 'aplikacje/audioahoy/index.html'}
pages={p: Page(ROOT/p) for p in ('index.html','en/index.html','platnosci-blik/index.html',*tester_pages.values(),*audio_editions.values(),*blog_pages)}
for file, page in pages.items():
    assert not page.duplicate, (file, page.duplicate)
    for ref in page.refs:
        u=urlsplit(ref)
        if u.scheme or u.netloc: continue
        if not u.path: target=page.path
        elif u.path.startswith('/'): target=ROOT / unquote(u.path).lstrip('/')
        else: target=page.path.parent / unquote(u.path)
        if target.is_dir(): target=target/'index.html'
        assert target.exists(), f'{file}: missing target {ref}'
        if u.fragment and target.suffix=='.html':
            assert unquote(u.fragment) in Page(target).ids, f'{file}: missing fragment {ref}'
    print(f'OK links and unique IDs: {file}')
def alternates(page): return {a['hreflang']: urlsplit(a['href']).path for t,a in page.tags if t=='link' and a.get('rel')=='alternate' and a.get('hreflang')}
for lang, file in audio_editions.items():
    page = pages[file]
    tags = page.tags
    url = 'https://mleczakm.github.io/' + file.removesuffix('index.html')
    meta = {a.get('property') or a.get('name'): a.get('content') for t, a in tags if t == 'meta'}
    assert next(a['lang'] for t, a in tags if t == 'html') == lang
    assert sum(t == 'h1' for t, a in tags) == 1
    assert next(a['href'] for t, a in tags if t == 'link' and a.get('rel') == 'canonical') == meta['og:url'] == url
    assert alternates(page) == {'pl': '/aplikacje/grajtam/', 'en': '/aplikacje/audioahoy/', 'x-default': '/aplikacje/audioahoy/'}
    schema = json.loads(re.search(r'<script type="application/ld\+json">(.*?)</script>', page.path.read_text(), re.S)[1])
    assert schema['url'] == url and schema['inLanguage'] == lang
    assert schema['image'][0] == meta['og:image'] == meta['twitter:image']
    for image in schema['image']:
        assert (ROOT / image.removeprefix('https://mleczakm.github.io/')).is_file(), image
    assert f'<loc>{url}</loc>' in (ROOT / 'sitemap.xml').read_text()
assert pages[audio_editions['pl']].ids == pages[audio_editions['en']].ids, 'Audio editions: section IDs differ'
for lang, file in audio_editions.items():
    folder = (ROOT / file).parent
    for script in ('demo.js', 'app/app.js', 'app/audio-worklet.js', 'app/sw.js'):
        subprocess.run(['node', '--check', str(folder/script)], check=True)
    web_app = folder/'app'
    player = Page(web_app/'index.html')
    assert 'language' in player.ids and '@text.' not in player.path.read_text()
    catalog = json.loads((ROOT/'templates/audio/languages.json').read_text())
    keys = {a['data-t'] for _, a in player.tags if 'data-t' in a}
    js = (web_app/'app.js').read_text()
    keys.update(re.findall(r"MSG\.(\w+)", js))
    keys.update(re.findall(r"say\('([a-z-]+)'", js))
    keys.update(('not-sharing', 'not-accepting'))
    for code, messages in catalog.items():
        assert keys <= messages.keys(), (code, keys - messages.keys())
        assert messages['name'] in js, code
    assert lang in catalog and '@languages@' not in js
    manifest = json.loads((web_app/'manifest.webmanifest').read_text())
    site_manifest = json.loads((folder/'site.webmanifest').read_text())
    assert manifest['lang'] == site_manifest['lang'] == lang
    assert manifest['name'] == site_manifest['name']
    assert manifest['theme_color'] == site_manifest['theme_color']
    assert manifest['start_url'] == manifest['scope'] == manifest['id'] == f'/aplikacje/{folder.name}/app/'
    assert manifest['name'].lower() == folder.name
    assert 'a=ice-ufrag:soundferry' in (web_app/'app.js').read_text()
    for icon in manifest['icons']: assert (web_app/icon['src']).is_file(), f"Audio editions web app: missing {icon['src']}"
    for cached in re.findall(r"'([^']+\.(?:js|css|svg|png|woff2|webmanifest))'", re.search(r'const FILES = \[(.*?)\]', (web_app/'sw.js').read_text(), re.S)[1]):
        assert (ROOT/cached.lstrip('/') if cached.startswith('/') else web_app/cached).is_file(), f'Audio editions web app: missing cached file {cached}'

for lang, file in tester_pages.items():
    tags = pages[file].tags
    assert next(a['lang'] for t, a in tags if t == 'html') == lang, f'{file}: html lang should be {lang}'
    assert [(a.get('id'), a.get('action'), a.get('method')) for t, a in tags if t == 'form'] == [
        ('kontakt-formularz', 'https://formspree.io/f/xaejlvrw', 'POST')], f'{file}: only the contact form may collect details; tester signup must not'
    assert any(t == 'a' and a.get('href') == '#instrukcja' and 'data-open' in a for t, a in tags), f'{file}: missing tester instructions link'
    for link in (
        'https://groups.google.com/g/testerzy---szkatuka-bajek',
        'https://play.google.com/apps/testing/pl.szkatulka.bajek',
        'https://play.google.com/store/apps/details?id=pl.szkatulka.bajek',
    ):
        assert link in pages[file].refs, f'{file}: missing invitation link: {link}'
    address = '/' + file.removesuffix('index.html')
    meta = {a.get('property') or a.get('name'): a.get('content') for t, a in tags if t == 'meta'}
    canonical = next(a['href'] for t, a in tags if t == 'link' and a.get('rel') == 'canonical')
    assert canonical == meta['og:url'] == 'https://mleczakm.github.io' + address, f'{file}: canonical {canonical}'
    assert meta['og:image'] == meta['twitter:image'], f'{file}: share images differ'
    assert (ROOT / meta['og:image'].removeprefix('https://mleczakm.github.io/')).is_file(), f'{file}: missing share image'
    alt = alternates(pages[file])
    assert set(alt) == {'pl', 'en', 'x-default'} and alt[lang] == address, f'{file}: hreflang {alt}'
assert pages[tester_pages['pl']].ids == pages[tester_pages['en']].ids, 'Tester pages: section IDs differ between languages'
assert alternates(pages[tester_pages['pl']]) == alternates(pages[tester_pages['en']]), 'Tester pages: hreflang links are not reciprocal'
subprocess.run(['node', '--check', str((ROOT / tester_page).with_name('testy.js'))], check=True)

ns = {'sm': 'http://www.sitemaps.org/schemas/sitemap/0.9',
      'image': 'http://www.google.com/schemas/sitemap-image/1.1'}
sitemap = {entry.findtext('sm:loc', namespaces=ns): entry
           for entry in ET.parse(ROOT/'sitemap.xml').findall('sm:url', ns)}

for lang, file in [('pl','index.html'),('en','en/index.html')]:
    p=pages[file]; tags=p.tags
    assert next(a['lang'] for t,a in tags if t=='html')==lang
    assert sum(t=='h1' for t,a in tags)==1
    canonical=next(a['href'] for t,a in tags if t=='link' and a.get('rel')=='canonical')
    assert canonical=='https://mleczakm.github.io/'+('en/' if lang=='en' else '')
    assert alternates(p) == {'pl': '/', 'en': '/en/', 'x-default': '/'}
    meta = {a.get('property') or a.get('name'): a.get('content') for t, a in tags if t == 'meta'}
    assert meta['og:url'] == canonical and meta['twitter:card'] == 'summary_large_image'
    assert meta['description'] == meta['og:description'] == meta['twitter:description']
    assert meta['og:title'] == meta['twitter:title']
    assert meta['og:image:alt'] == meta['twitter:image:alt'] and meta['og:image:alt']
    share = meta['og:image']
    assert share == meta['twitter:image'] and share.split('?')[0] == f'https://mleczakm.github.io/assets/social-{lang}.png'
    png = (ROOT / urlsplit(share).path.lstrip('/')).read_bytes()
    assert png[:8] == b'\x89PNG\r\n\x1a\n' and meta['og:image:type'] == 'image/png'
    assert struct.unpack('>II', png[16:24]) == (1200, 630) == (int(meta['og:image:width']), int(meta['og:image:height']))
    images = {'https://mleczakm.github.io' + a['src'] for t, a in tags if t == 'img' and a['alt']}
    listed = {loc.text for loc in sitemap[canonical].findall('image:image/image:loc', ns)}
    assert images == listed, f'{file}: sitemap images differ: {images ^ listed}'
    graph = json.loads(re.search(r'<script type="application/ld\+json">(.*?)</script>', p.path.read_text(), re.S)[1])['@graph']
    web = next(item for item in graph if item['@type'] == 'WebPage')
    assert web['url'] == canonical and web['inLanguage'] == lang
    assert web['primaryImageOfPage']['url'] in images
    assert web['name'] == meta['og:title'] and web['description'] == meta['description']
    assert '/platnosci-blik/' in p.refs
    assert 'https://bezreszty.org.pl' in p.refs
    assert any(t=='form' and a.get('action')=='https://formspree.io/f/xdavweok' and a.get('method')=='POST' for t,a in tags)
    assert not any(t=='script' and a.get('src','').startswith('https:') for t,a in tags), 'Unexpected external runtime'
assert pages['index.html'].ids==pages['en/index.html'].ids, 'Language section IDs differ'
assert '/blog/' in pages['index.html'].refs and '/blog/en/' in pages['en/index.html'].refs, 'Portfolio does not link the blog'
og_seen={}
for file in blog_pages:
    page=pages[file]; tags=page.tags
    lang='en' if file.startswith('blog/en/') else 'pl'
    assert next(a['lang'] for t,a in tags if t=='html')==lang, f'{file}: html lang should be {lang}'
    assert sum(t=='h1' for t,a in tags)==1, f'{file}: expected one h1'
    canonical=next(a['href'] for t,a in tags if t=='link' and a.get('rel')=='canonical')
    assert canonical=='https://mleczakm.github.io/'+file.removesuffix('index.html'), f'{file}: canonical {canonical}'
    for m in re.findall(r'<script type="application/ld\+json">(.*?)</script>',page.path.read_text(),re.S): json.loads(m)
    og=next(a['content'] for t,a in tags if t=='meta' and a.get('property')=='og:image')  # every blog page has its own generated card
    assert og.startswith('https://mleczakm.github.io/blog/og/'), f'{file}: og:image {og}'
    assert og not in og_seen, f'{file}: og:image shared with {og_seen[og]}'; og_seen[og]=file
    png=(ROOT/og.removeprefix('https://mleczakm.github.io/')).read_bytes()
    assert png[:8]==b'\x89PNG\r\n\x1a\n' and struct.unpack('>II',png[16:24])==(1200,630), f'{file}: og:image is not a 1200x630 PNG'
    index='blog/en/index.html' if lang=='en' else 'blog/index.html'
    if file not in ('blog/index.html','blog/en/index.html'): assert '/'+file.removesuffix('index.html') in pages[index].refs, f'{file} missing from {index}'
    alt=alternates(page)
    for code, path in alt.items():  # hreflang pairs must be reciprocal and point at built pages
        target=path.strip('/')+'/index.html'
        assert target in pages, f'{file}: hreflang {code} points to missing {path}'
        if code not in ('x-default',lang): assert alternates(pages[target]).get(lang)=='/'+file.removesuffix('index.html'), f'{file}: {path} does not link back'
for feed in ('blog/rss.xml','blog/en/rss.xml'): assert ET.parse(ROOT/feed).getroot().find('./channel/item') is not None, f'{feed}: no items'
assert 'blog/en/kiddo-on-swoole-scheduler-coroutines/index.html' in blog_pages, 'English Kiddo article not built'
ET.parse(ROOT/'blog/sitemap.xml')
print(f'OK blog: {len(blog_pages)} pages, canonical URLs, JSON-LD, RSS and sitemap')
assert 'weryfikacja' in pages['platnosci-blik/index.html'].ids
for asset in re.findall(r"url\(['\"]?(/[^)'\"]+)", (ROOT/'assets/site.css').read_text()):
    assert (ROOT/asset.lstrip('/')).is_file(), f'Missing CSS asset: {asset}'
subprocess.run(['python3',str(ROOT/'scripts/build.py'),'--check'],check=True)
subprocess.run(['node','--check',str(ROOT/'assets/site.js')],check=True)
print('OK bilingual SEO, BLIK permalink, verification, forms, JSON-LD, sitemap and JS syntax')
