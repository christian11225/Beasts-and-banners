import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { isMainModule } from '../../src/server/index.js';

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function fixture(): { directory: string; target: string; link: string; other: string } {
  const directory = mkdtempSync(path.join(tmpdir(), 'bb-entry-'));
  temporaryDirectories.push(directory);
  const target = path.join(directory, 'index.js');
  const link = path.join(directory, 'current.js');
  const other = path.join(directory, 'other.js');
  writeFileSync(target, 'export {};\n');
  writeFileSync(other, 'export {};\n');
  symlinkSync(target, link);
  return { directory, target, link, other };
}

describe('server entry-point detection', () => {
  it('recognizes the same file when the invoked path contains a symlink', () => {
    const { target, link } = fixture();
    expect(isMainModule(link, pathToFileURL(target).href)).toBe(true);
    expect(isMainModule(target, pathToFileURL(link).href)).toBe(true);
  });

  it('does not start when invoked for another module or a missing path', () => {
    const { directory, target, other } = fixture();
    expect(isMainModule(other, pathToFileURL(target).href)).toBe(false);
    expect(isMainModule(path.join(directory, 'missing.js'), pathToFileURL(target).href)).toBe(false);
    expect(isMainModule(undefined, pathToFileURL(target).href)).toBe(false);
  });
});
