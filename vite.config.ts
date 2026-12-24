import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

// THIRD-PARTY-LICENSES.txt stays at the repo root (scripts/check-licenses.mjs reads it there)
// and ships with the site at ./THIRD-PARTY-LICENSES.txt.
const LICENCES = 'THIRD-PARTY-LICENSES.txt';
const licencesFile = new URL(`./${LICENCES}`, import.meta.url);

function shipLicences(): Plugin {
  return {
    name: 'ship-licences',
    configureServer(server) {
      server.middlewares.use(`/${LICENCES}`, (_req, res) => {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(readFileSync(licencesFile));
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: LICENCES, source: readFileSync(licencesFile) });
    },
  };
}

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

// Files the worker must not precache: itself, host config, the e2e-only harness, and the files
// only crawlers and link-preview bots fetch (the app never loads them, so offline use gains nothing).
const NOT_PRECACHED = (path: string) =>
  ['sw.js', '_headers', 'robots.txt', 'sitemap.xml', 'og-image.png'].includes(path) ||
  path.startsWith('e2e/') ||
  /harness/.test(path);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

// Fills the tokens in dist/sw.js with the cache version and the list of every built file, so
// offline works for the exact build that was deployed. The AAC and MP3 encoder chunks and the AC-3
// decoder chunk are included even though they load lazily: a browser that needs one must still be
// able to export offline.
function precacheList(): Plugin {
  let outDir = 'dist';
  return {
    name: 'precache-list',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    writeBundle(_options, bundle) {
      const files = walk(outDir)
        .map((full) => relative(outDir, full).split(sep).join('/'))
        .filter((path) => !NOT_PRECACHED(path))
        .sort();
      const urls = ['./', ...files.map((path) => `./${path}`)];
      const hashed = urls.filter(
        (url) =>
          Object.hasOwn(bundle, url.slice(2)) && /^\.\/assets\/[^/]+-[\w-]{8}\.\w+$/.test(url),
      );
      const hash = createHash('sha256');
      for (const path of files) hash.update(path).update(readFileSync(join(outDir, path)));
      const version = `${pkg.version}-${hash.digest('hex').slice(0, 10)}`;
      const swPath = join(outDir, 'sw.js');
      const sw = readFileSync(swPath, 'utf8')
        .replace('__VA_VERSION__', version)
        .replace('__VA_HASHED__', hashed.join('\\n'))
        .replace('__VA_PRECACHE__', urls.join('\\n'));
      writeFileSync(swPath, sw);
    },
  };
}

// Stamps the footer with package.json's version, the single version source.
function appVersion(): Plugin {
  return {
    name: 'app-version',
    transformIndexHtml: (html) => html.replaceAll('__VA_APP_VERSION__', pkg.version),
  };
}

export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: {
    assetsInlineLimit: 0,
    rolldownOptions: {
      // e2e-only second entry; absent from the deployed build.
      input:
        process.env.VA_E2E === '1'
          ? {
              main: fileURLToPath(new URL('./index.html', import.meta.url)),
              harness: fileURLToPath(new URL('./e2e/harness.html', import.meta.url)),
            }
          : undefined,
      output: {
        codeSplitting: {
          groups: [
            // Keep lazy codecs independent of app edits.
            { name: 'media', test: /[\\/]mediabunny[\\/]|vite\/preload-helper\.js$/ },
          ],
        },
      },
    },
  },
  plugins: [shipLicences(), precacheList(), appVersion()],
});
