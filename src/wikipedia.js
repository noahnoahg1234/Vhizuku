const API = 'https://en.wikipedia.org/w/api.php';
const USER_AGENT = 'Hizuku (self-hosted chat app)';

// Wikipedia reports some failures inside a normal reply.
async function readPages(res) {
  const { query, error } = await res.json();
  if (error) throw new Error(`Wikipedia: ${error.info}`);
  return query?.pages ?? [];
}

/** The full text of the best matching article, or null. */
export async function readArticle(topic, { fetch = globalThis.fetch } = {}) {
  const url = `${API}?${new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2',
    generator: 'search', gsrsearch: topic.slice(0, 200), gsrlimit: '1',
    prop: 'extracts|info', inprop: 'url', explaintext: '1',
  })}`;
  const res = await fetch(url, { headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Wikipedia returned ${res.status}`);
  const [page] = await readPages(res);
  return page?.extract ? { title: page.title, url: page.fullurl, text: page.extract } : null;
}

/** Free lookup, no key needed. Only the search words are sent. */
export async function searchWikipedia(query, { signal, fetch = globalThis.fetch } = {}) {
  const url = `${API}?${new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2',
    generator: 'search', gsrsearch: query.slice(0, 200), gsrlimit: '3',
    prop: 'extracts|info', inprop: 'url', exintro: '1', explaintext: '1', exlimit: 'max',
  })}`;
  const timeout = AbortSignal.timeout(10_000);
  const res = await fetch(url, {
    headers: { 'user-agent': USER_AGENT },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!res.ok) throw new Error(`Wikipedia returned ${res.status}`);
  const pages = await readPages(res);
  return pages
    .sort((a, b) => a.index - b.index)
    .filter((p) => p.extract)
    .map((p) => ({ title: p.title, url: p.fullurl, text: p.extract.slice(0, 1500) }));
}
