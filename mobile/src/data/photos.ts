import type { Db } from './db';
import type { Api } from '../api/client';
import { SAFE_ID, memberKey, sameMember, type Member } from './cache';

export type Variant = 'thumb' | 'display';
// Files under one folder per member and role; the app uses expo-file-system, Jest a map.
export type Disk = {
  uri(folder: string, name: string): string | null;
  // Writes the file and puts it in place only if `keep()` still holds once the bytes are down; false otherwise.
  write(folder: string, name: string, base64: string, keep: () => boolean): Promise<boolean>;
  remove(folder: string, name: string): void;
  removeAll(): void;
  // Every file as "folder/name", for the start-up check against the index.
  files(): string[];
};

const CAP_BYTES = 50 * 1024 * 1024;
const ENTRY_BYTES = 1024 * 1024;
const decodedSize = (base64: string) => Math.floor((base64.length * 3) / 4) - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);

// N2: only thumb and display copies reach disk, 1 MiB each, 50 MiB in all, least recently used first out; originals never.
export class PhotoCache {
  private generation = 0;
  private clock: number;
  // One load per photo at a time, as Kotlin's put is synchronised: a second caller shares the first's answer,
  // so two writes never race for the same file.
  private readonly loading = new Map<string, Promise<string | null>>();

  constructor(
    private readonly db: Db,
    private readonly disk: Disk,
    private readonly api: Pick<Api, 'request'>,
    private readonly online: () => boolean,
    // Only the member the cache is bound to may read or write photos; a page left over from before a switch gets nothing.
    private readonly bound: () => Member | null,
    private readonly capBytes = CAP_BYTES,
    // A photo read's 426 holds the data side of the update stop, as a plant read's does.
    private readonly onUpdateRequired: () => void = () => undefined,
  ) {
    this.clock = db.get<{ last: number | null }>('SELECT MAX(used_at) AS last FROM photo_cache')?.last ?? 0;
    this.reconcile();
  }

  // A process ended between writing a file and indexing it leaves a file the cap does not count, and one ended
  // during a removal leaves a row without its file. At start both go, so the index is what is on disk.
  private reconcile() {
    const rows = this.db.all<{ key: string; file: string }>('SELECT key, file FROM photo_cache');
    const indexed = new Set(rows.map((row) => row.file));
    const onDisk = new Set(this.disk.files());
    for (const file of onDisk) {
      if (indexed.has(file)) continue;
      const [folder, name] = file.split('/');
      this.disk.remove(folder, name);
    }
    for (const row of rows) if (!onDisk.has(row.file)) this.db.run('DELETE FROM photo_cache WHERE key = ?', row.key);
    this.trim();
  }

  load(member: Member, photoId: string, variant: Variant = 'thumb'): Promise<string | null> {
    if (!SAFE_ID.test(photoId) || (variant !== 'thumb' && variant !== 'display')) return Promise.reject(new Error('Invalid photo'));
    const generation = this.generation;
    const pending = this.loading.get(this.sharedKey(member, photoId, variant));
    if (!pending) return this.share(member, photoId, variant);
    // Callers that joined a load which then failed (a timeout from before a reconnect) share one more load, and
    // only in the cache generation they joined in: a wipe meanwhile ends them with nothing.
    const current = (uri: string | null) => (this.generation === generation ? uri : null);
    const again = () => (this.generation === generation ? this.share(member, photoId, variant).then(current) : null);
    // The last check runs when the caller's own result settles; a wipe after that is past what code here can see.
    return pending.then((uri) => (uri && this.generation === generation ? uri : again()), again).then(current);
  }

  private sharedKey(member: Member, photoId: string, variant: Variant) {
    return `${this.generation}|${memberKey(member)}/${photoId}/${variant}`;
  }

  // The load in flight for this photo, or a new one; it never retries.
  private share(member: Member, photoId: string, variant: Variant): Promise<string | null> {
    const shared = this.sharedKey(member, photoId, variant);
    const pending = this.loading.get(shared);
    if (pending) return pending;
    const generation = this.generation;
    // A wipe after the file was placed but before its callers hear back removed that file: they get nothing.
    const started = this.loadOnce(member, photoId, variant)
      .finally(() => this.loading.delete(shared))
      .then((uri) => (this.generation === generation ? uri : null));
    this.loading.set(shared, started);
    return started;
  }

  private async loadOnce(member: Member, photoId: string, variant: Variant): Promise<string | null> {
    if (!sameMember(this.bound(), member)) return null;
    const folder = memberKey(member);
    const key = `${folder}/${photoId}/${variant}`;
    const name = `${photoId}.${variant}.jpg`;
    const cached = this.db.get<{ file: string }>('SELECT file FROM photo_cache WHERE key = ?', key);
    const uri = cached ? this.disk.uri(folder, name) : null;
    if (uri) {
      this.db.run('UPDATE photo_cache SET used_at = ? WHERE key = ?', ++this.clock, key);
      return uri;
    }
    if (!this.online()) return null;
    const epoch = this.generation;
    let body: string;
    try {
      const current = () => epoch === this.generation && sameMember(this.bound(), member);
      const response = await this.api.request(`/api/photos/${photoId}/${variant}`, { binary: true, current });
      if (response.status === 426 && current()) this.onUpdateRequired();
      if (response.status < 200 || response.status > 299) return null;
      body = response.body;
    } catch {
      return null;
    }
    const size = decodedSize(body);
    if (size > ENTRY_BYTES || size > this.capBytes || epoch !== this.generation) return null;
    // A wipe or a member change during the download belongs to an ended member: its file never takes the name.
    const current = () => epoch === this.generation && sameMember(this.bound(), member);
    if (!(await this.disk.write(folder, name, body, current))) return null;
    // A wipe can also land between the move and this line; then the row would name a file that is gone.
    if (!current()) return null;
    this.db.run('INSERT OR REPLACE INTO photo_cache (key, file, size, used_at) VALUES (?, ?, ?, ?)', key, `${folder}/${name}`, size, ++this.clock);
    this.trim();
    return this.disk.uri(folder, name);
  }

  totalBytes(): number {
    return this.db.get<{ total: number | null }>('SELECT SUM(size) AS total FROM photo_cache')?.total ?? 0;
  }

  private trim() {
    let total = this.totalBytes();
    for (const row of this.db.all<{ key: string; file: string; size: number }>('SELECT key, file, size FROM photo_cache ORDER BY used_at')) {
      if (total <= this.capBytes) break;
      const [folder, name] = row.file.split('/');
      this.disk.remove(folder, name);
      this.db.run('DELETE FROM photo_cache WHERE key = ?', row.key);
      total -= row.size;
    }
  }

  wipe() {
    this.generation += 1;
    this.disk.removeAll();
    this.db.run('DELETE FROM photo_cache');
  }
}

export function fileDisk(): Disk {
  const { Directory, File, Paths } = require('expo-file-system') as typeof import('expo-file-system');
  const root = new Directory(Paths.cache, 'photos');
  const folderOf = (folder: string) => new Directory(root, folder);
  return {
    uri(folder, name) {
      const file = new File(folderOf(folder), name);
      return file.info().exists ? file.uri : null;
    },
    // The bytes go to this write's own .part file, which takes the final name only once written and only if the
    // load still counts, as Kotlin writes a temp file and renames it. A process ended mid-write never leaves a
    // broken file under an indexed name (the start-up check removes the .part), and a stale write removes only
    // its own .part.
    async write(folder, name, base64, keep) {
      const directory = folderOf(folder);
      directory.create({ intermediates: true, idempotent: true });
      const part = new File(directory, `${name}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.part`);
      part.create({ overwrite: true });
      // A wipe meanwhile may already have removed the .part, or made the write fail: that load just ends. A write
      // that fails for a load that still counts is reported.
      const discard = () => { if (part.info().exists) part.delete(); return false; };
      try {
        await part.write(base64, { encoding: 'base64' });
      } catch (error) {
        if (!keep()) return discard();
        throw error;
      }
      if (!keep()) return discard();
      part.moveSync(new File(directory, name), { overwrite: true });
      return true;
    },
    remove(folder, name) {
      const file = new File(folderOf(folder), name);
      if (file.info().exists) file.delete();
    },
    removeAll() {
      if (root.info().exists) root.delete();
    },
    files() {
      if (!root.info().exists) return [];
      return root.list().flatMap((folder) => (folder instanceof Directory
        ? folder.list().filter((entry) => entry instanceof File).map((file) => `${folder.name}/${file.name}`)
        : []));
    },
  };
}
