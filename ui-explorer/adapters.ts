/** Cuts what a preview must not reach: other pages, the clipboard, the microphone. */
export function isolateBrowserEffects() {
  window.open = () => null;
  navigator.sendBeacon = () => false;
  for (const key of ['clipboard', 'geolocation', 'serviceWorker']) {
    Object.defineProperty(navigator, key, { value: undefined, configurable: true });
  }
  if (navigator.mediaDevices) {
    navigator.mediaDevices.getUserMedia = async () => { throw new Error('Media capture is disabled in UI Explorer.'); };
  }
  document.addEventListener('submit', (event) => event.preventDefault());
  document.addEventListener('click', (event) => {
    const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
    if (anchor && (anchor.origin !== window.location.origin || anchor.target || anchor.hasAttribute('download'))) event.preventDefault();
  }, true);
  // In-app links are handled by the router, which already prevented the page change.
  document.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('a[href]')) event.preventDefault();
  });
}

/** Keeps "3 days left" and similar texts as they were on the day of the recording. */
export function holdClock(recordedAt: string) {
  const offset = new Date(recordedAt).getTime() - Date.now();
  const RealDate = Date;
  window.Date = new Proxy(RealDate, {
    construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [RealDate.now() + offset], newTarget),
    get: (target, key) => (key === 'now' ? () => RealDate.now() + offset : Reflect.get(target, key)),
  });
}
