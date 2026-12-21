# Reads the saved GoDaddy pages and writes their text, links and photos per section to site/content/<page>.json.
# Usage: python3 -I site/tools/extract.py <capture>/html
# The JSON is what the page renderers use, so the words stay exactly as on moonautodetailing.com.
import sys, re, json, os
from bs4 import BeautifulSoup

SRC = sys.argv[1]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'content')
SKIP = ('banner', 'header', 'footer', 'cookie', 'popup', 'messaging')

def clean(el):
    x = el.decode_contents()
    x = re.sub(r'\s(class|id|data-[a-z-]+|role|aria-[a-z-]+|style|rel|target|color|alignment|tabindex)="[^"]*"', '', x)
    for _ in range(3):
        x = re.sub(r'<span>(.*?)</span>', r'\1', x, flags=re.S)
    x = re.sub(r'<p>\s*(<ul>.*?</ul>)\s*</p>', r'\1', x, flags=re.S)
    x = re.sub(r'<p>\s*</p>', '', x)
    x = x.replace('\n', '')
    return x.strip()

def bg(sec, styles):
    for c in sec.get('class', []):
        m = styles.get(c)
        if m: return m
    return None

def img_info(el):
    src = el.get('data-srclazy') or el.get('src', '')
    if 'data:image' in src or not src: return None
    m = re.search(r'isteam/(?:ip/[^/]+|stock)/(.+?)(?:/:/(.*))?$', src)
    if not m: return None
    name = m.group(1)
    if '/stock/' in src: name = 'stock_' + name
    spec = m.group(2) or ''
    cr = re.search(r'cr=t:([\d.]+)%25,l:([\d.]+)%25,w:([\d.]+)%25,h:([\d.]+)%25', spec)
    rs = re.search(r'rs=w:([\d.]+)(?:,h:([\d.]+))?', spec)
    return {'file': name, 'crop': [float(v) for v in cr.groups()] if cr else None,
            'rs': [round(float(v)) if v else None for v in rs.groups()] if rs else None, 'alt': el.get('alt')}

# Every photo gets an entry in site/images.json (same crop as GoDaddy) so images.py makes web sizes of it.
MAN_PATH = os.path.join(OUT, '..', 'images.json')
MAN = json.load(open(MAN_PATH))
ALTS = json.load(open(os.path.join(OUT, 'alts.json')))

def register(im):
    f = im['file'].replace('%20', '_').replace('%E2%80%AF', '_')
    stem = re.sub(r'[^a-z0-9]+', '-', f.rsplit('.', 1)[0].lower())[:12].strip('-')
    name = stem + ('-t%d' % round(im['crop'][0] * 100) if im['crop'] else '')
    rs = (im['rs'] or [None])[0]
    widths = [rs, rs * 2] if rs else [640, 1280, 1920]
    spec = {'src': f, 'widths': widths}
    if im['crop']: spec['crop'] = im['crop']
    if name not in MAN or MAN[name].get('auto'):
        spec['auto'] = True
        MAN[name] = spec
    if not im.get('alt'): im['alt'] = ALTS.get(im['file'].replace('%20', ' '), ALTS.get(f))
    return name

for fn in sorted(os.listdir(SRC)):
    if not fn.endswith('.html') or fn == 'home.html': continue
    h = open(os.path.join(SRC, fn), encoding='utf8').read()
    # background colours by glamor class
    styles = {}
    for cls, val in re.findall(r'\.x \.(c1-[a-z0-9]+)\{background-color:([^}]+)\}', h):
        styles.setdefault(cls, val)
    s = BeautifulSoup(h, 'html.parser')
    for t in s(['script', 'style', 'noscript']): t.decompose()
    widgets = []
    for w in s.find_all('div', class_='widget'):
        typ = [c for c in w.get('class', []) if c.startswith('widget-')][-1].replace('widget-', '')
        typ = typ.split('-', 1)[1]
        if typ.split('-')[0] in SKIP: continue
        sec = w.find(attrs={'data-ux': 'Section'}) or w
        d = {'type': typ, 'bg': bg(sec, styles), 'fields': {}, 'order': [], 'buttons': [], 'images': []}
        bgimg = sec.find(attrs={'style': re.compile('background-image')})
        for el in w.find_all(True):
            aid = el.get('data-aid')
            if el.name == 'img':
                info = img_info(el)
                if info and info not in d['images']:
                    info['aid'] = aid; d['images'].append(info)
            if el.name == 'a' and (el.get('data-ux', '').startswith('Button') or 'CTA' in (aid or '') or el.get('data-ux') in ('ContentCardButton',)):
                b = {'text': el.get_text(' ', strip=True), 'href': el.get('href'), 'aid': aid}
                if b not in d['buttons']: d['buttons'].append(b)
            if not aid or aid in d['fields']: continue
            f = {'tag': el.name, 'ux': el.get('data-ux'), 'text': ' '.join(el.get_text(' ', strip=True).split())}
            if el.name in ('div', 'p', 'span', 'td', 'li') and el.find(['p', 'ul', 'strong', 'em', 'a', 'br', 'table']):
                f['html'] = clean(el)
            if el.name == 'a': f['href'] = el.get('href')
            d['fields'][aid] = f; d['order'].append(aid)
        widgets.append(d)
    for w in widgets:
        for im in w['images']:
            im['name'] = register(im)
    json.dump(widgets, open(os.path.join(OUT, fn.replace('.html', '.json')), 'w'), indent=1, ensure_ascii=False)
    print(fn, len(widgets), [w['type'] for w in widgets])
json.dump(MAN, open(MAN_PATH, 'w'), indent=1)
