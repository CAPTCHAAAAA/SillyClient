import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
let sourceArgument = null;
let outDirArgument = null;

for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--out-dir') {
    outDirArgument = args[i + 1] ?? null;
    i += 1;
  } else if (!sourceArgument) {
    sourceArgument = args[i];
  }
}

if (!sourceArgument || (args.includes('--out-dir') && !outDirArgument)) {
  console.error('Usage: node scripts/sync-pages-app.mjs <capacitor-ui/dist> [--out-dir <target-docs-dir>]');
  process.exit(1);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.resolve(sourceArgument);
const docsRoot = outDirArgument ? path.resolve(outDirArgument) : path.join(root, 'docs');
const destination = path.join(docsRoot, 'app');

if (!fs.existsSync(path.join(source, 'index.html'))) {
  console.error(`Frontend build not found at ${source}`);
  process.exit(1);
}

fs.mkdirSync(docsRoot, { recursive: true });
fs.rmSync(destination, { recursive: true, force: true });
fs.mkdirSync(destination, { recursive: true });
fs.cpSync(source, destination, { recursive: true });

const appIndex = fs.readFileSync(path.join(source, 'index.html'), 'utf8');
const pageIndex = appIndex
  .replaceAll('./assets/', './app/assets/')
  .replaceAll('./fonts/', './app/fonts/')
  .replaceAll('./reviewed-material-runtime.js', './app/reviewed-material-runtime.js')
  .replaceAll('./carousel-snap-lock.js', './app/carousel-snap-lock.js');

const showcaseBootstrap = `    <script>
      (() => {
        const params = new URLSearchParams(window.location.search);
        params.set('showcase', '1');
        if (!params.has('safeTop')) params.set('safeTop', '52');
        history.replaceState(null, '', \`${'${location.pathname}'}?\${params}\${location.hash}\`);
      })();
    </script>\n`;
const showcaseLayout = `    <style id="showcase-layout">
      html, body, #root {
        width: 100%;
        height: 100%;
        overflow: hidden;
        overscroll-behavior: none;
      }
    </style>\n`;
const phoneDemo = pageIndex
  .replace('<title>SillyClient 酒馆启动器</title>', '<title>SillyClient 展示界面</title>')
  .replace("var stored = localStorage.getItem('theme');", "var stored = 'dark';")
  .replace('  </head>', `${showcaseLayout}${showcaseBootstrap}  </head>`);
fs.writeFileSync(path.join(docsRoot, 'phone-demo.html'), phoneDemo);

console.log(`Synced ${source} -> ${destination} (phone-demo: ${path.join(docsRoot, 'phone-demo.html')})`);
if (!outDirArgument) {
  console.log('Next: regenerate screen textures and mobile product frames using docs/product-render/README.md');
}
