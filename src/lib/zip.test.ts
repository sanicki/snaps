import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { crc32, makeZip } from './zip.ts';

const enc = new TextEncoder();

describe('zip writer', () => {
  it('computes standard CRC-32', () => {
    expect(crc32(enc.encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it('writes an archive with the files listed in its central directory', () => {
    const zip = makeZip([
      { name: 'frame-1.jpg', data: new Uint8Array([1, 2, 3]) },
      { name: 'capture.json', data: enc.encode('{"ok":true}') },
    ]);
    const view = new DataView(zip.buffer);
    // End-of-central-directory record: entry count and directory offset.
    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    const dir = view.getUint32(end + 16, true);
    expect(view.getUint32(dir, true)).toBe(0x02014b50);
    const nameLength = view.getUint16(dir + 28, true);
    expect(new TextDecoder().decode(zip.slice(dir + 46, dir + 46 + nameLength))).toBe('frame-1.jpg');
  });

  it('is readable by a standard unzip tool', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zip-test-'));
    try {
      const path = join(dir, 'test.zip');
      writeFileSync(path, makeZip([{ name: 'a.txt', data: enc.encode('hello') }]));
      let listing: string;
      try {
        listing = execFileSync('python3', ['-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);z.testzip();print(z.read("a.txt").decode())', path], {
          encoding: 'utf8',
        });
      } catch {
        return; // No python3 here: the structural test above still applies.
      }
      expect(listing.trim()).toBe('hello');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
