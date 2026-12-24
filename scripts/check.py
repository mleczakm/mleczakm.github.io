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
pages={p: Page(ROOT/p) for p in ('index.html','en/index.html','platnosci-blik/index.html',tester_page,*blog_pages)}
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
tester_forms = [attrs for tag, attrs in pages[tester_page].tags if tag == 'form']
assert [(f.get('id'), f.get('action'), f.get('method')) for f in tester_forms] == [
    ('kontakt-formularz', 'https://formspree.io/f/xaejlvrw', 'POST')], 'Only the contact form may collect details; tester signup must not'
assert any(tag == 'a' and attrs.get('href') == '#instrukcja' and 'data-open' in attrs
           for tag, attrs in pages[tester_page].tags), 'Missing tester instructions link'
for link in (
    'https://groups.google.com/g/testerzy---szkatuka-bajek',
    'https://play.google.com/apps/testing/pl.szkatulka.bajek',
    'https://play.google.com/store/apps/details?id=pl.szkatulka.bajek',
):
    assert link in pages[tester_page].refs, f'Missing invitation link: {link}'
tester_meta = {attrs.get('property') or attrs.get('name'): attrs.get('content') for tag, attrs in pages[tester_page].tags if tag == 'meta'}
assert tester_meta['og:image'] == tester_meta['twitter:image'], 'Tester page: share images differ'
assert (ROOT / tester_meta['og:image'].removeprefix('https://mleczakm.github.io/')).is_file(), 'Tester page: missing share image'
subprocess.run(['node', '--check', str((ROOT / tester_page).with_name('testy.js'))], check=True)

for lang, file in [('pl','index.html'),('en','en/index.html')]:
    p=pages[file]; tags=p.tags
    assert next(a['lang'] for t,a in tags if t=='html')==lang
    assert sum(t=='h1' for t,a in tags)==1
    canonical=next(a['href'] for t,a in tags if t=='link' and a.get('rel')=='canonical')
    assert canonical=='https://mleczakm.github.io/'+('en/' if lang=='en' else '')
    assert {a.get('hreflang') for t,a in tags if t=='link' and a.get('rel')=='alternate'}=={'pl','en','x-default'}
    assert '/platnosci-blik/' in p.refs
    assert 'https://bezreszty.org.pl' in p.refs
    assert any(t=='form' and a.get('action')=='https://formspree.io/f/xdavweok' and a.get('method')=='POST' for t,a in tags)
    assert not any(t=='script' and a.get('src','').startswith('https:') for t,a in tags), 'Unexpected external runtime'
    for m in re.findall(r'<script type="application/ld\+json">(.*?)</script>',p.path.read_text(),re.S): json.loads(m)
assert pages['index.html'].ids==pages['en/index.html'].ids, 'Language section IDs differ'
def alternates(page): return {a['hreflang']: urlsplit(a['href']).path for t,a in page.tags if t=='link' and a.get('rel')=='alternate' and a.get('hreflang')}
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
ET.parse(ROOT/'sitemap.xml')
subprocess.run(['python3',str(ROOT/'scripts/build.py'),'--check'],check=True)
subprocess.run(['node','--check',str(ROOT/'assets/site.js')],check=True)
print('OK bilingual SEO, BLIK permalink, verification, forms, JSON-LD, sitemap and JS syntax')
