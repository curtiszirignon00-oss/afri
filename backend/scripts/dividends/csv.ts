import fs from 'fs';

/** Lit un CSV « ; » avec guillemets (format des exports du chantier dividendes) */
export function readCsv(file: string): Record<string, string>[] {
  const [head, ...lines] = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').split('\n').filter(l => l.trim());
  const split = (l: string) => {
    const out: string[] = []; let cur = '', q = false;
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (q) { if (c === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true; else if (c === ';') { out.push(cur); cur = ''; } else cur += c;
    }
    out.push(cur.replace(/\r$/, ''));
    return out;
  };
  const cols = split(head);
  return lines.map(l => { const v = split(l); return Object.fromEntries(cols.map((c, i) => [c, v[i] ?? ''])); });
}
