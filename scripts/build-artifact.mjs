// Builds the game as one self-contained page plus its data files, in the shape a hosted page needs:
// no <html>/<head>/<body> wrapper, styles and script inline, data fetched from ./data/*.json.
import { build } from 'vite';
import preact from '@preact/preset-vite';
import fs from 'node:fs'; import path from 'node:path';
const out = path.resolve('dist-page'); fs.rmSync(out, { recursive: true, force: true });
// hosted pages cannot hand the viewer a file, so the download control is left out of this build
const res = await build({ plugins: [preact()], logLevel: 'warn', define: { 'import.meta.env.VITE_HOSTED': JSON.stringify('1') }, build: { write: false, target: 'es2022', cssCodeSplit: false, rollupOptions: { output: { inlineDynamicImports: true } } } });
const chunks = (Array.isArray(res) ? res[0] : res).output;
const js = chunks.find(c => c.type === 'chunk' && c.isEntry).code;
const css = chunks.filter(c => c.type === 'asset' && c.fileName.endsWith('.css')).map(c => c.source).join('\n');
if (js.includes('</script>')) throw new Error('script contains a closing script tag');
const page = `<title>NFL GM</title>
<meta name="claude:viewport-fit-sides" content="cover">
<style>
${css}
</style>
<div id="app"></div>
<script type="module">
${js}
</script>
`;
fs.mkdirSync(path.join(out, 'data'), { recursive: true });
fs.writeFileSync(path.join(out, 'nfl-gm.html'), page);
for (const f of ['pack_core.json', 'coaches.json', 'prospects_raw.json']) fs.copyFileSync(path.join('public/data', f), path.join(out, 'data', f));
console.log('page', (page.length / 1e6).toFixed(2), 'MB; data', fs.readdirSync(path.join(out, 'data')).map(f => `${f} ${(fs.statSync(path.join(out, 'data', f)).size / 1e6).toFixed(2)}MB`).join(', '));
