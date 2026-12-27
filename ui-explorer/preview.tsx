import { Component, useEffect, type ComponentType, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/toaster';
import { LanguageProvider } from '@/context/LanguageContext';
import { queryClient } from '@/lib/queryClient';
import { initializeSupabase } from '@/lib/supabase';
import { holdClock, isolateBrowserEffects } from './adapters';
import { previewFetch, sceneFor, type Recording, type Scene } from './fixture-data';
import answersUrl from './recorded/answers.json?url';
import '@/index.css';

declare global {
  interface Window {
    __UI_EXPLORER_READY__?: boolean;
    __UI_EXPLORER_ERROR__?: string;
    /** What this frame shows. The address becomes the one of the screen. */
    __UI_EXPLORER_PREVIEW__?: string;
  }
}

const address = window.location.href;
const pause = (time: number) => new Promise((resolve) => setTimeout(resolve, time));

function recordFailure(error: unknown) {
  window.__UI_EXPLORER_READY__ = false;
  window.__UI_EXPLORER_ERROR__ = error instanceof Error ? error.message : String(error);
}

function Failure({ error }: { error: Error }) {
  recordFailure(error);
  return (
    <section className="preview-error" role="alert">
      <h1>Preview failed</h1>
      <p>{error.message}</p>
    </section>
  );
}

class PreviewBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() { return this.state.error ? <Failure error={this.state.error} /> : this.props.children; }
}

function Ready({ scene }: { scene: Scene }) {
  useEffect(() => {
    let mounted = true;
    void settle(scene).then(() => {
      if (mounted && !window.__UI_EXPLORER_ERROR__) window.__UI_EXPLORER_READY__ = true;
    }, recordFailure);
    return () => { mounted = false; };
  }, [scene]);
  return null;
}

/** Waits until the page stops changing, pressing the buttons of the scene on the way. */
async function settle(scene: Scene) {
  await still();
  for (const step of scene.steps ?? []) {
    let button: HTMLElement | null = null;
    for (let tries = 0; !button && tries < 80; tries += 1) {
      button = document.querySelector<HTMLElement>(step);
      if (!button) await pause(100);
    }
    if (!button) throw new Error(`Could not find ${step}`);
    button.click();
    await still();
  }
  await document.fonts.ready;
}

async function still() {
  const deadline = performance.now() + 9000;
  let last = '';
  let same = 0;
  while (same < 4 && performance.now() < deadline) {
    await pause(150);
    const now = `${document.body.innerText.length}:${document.querySelectorAll('*').length}`;
    const waiting = document.querySelector('[data-testid="page-loader"], #app > .preview-load') !== null;
    same = now === last && !waiting ? same + 1 : 0;
    last = now;
  }
}

async function mount() {
  const root = createRoot(document.getElementById('app')!);
  window.__UI_EXPLORER_READY__ = false;
  window.addEventListener('error', (event) => recordFailure(event.error ?? event.message));
  const params = new URLSearchParams(window.location.search);
  const scenario = params.get('scenario');
  const name = params.get('name') ?? '';
  window.__UI_EXPLORER_PREVIEW__ = scenario ?? name;
  // Saved source reloads the frame, which must return to its own address.
  import.meta.hot?.on('vite:beforeFullReload', () => history.replaceState(null, '', address));

  try {
    const scene = sceneFor(scenario);
    const recording = (await (await fetch(answersUrl)).json()) as Recording;
    isolateBrowserEffects();
    holdClock(recording.recordedAt);
    localStorage.clear();
    localStorage.setItem('language', params.get('language') ?? 'en');
    for (const [key, value] of Object.entries(recording.viewers[scene.viewer]?.storage ?? {})) localStorage.setItem(key, value);
    window.fetch = previewFetch(recording, scene);
    await initializeSupabase();
    let content: ReactNode;
    if (scenario) {
      history.replaceState(null, '', scene.path);
      const { default: App } = await import('@/App');
      content = <App />;
    } else {
      const { fixtures } = await import('./fixtures');
      if (!Object.hasOwn(fixtures, name)) throw new Error(`Unknown component: ${name || '(missing name)'}`);
      const Fixture: ComponentType = fixtures[name];
      content = (
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>
            <LanguageProvider>
              <main className="mx-auto min-h-dvh max-w-3xl space-y-group p-6 sm:p-10"><Fixture /></main>
              <Toaster />
            </LanguageProvider>
          </TooltipProvider>
        </QueryClientProvider>
      );
    }
    root.render(<PreviewBoundary>{content}<Ready scene={scene} /></PreviewBoundary>);
  } catch (error) {
    root.render(<Failure error={error instanceof Error ? error : new Error(String(error))} />);
  }
}

void mount();
