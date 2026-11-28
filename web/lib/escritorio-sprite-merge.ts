import type { LoadedAssetData } from '@/app/(painel)/escritorio/office/layout/furnitureCatalog';

/** Une catálogo/sprites do Autocenter ao bundle SaaS sem substituir IDs existentes. */
export function mergeOfficeSpriteCatalog(
  base: LoadedAssetData,
  addon: Partial<LoadedAssetData> | null | undefined,
): LoadedAssetData {
  if (!addon?.catalog?.length) {
    return { catalog: base.catalog, sprites: { ...base.sprites } };
  }
  const sprites = { ...base.sprites };
  const seen = new Set(base.catalog.map((c) => c.id));
  const catalog = [...base.catalog];
  for (const entry of addon.catalog) {
    if (!entry?.id || seen.has(entry.id)) continue;
    const sprite = addon.sprites?.[entry.id];
    if (!sprite) continue;
    seen.add(entry.id);
    catalog.push(entry);
    sprites[entry.id] = sprite;
  }
  return { catalog, sprites };
}