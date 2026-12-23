/**
 * Registers the service worker and reports, truthfully, whether the app and
 * puzzles are saved. A worker only activates after every file is cached.
 */
export async function watchOffline(el: HTMLElement, count: number): Promise<void> {
  const set = (state: string, text: string) => {
    el.dataset.state = state;
    el.textContent = text;
  };
  if (import.meta.env.MODE === 'preview-page') return set('', 'Preview, not saved offline');
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) {
    set('off', 'Offline play is not available here');
    return;
  }
  set('saving', 'Saving for offline play…');
  try {
    const reg = await navigator.serviceWorker.register('/sw.js');
    const worker = reg.installing;
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'redundant' && !reg.active) set('off', 'Not saved for offline. Reload to try again');
    });
    await navigator.serviceWorker.ready;
    if (!(await caches.match('/puzzles.txt', { ignoreSearch: true }))) throw new Error('puzzles not cached');
    set('ready', `Ready offline with ${count.toLocaleString()} puzzles`);
    void navigator.storage?.persist?.();
  } catch {
    set('off', 'Not saved for offline. Reload to try again');
  }
}
