"""Builds vendor/docs/p5.json (hover help) from the JSDoc comments in p5's unminified build.

Usage: python3 tools/build-p5-docs.py path/to/p5/lib/p5.js vendor/docs/p5.json
Get p5.js with `npm pack p5@<version>` (it's in package/lib/p5.js).
"""
import re, json, html, sys
src = open(sys.argv[1]).read()
blocks = re.findall(r'/\*\*([\s\S]*?)\*/', src)
def clean(t):
    t = re.sub(r'^\s*\* ?', '', t, flags=re.M)
    return t
def plain(t):
    t = re.sub(r'<a [^>]*>(.*?)</a>', r'\1', t, flags=re.S)
    t = re.sub(r'<[^>]+>', '', t)
    t = html.unescape(t).replace('`', '')
    return re.sub(r'\s+', ' ', t).strip()
def first_sentences(t, n=2, limit=240):
    parts = re.split(r'(?<=[.!?])\s+(?=[A-Z])', t)
    out = ''
    for p in parts[:n]:
        if len(out) + len(p) > limit and out: break
        out = (out + ' ' + p).strip()
    return out[:limit + 40]
cls = None; docs = {}
for raw in blocks:
    b = clean(raw)
    m = re.search(r'@class\s+(\S+)', b)
    if m: cls = m.group(1); continue
    if '@private' in b: continue
    fm = re.search(r'@for\s+(\S+)', b)
    mm = re.search(r'@method\s+(\w+)', b); pm = re.search(r'@property\s+(?:\{([^}]*)\}\s+)?(\w+)', b)
    if not mm and not pm: continue
    nm = (mm or pm).group(mm and 1 or 2)
    if fm: ok = fm.group(1) == 'p5'
    else: ok = ('p5.prototype.' + nm) in src or ('_main.default.prototype.' + nm + ' ') in src or ("_setProperty('" + nm + "'") in src or ('"' + nm + '"' in src and cls in (None, 'p5'))
    if not ok: continue
    desc = first_sentences(plain(b.split('\n@')[0].split('@')[0]))
    if mm:
        name = mm.group(1)
        params = []
        for p in re.finditer(r'@param\s+\{([^}]*)\}\s+(\[[^\]]+\]|\S+)\s*([\s\S]*?)(?=\n@|\Z)', b):
            pname = p.group(2); opt = pname.startswith('[')
            pname = pname.strip('[]').split('=')[0]
            params.append({'n': pname, 't': p.group(1), 'd': first_sentences(plain(p.group(3)), 1, 140), 'o': opt})
        rm = re.search(r'@return\s+\{([^}]*)\}\s*([\s\S]*?)(?=\n@|\Z)', b)
        ret = {'t': rm.group(1), 'd': first_sentences(plain(rm.group(2)), 1, 120)} if rm else None
        e = docs.setdefault(name, {'k': 'f', 'd': '', 'sigs': []})
        if desc and not e['d']: e['d'] = desc
        if len(e['sigs']) < 3:
            sig = {'p': params}
            if ret: sig['r'] = ret
            if sig not in e['sigs']: e['sigs'].append(sig)
    else:
        name = pm.group(2)
        if name in docs: continue
        docs[name] = {'k': 'v', 't': pm.group(1) or '', 'd': desc}
# drop entries without description
docs = {k: v for k, v in docs.items() if v.get('d')}
json.dump(docs, open(sys.argv[2], 'w'), separators=(',', ':'), ensure_ascii=False)
print(len(docs), 'entries')
