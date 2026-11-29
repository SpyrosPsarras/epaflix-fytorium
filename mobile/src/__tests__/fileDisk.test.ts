// The real fileDisk against an in-memory stand-in for expo-file-system's File and Directory.
const mockStore = new Map<string, string>();
const mockFolders = new Set<string>();
const mockWrites: { path: string; done: () => void }[] = [];
const mockHold = { writes: false };

jest.mock('expo-file-system', () => {
  const join = (parent: { uri: string } | string, name: string) => `${typeof parent === 'string' ? parent : parent.uri}/${name}`;
  class File {
    uri: string;
    constructor(parent: { uri: string }, name: string) { this.uri = join(parent, name); }
    get name() { return this.uri.split('/').pop()!; }
    info() { return { exists: mockStore.has(this.uri) }; }
    create() { mockStore.set(this.uri, ''); }
    async write(body: string) {
      if (mockHold.writes) await new Promise<void>((resolve) => mockWrites.push({ path: this.uri, done: resolve }));
      // As the native write would, writing to a file that a wipe removed fails.
      if (!mockStore.has(this.uri)) throw new Error(`missing ${this.uri}`);
      mockStore.set(this.uri, body);
    }
    delete() { if (!mockStore.delete(this.uri)) throw new Error(`missing ${this.uri}`); }
    moveSync(target: File) {
      if (!mockStore.has(this.uri)) throw new Error(`missing ${this.uri}`);
      mockStore.set(target.uri, mockStore.get(this.uri)!);
      mockStore.delete(this.uri);
    }
  }
  class Directory {
    uri: string;
    constructor(parent: { uri: string } | string, name: string) { this.uri = join(parent, name); }
    get name() { return this.uri.split('/').pop()!; }
    info() { return { exists: mockFolders.has(this.uri) || [...mockStore.keys()].some((path) => path.startsWith(`${this.uri}/`)) }; }
    create() { mockFolders.add(this.uri); }
    delete() {
      for (const path of [...mockStore.keys()]) if (path.startsWith(`${this.uri}/`)) mockStore.delete(path);
      for (const folder of [...mockFolders]) if (folder === this.uri || folder.startsWith(`${this.uri}/`)) mockFolders.delete(folder);
    }
    list() {
      const children = new Set<string>();
      for (const path of [...mockStore.keys(), ...mockFolders]) {
        if (!path.startsWith(`${this.uri}/`)) continue;
        children.add(path.slice(this.uri.length + 1).split('/')[0]);
      }
      return [...children].map((child) => {
        const path = `${this.uri}/${child}`;
        return mockStore.has(path) ? new File({ uri: this.uri }, child) : new Directory({ uri: this.uri }, child);
      });
    }
  }
  return { File, Directory, Paths: { cache: { uri: 'file:///cache' } } };
});

import { fileDisk } from '../data/photos';

beforeEach(() => { mockStore.clear(); mockFolders.clear(); mockWrites.length = 0; mockHold.writes = false; });

test('a stale write removes only its own temp file and never touches the newer copy', async () => {
  const disk = fileDisk();
  mockHold.writes = true;
  let oldCounts = true;
  const old = disk.write('m1.owner', 'a.display.jpg', 'OLD', () => oldCounts);
  await new Promise((resolve) => setImmediate(resolve));
  // The wipe removes the photo folder, the old write's .part included, and the old load stops counting.
  disk.removeAll();
  oldCounts = false;
  const fresh = disk.write('m1.owner', 'a.display.jpg', 'NEW', () => true);
  await new Promise((resolve) => setImmediate(resolve));
  mockWrites[1].done();
  expect(await fresh).toBe(true);
  mockWrites[0].done();
  expect(await old).toBe(false);
  expect([...mockStore.entries()]).toEqual([['file:///cache/photos/m1.owner/a.display.jpg', 'NEW']]);
  expect(disk.files()).toEqual(['m1.owner/a.display.jpg']);
});

test('a write whose load no longer counts leaves no file at all', async () => {
  const disk = fileDisk();
  expect(await disk.write('m1.owner', 'a.thumb.jpg', 'BODY', () => false)).toBe(false);
  expect(mockStore.size).toBe(0);
});

test('a write that fails for a load that still counts is reported', async () => {
  const disk = fileDisk();
  mockHold.writes = true;
  const failing = disk.write('m1.owner', 'a.thumb.jpg', 'BODY', () => true);
  await new Promise((resolve) => setImmediate(resolve));
  disk.removeAll();
  mockWrites[0].done();
  await expect(failing).rejects.toThrow('missing');
});
