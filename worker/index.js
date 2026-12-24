// acquiresouls.com: the static site (public/) plus the challenge server under /api.
// worker/server, worker/web and worker/data are copies made by hellco-godot/server/to_site.py: change them there.
import { handle, nightly } from './server/worker.js';

export default {
  fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return handle(req, env, url.origin + '/api');
    return env.ASSETS.fetch(req);
  },
  scheduled(event, env, ctx) { ctx.waitUntil(nightly(env)); },
};
