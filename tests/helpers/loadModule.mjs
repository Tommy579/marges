import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, '../..');

/** @type {Map<string, Promise<import('vite').ViteDevServer>>} */
const servers = new Map();

/**
 * Returns a cached Vite dev server in middlewareMode for fast TS/ESM SSR loading.
 * @param {string} base
 */
export async function getViteServer(base = '/marges/') {
  if (!servers.has(base)) {
    servers.set(
      base,
      createServer({
        root: PROJECT_ROOT,
        base,
        configFile: false,
        appType: 'custom',
        logLevel: 'silent',
        server: {
          middlewareMode: true,
          hmr: false,
          ws: false,
          watch: null,
        },
        optimizeDeps: {
          noDiscovery: true,
        },
      })
    );
  }
  return servers.get(base);
}

/**
 * Loads a project module (.ts/.js/.mjs) via Vite SSR.
 * Pass `fresh: true` to invalidate the module graph entry before loading.
 * @param {string} relPath - Path relative to project root, e.g. 'src/utils/url.ts'
 * @param {{ base?: string, fresh?: boolean }} [opts]
 */
export async function loadProjectModule(relPath, opts = {}) {
  const { base = '/marges/', fresh = false } = opts;
  const server = await getViteServer(base);
  const absPath = path.resolve(PROJECT_ROOT, relPath);
  if (fresh) {
    const mod = server.moduleGraph.getModuleById(absPath);
    if (mod) {
      server.moduleGraph.invalidateModule(mod);
    }
  }
  return server.ssrLoadModule(absPath);
}

export async function closeAllViteServers() {
  const closing = [];
  for (const srvPromise of servers.values()) {
    closing.push(srvPromise.then((s) => s.close()).catch(() => {}));
  }
  servers.clear();
  await Promise.all(closing);
}
