import fs from 'fs';
import { extractText, getDocumentProxy } from 'unpdf';
(async () => {
  for (const u of process.argv.slice(2)) {
    const f = 'exports/brvm-esv/ops/avis/' + u.split('/').pop();
    if (!fs.existsSync(f)) { const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0' } }); fs.writeFileSync(f, Buffer.from(await r.arrayBuffer())); await new Promise(r => setTimeout(r, 10000)); }
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(fs.readFileSync(f))), { mergePages: true });
    const t = String(text).replace(/\s+/g, ' ');
    console.log('=====', f.split('/').pop(), t.length < 80 ? '(SCANNÉ)' : '\n' + t.slice(0, 1400));
  }
})();
