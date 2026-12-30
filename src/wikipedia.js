const API = 'https://en.wikipedia.org/w/api.php';

/** Free lookup, no key needed. Only the search words are sent. */
export async function searchWikipedia(query, { signal, fetch = globalThis.fetch } = {}) {
  const url = `${API}?${new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2',
    generator: 'search', gsrsearch: query.slice(0, 200), gsrlimit: '3',
    prop: 'extracts|info', inprop: 'url', exintro: '1', explaintext: '1', exlimit: 'max',
  })}`;
  const timeout = AbortSignal.timeout(10_000);
  const res = await fetch(url, {
    headers: { 'user-agent': 'Hizuku/0.2 (self-hosted chat app)' },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!res.ok) throw new Error(`Wikipedia returned ${res.status}`);
  const pages = (await res.json()).query?.pages ?? [];
  return pages
    .sort((a, b) => a.index - b.index)
    .filter((p) => p.extract)
    .map((p) => ({ title: p.title, url: p.fullurl, text: p.extract.slice(0, 1500) }));
}
