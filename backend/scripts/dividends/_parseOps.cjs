const fs = require('fs');
const dir = process.argv[2];
const out = [];
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.html')).sort()) {
  const cat = f.replace(/-\d+\.html$/, '');
  const html = fs.readFileSync(dir + '/' + f, 'utf8');
  const table = (html.match(/<table class="views-table[\s\S]*?<\/table>/) || [])[0];
  if (!table) continue;
  for (const tr of table.split(/<tr class="/).slice(1)) {
    const cells = [...tr.matchAll(/<td class="views-field views-field-([^" ]+)[^>]*>([\s\S]*?)<\/td>/g)].map(m => {
      const iso = (m[2].match(/content="(\d{4}-\d{2}-\d{2})/) || [])[1];
      const link = (m[2].match(/href="([^"]+)"/) || [])[1];
      const text = m[2].replace(/<[^>]+>/g, ' ').replace(/&#039;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
      return { f: m[1], text, iso, link };
    });
    out.push({ cat, cells });
  }
}
for (const r of out) console.log(r.cat.slice(0, 5), '|', r.cells.filter(c => !/edit-node|body/.test(c.f)).map(c => c.iso || (c.link ? c.link.split('/').pop().slice(0, 60) : c.text)).join(' | '));
