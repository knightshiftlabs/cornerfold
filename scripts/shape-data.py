#!/usr/bin/env python3
"""Packs the definitions of Office's ready-made shapes into src/lib/shapeData.ts.

They are part of the standard for Office files (ECMA-376, presetShapeDefinitions.xml), here in the copy Apache POI carries
(Apache License 2.0). Run once: python3 scripts/shape-data.py presetShapeDefinitions.xml > src/lib/shapeData.ts

Each shape is one line: name | handles | formulas | text box | paths. A formula is "name op a b c"; a path is
"w,h,fill,stroke:" and then its steps: M x y, L x y, C x y x y x y, Q x y x y, A wR hR start sweep, Z.
"""
import sys
from lxml import etree

OPS = {'*/': 'x', '+-': 's', '+/': 'q', '?:': 'i', 'val': 'v'}
STEPS = {'moveTo': 'M', 'lnTo': 'L', 'cubicBezTo': 'C', 'quadBezTo': 'Q', 'close': 'Z'}
tag = lambda e: etree.QName(e).localname
kid = lambda e, n: next((k for k in e if isinstance(k.tag, str) and tag(k) == n), None)

def formula(g):
    op, *rest = g.get('fmla').split()
    return ' '.join([g.get('name'), OPS.get(op, op), *rest])

lines = []
for shape in etree.parse(sys.argv[1]).getroot():
    if not isinstance(shape.tag, str): continue
    adj = [formula(g).replace(' v ', ' ') for g in (kid(shape, 'avLst') if kid(shape, 'avLst') is not None else [])]
    gds = [formula(g) for g in (kid(shape, 'gdLst') if kid(shape, 'gdLst') is not None else [])]
    r = kid(shape, 'rect')
    rect = ' '.join(r.get(k) for k in 'ltrb') if r is not None else ''
    paths = []
    for p in kid(shape, 'pathLst'):
        head = ','.join([p.get('w', ''), p.get('h', ''), '' if p.get('fill', 'norm') == 'norm' else p.get('fill'), '0' if p.get('stroke') in ('false', '0') else ''])
        steps = []
        for s in p:
            if tag(s) == 'arcTo': steps.append(f"A {s.get('wR')} {s.get('hR')} {s.get('stAng')} {s.get('swAng')}")
            else: steps.append(' '.join([STEPS[tag(s)], *(v for pt in s for v in (pt.get('x'), pt.get('y')))]))
        paths.append(head + ':' + ' '.join(steps))
    line = '|'.join([tag(shape), ';'.join(adj), ';'.join(gds), rect, ';'.join(paths)])
    assert "'" not in line and '\\' not in line and '`' not in line
    if not any(l.startswith(tag(shape) + '|') for l in lines): lines.append(line)
print("// Office's ready-made shapes, as the standard for its files defines them (ECMA-376). Made by scripts/shape-data.py from the")
print("// copy in Apache POI (Apache License 2.0); see there for how each line is written.")
print('export const SHAPES = `\n' + '\n'.join(lines) + '\n`')
