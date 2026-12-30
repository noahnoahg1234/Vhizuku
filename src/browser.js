import { lookup as resolveName } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { readHtml } from './html.js';

const MAX_BYTES = 3 * 1024 * 1024;
const MAX_TEXT = 60_000;
const MAX_REDIRECTS = 5;
const KEEP = 5 * 60_000;

// Addresses that lead back into this computer or its home network. The browser must never reach them.
const PRIVATE = new BlockList();
for (const [address, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) PRIVATE.addSubnet(address, bits, 'ipv4');
for (const [address, bits] of [['::', 96], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) PRIVATE.addSubnet(address, bits, 'ipv6');

export function isPrivateAddress(address) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return PRIVATE.check(mapped, 'ipv4');
  if (/^::ffff:/i.test(address)) return true;
  return PRIVATE.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

const ROBOT_CHECK = /client challenge|just a moment|captcha|verify (that )?you are (a )?human|are you a robot|enable javascript and cookies|unusual traffic/i;

export class PageError extends Error {}

/** Checks the address a name leads to at the moment of connecting, so it cannot change after the check. */
function safeLookup(name, options, done) {
  resolveName(name, { ...options, all: true }, (error, found) => {
    if (error) return done(new PageError(`Could not find ${name}.`));
    if (!found.length || found.some((f) => isPrivateAddress(f.address))) return done(new PageError('That address is on a private network.'));
    if (options.all) done(null, found);
    else done(null, found[0].address, found[0].family);
  });
}

/** Finds web addresses in a message, with or without https in front. */
export function findAddresses(text) {
  const found = text.match(/\bhttps?:\/\/[^\s<>"')\]]+|(?<![@\w./-])(?:[a-z0-9-]+\.)+(?:com|org|net|io|dev|gov|edu|co|ai|app|gg|me|tv|info|uk|us|ca|de|fr)\b(?:\/[^\s<>"')\]]*)?/gi) ?? [];
  return [...new Set(found.map((a) => (/^http/i.test(a) ? a : `https://${a}`).replace(/[.,!?;:]+$/, '')))].slice(0, 3);
}

/** Hizuku's own browser: opens public pages as text, several at once. It runs no scripts and sends no cookies. */
export class Browser {
  constructor({ allowPrivate = false, timeout = 8000 } = {}) {
    Object.assign(this, { allowPrivate, timeout });
    this.cache = new Map();
  }

  async open(address, { signal } = {}) {
    const start = performance.now();
    let url;
    try {
      url = new URL(address);
    } catch {
      throw new PageError('That is not a web address.');
    }
    url.hash = '';
    const kept = this.cache.get(url.href);
    if (kept && Date.now() - kept.at < KEEP) return { ...kept.page, ms: performance.now() - start };

    const limit = AbortSignal.timeout(this.timeout);
    const { body, type, url: final } = await this.download(url, signal ? AbortSignal.any([signal, limit]) : limit);
    let page;
    if (/html|xml/.test(type)) {
      page = readHtml(body, final);
      page = { ...page, title: page.title.slice(0, 200), text: page.text.slice(0, MAX_TEXT) };
    } else if (/^text\/|json|javascript/.test(type)) page = { title: '', text: body.slice(0, MAX_TEXT), links: [] };
    else throw new PageError('That page is not text.');
    if (page.text.length < 1500 && ROBOT_CHECK.test(`${page.title}\n${page.text}`)) throw new PageError('The site only lets people in, not automated readers.');
    page = { url: final, ...page, title: page.title || final };
    this.cache.set(url.href, { at: Date.now(), page });
    if (this.cache.size > 60) this.cache.delete(this.cache.keys().next().value);
    return { ...page, ms: performance.now() - start };
  }

  async download(url, signal) {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      this.check(url);
      const res = await this.request(url, signal);
      if (res.next) {
        url = new URL(res.next, url);
        continue;
      }
      return { ...res, url: url.href };
    }
    throw new PageError('That page keeps sending the browser in circles.');
  }

  check(url) {
    if (!/^https?:$/.test(url.protocol)) throw new PageError('Only http and https pages can be opened.');
    if (url.username || url.password) throw new PageError('Addresses with a password in them are not opened.');
    if (this.allowPrivate) return;
    if (url.port && !['80', '443', '8080', '8443'].includes(url.port)) throw new PageError('That port is not used for web pages.');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && isPrivateAddress(host)) throw new PageError('That address is on a private network.');
  }

  request(url, signal) {
    return new Promise((resolve, reject) => {
      const fail = (error) => reject(error instanceof PageError ? error : new PageError(signal.aborted ? 'The page took too long.' : `The page did not load (${error.code ?? error.message}).`));
      const req = (url.protocol === 'https:' ? https : http).get(url, {
        signal,
        ...(this.allowPrivate ? {} : { lookup: safeLookup }),
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; Hizuku; self-hosted assistant)', accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.5', 'accept-encoding': 'gzip, br, deflate', 'accept-language': 'en' },
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          return resolve({ next: res.headers.location });
        }
        if (res.statusCode >= 400) {
          res.resume();
          return reject(new PageError(`The site answered with error ${res.statusCode}.`));
        }
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_BYTES) req.destroy(new PageError('That page is too big.'));
          else chunks.push(chunk);
        });
        res.on('error', fail);
        res.on('end', () => {
          try {
            const unpack = { gzip: gunzipSync, 'x-gzip': gunzipSync, br: brotliDecompressSync, deflate: inflateSync }[res.headers['content-encoding']];
            let data = Buffer.concat(chunks);
            // The size limit also covers what a small download unpacks to.
            if (unpack) data = unpack(data, { maxOutputLength: MAX_BYTES * 3 });
            resolve({ body: data.toString('utf8'), type: (res.headers['content-type'] ?? 'text/html').toLowerCase() });
          } catch {
            reject(new PageError('That page could not be unpacked.'));
          }
        });
      });
      req.on('error', fail);
    });
  }
}
