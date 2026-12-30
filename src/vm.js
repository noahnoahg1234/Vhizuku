import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Debian's own 32-bit installer kernel and starter system, used here as a small Linux with a shell.
const BASE = 'https://deb.debian.org/debian/dists/bookworm/main/installer-i386/current/images';
const FOLDER = 'netboot/debian-installer/i386';
const NAMES = ['linux', 'initrd.gz'];

/** Downloads the Linux used by the PC emulator, once, and checks it against Debian's published checksums. */
export class LinuxFiles {
  constructor(directory, fetch = globalThis.fetch) {
    Object.assign(this, { directory, fetch });
  }

  path(name) {
    return NAMES.includes(name) ? join(this.directory, name) : null;
  }

  async ready() {
    const found = await Promise.all(NAMES.map((n) => stat(this.path(n)).catch(() => null)));
    return found.every(Boolean);
  }

  /** Safe to call twice: a second call waits for the same download. */
  download() {
    this.running ??= this.run().finally(() => { this.running = null; });
    return this.running;
  }

  async run() {
    if (await this.ready()) return;
    const get = async (path) => {
      const res = await this.fetch(`${BASE}/${path}`, { signal: AbortSignal.timeout(10 * 60_000) });
      if (!res.ok) throw new Error(`Debian returned ${res.status} for ${path}`);
      return Buffer.from(await res.arrayBuffer());
    };
    const sums = (await get('SHA256SUMS')).toString();
    await mkdir(this.directory, { recursive: true });
    for (const name of NAMES) {
      const data = await get(`${FOLDER}/${name}`);
      const line = sums.split('\n').find((l) => l.endsWith(` ./${FOLDER}/${name}`));
      if (!line || line.split(' ')[0] !== createHash('sha256').update(data).digest('hex')) {
        throw new Error(`${name} did not match its checksum`);
      }
      await writeFile(`${this.path(name)}.part`, data);
      await rename(`${this.path(name)}.part`, this.path(name));
    }
  }

  read(name) {
    return readFile(this.path(name));
  }
}
