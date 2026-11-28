import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { mergeOfficeSpriteCatalog } from './escritorio-sprite-merge';

const webRoot = join(import.meta.dirname, '..');

describe('autocenter layout vs sprite merge', () => {
  it('todos os tipos AC_* e ASSET_* do layout existem após merge', async () => {
    const base = JSON.parse(
      await readFile(join(webRoot, 'public', 'assets', 'office-sprites-bundle.json'), 'utf8'),
    );
    const addon = JSON.parse(
      await readFile(join(webRoot, 'public', 'assets', 'autocenter-sprites-addon.json'), 'utf8'),
    );
    const layout = JSON.parse(
      await readFile(join(webRoot, 'public', 'assets', 'autocenter-layout.json'), 'utf8'),
    );

    const merged = mergeOfficeSpriteCatalog(
      { catalog: base.catalog, sprites: base.sprites },
      { catalog: addon.catalog, sprites: addon.sprites },
    );
    const ids = new Set(Object.keys(merged.sprites));

    const missing: string[] = [];
    for (const item of layout.furniture ?? []) {
      const t = item.type;
      if (!t || t === 'ANCHOR_VOID') continue;
      if (!ids.has(t)) missing.push(t);
    }
    expect(missing, missing.join(', ')).toEqual([]);
  });
});