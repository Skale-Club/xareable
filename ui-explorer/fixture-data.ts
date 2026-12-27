import { scenarios } from './catalog.mjs';

type Answer = { status?: number; range?: string; body: unknown };
export type Scene = { path: string; viewer: string; state: 'populated' | 'empty' | 'loading'; data?: string; steps?: string[] };
export type Recording = { recordedAt: string; viewers: Record<string, Record<string, Answer> & { storage?: Record<string, string> }> };

export function sceneFor(scenario: string | null): Scene {
  if (!scenario) return { path: '/ui-explorer/component', viewer: 'creator', state: 'populated' };
  const found = scenarios.find((item) => item.id === scenario);
  if (!found) throw new Error(`Unknown screen: ${scenario}`);
  return found.scene as Scene;
}

/** Same answer with no items: lists become empty, totals become zero and pictures are missing. */
function emptied(value: unknown): unknown {
  if (Array.isArray(value)) return [];
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) =>
    [key, /_url$/.test(key) ? null : typeof entry === 'number' && /total|count/i.test(key) ? 0 : Array.isArray(entry) ? [] : entry]));
}

/** Answers from the recording only. Changes and unknown requests are refused, and nothing leaves the page. */
export function previewFetch(recording: Recording, scene: Scene): typeof fetch {
  const answers = recording.viewers[scene.viewer] ?? {};
  const held = scene.data ? new RegExp(scene.data) : null;
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const refused = Response.json({ message: 'This action is disabled in UI Explorer.' }, { status: 403 });
    if (url.origin !== window.location.origin || !['GET', 'HEAD'].includes(method)) return refused;
    const key = Object.hasOwn(answers, url.pathname + url.search) ? url.pathname + url.search
      : Object.keys(answers).find((name) => name.split('?')[0] === url.pathname);
    if (!key) return refused;
    if (held?.test(url.pathname) && scene.state === 'loading') {
      return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true }));
    }
    const { status = 200, range, body } = answers[key];
    if (url.pathname === '/api/auth/session') return Response.json({ ...(body as object), expiresAt: Date.now() + 3_600_000 });
    const empty = held?.test(url.pathname) && scene.state === 'empty';
    const shown = empty ? emptied(body) : body;
    return new Response(method === 'HEAD' || body === null ? null : JSON.stringify(shown), {
      status, headers: { 'Content-Type': 'application/json', ...(range && { 'content-range': empty ? '*/0' : range }) },
    });
  };
}
