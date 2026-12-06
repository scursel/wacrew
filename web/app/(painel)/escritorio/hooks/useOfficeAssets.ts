'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { EscritorioTema } from '@/lib/escritorio-tema-cliente';
import { mergeOfficeSpriteCatalog } from '@/lib/escritorio-sprite-merge';
import { urlLayoutEscritorio } from '@/lib/escritorio-tema-cliente';
import type { OfficeState } from '../office/engine/officeState';
import { setFloorSprites } from '../office/floorTiles';
import type { LoadedAssetData } from '../office/layout/furnitureCatalog';
import { buildDynamicCatalog } from '../office/layout/furnitureCatalog';
import { migrateLayoutColors } from '../office/layout/layoutSerializer';
import { setCharacterTemplates } from '../office/sprites/spriteData';
import type { OfficeLayout } from '../office/types';
import { setWallSprites } from '../office/wallTiles';

interface PrebakedOfficeSpritesBundle {
  characters: Array<{ down: string[][][]; up: string[][][]; right: string[][][] }>;
  floors: string[][][];
  walls: string[][][];
  catalog: LoadedAssetData['catalog'];
  sprites: Record<string, string[][]>;
}

interface AutocenterSpritesAddon {
  catalog?: LoadedAssetData['catalog'];
  sprites?: Record<string, string[][]>;
}

let cachedBundle: PrebakedOfficeSpritesBundle | null = null;
let cachedAutocenterAddon: AutocenterSpritesAddon | null = null;
const cachedByTema: Partial<Record<EscritorioTema, OfficeLayout>> = {};

export function updateCachedLayout(tema: EscritorioTema, layout: OfficeLayout): void {
  cachedByTema[tema] = layout;
}

export interface UseOfficeAssetsReturn {
  layoutReady: boolean;
  loadingProgress: number;
  loadingStep: string;
  loadedAssets?: LoadedAssetData;
  reloadLayout: (customLayout?: OfficeLayout) => Promise<void>;
  /** Tema do layout que está no canvas (ignora resposta atrasada). */
  appliedTema: EscritorioTema;
}

function layoutModerno(raw: OfficeLayout | null | undefined): raw is OfficeLayout {
  return Boolean(
    raw && (raw.version ?? 1) >= 4 && Array.isArray(raw.tiles) && raw.cols >= 50,
  );
}

async function fetchAutocenterAddon(): Promise<AutocenterSpritesAddon | null> {
  try {
    const resp = await fetch('/assets/autocenter-sprites-addon.json', { cache: 'no-store' });
    if (!resp.ok) return null;
    return (await resp.json()) as AutocenterSpritesAddon;
  } catch {
    return null;
  }
}

function assetsParaTema(
  bundle: PrebakedOfficeSpritesBundle,
  tema: EscritorioTema,
): LoadedAssetData {
  const base: LoadedAssetData = { catalog: bundle.catalog, sprites: bundle.sprites };
  if (tema !== 'autocenter' || !cachedAutocenterAddon) return base;
  return mergeOfficeSpriteCatalog(base, cachedAutocenterAddon);
}

async function ensureCatalogForTema(
  bundle: PrebakedOfficeSpritesBundle,
  tema: EscritorioTema,
): Promise<LoadedAssetData> {
  if (tema === 'autocenter' && !cachedAutocenterAddon) {
    const addon = await fetchAutocenterAddon();
    if (addon) cachedAutocenterAddon = addon;
  }
  const assets = assetsParaTema(bundle, tema);
  buildDynamicCatalog(assets);
  return assets;
}

export function useOfficeAssets(
  getOfficeState: () => OfficeState,
  onLayoutLoaded: ((layout: OfficeLayout) => void) | undefined,
  getTema: () => EscritorioTema,
): UseOfficeAssetsReturn {
  const [layoutReady, setLayoutReady] = useState(false);
  const [appliedTema, setAppliedTema] = useState<EscritorioTema>('saas');
  const [loadingProgress, setLoadingProgress] = useState(cachedBundle ? 100 : 12);
  const [loadingStep, setLoadingStep] = useState(
    cachedBundle ? 'Abrindo portas do estúdio…' : 'Carregando sprites em pixel-art…',
  );
  const [loadedAssets, setLoadedAssets] = useState<LoadedAssetData | undefined>(
    cachedBundle ? assetsParaTema(cachedBundle, getTema()) : undefined,
  );
  const initializedRef = useRef(false);
  const genRef = useRef(0);

  const applyLayout = useCallback(
    (raw: OfficeLayout, tema: EscritorioTema) => {
      const migrated = migrateLayoutColors(raw);
      cachedByTema[tema] = migrated;
      getOfficeState().rebuildFromLayout(migrated);
      setAppliedTema(tema);
      onLayoutLoaded?.(migrated);
    },
    [getOfficeState, onLayoutLoaded],
  );

  const reloadLayout = useCallback(
    async (customLayout?: OfficeLayout) => {
      const tema = getTema();
      const gen = ++genRef.current;
      const ainda = () => gen === genRef.current && getTema() === tema;

      if (cachedBundle) {
        const assets = await ensureCatalogForTema(cachedBundle, tema);
        if (!ainda()) return;
        setLoadedAssets(assets);
      }

      if (customLayout) {
        if (!ainda()) return;
        applyLayout(customLayout, tema);
        return;
      }

      try {
        const resp = await fetch(urlLayoutEscritorio(tema), { cache: 'no-store' });
        if (!ainda()) return;
        if (resp.ok) {
          const data = (await resp.json()) as { layout?: OfficeLayout; tema?: string };
          const rawLayout = (data?.layout ?? data) as OfficeLayout;
          if (layoutModerno(rawLayout)) {
            if (!ainda()) return;
            applyLayout(rawLayout, tema);
            return;
          }
        }
      } catch {
        // fallback abaixo
      }

      if (!ainda()) return;
      try {
        const file =
          tema === 'autocenter' ? '/assets/autocenter-layout.json' : '/assets/default-layout.json';
        const resp = await fetch(file);
        if (!ainda()) return;
        if (resp.ok) {
          const rawLayout = (await resp.json()) as OfficeLayout;
          if (!ainda()) return;
          applyLayout(rawLayout, tema);
          return;
        }
      } catch {
        // planta embutida
      }

      if (!ainda()) return;
      const os = getOfficeState();
      os.rebuildFromLayout(os.getLayout());
      setAppliedTema(tema);
      onLayoutLoaded?.(os.getLayout());
    },
    [applyLayout, getOfficeState, getTema, onLayoutLoaded],
  );

  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    async function boot() {
      const tema = getTema();
      try {
        if (cachedBundle && cachedByTema[tema]) {
          setCharacterTemplates(cachedBundle.characters);
          setFloorSprites(cachedBundle.floors);
          setWallSprites(cachedBundle.walls);
          const mergedBoot = await ensureCatalogForTema(cachedBundle, tema);
          setLoadedAssets(mergedBoot);
          applyLayout(cachedByTema[tema], tema);
          setLoadingProgress(100);
          setLayoutReady(true);
          return;
        }

        setLoadingProgress(28);
        setLoadingStep('Baixando pacote de sprites e planta…');

        const [bundleRes, addonRes] = await Promise.all([
          cachedBundle ? Promise.resolve(null) : fetch('/assets/office-sprites-bundle.json'),
          tema === 'autocenter' && !cachedAutocenterAddon
            ? fetchAutocenterAddon()
            : Promise.resolve(null),
          reloadLayout(),
        ]);

        setLoadingProgress(72);
        setLoadingStep('Montando a planta e a iluminação…');

        if (addonRes) cachedAutocenterAddon = addonRes;

        let bundle = cachedBundle;
        if (!bundle && bundleRes && bundleRes.ok) {
          bundle = (await bundleRes.json()) as PrebakedOfficeSpritesBundle;
          cachedBundle = bundle;
        }

        if (bundle) {
          setCharacterTemplates(bundle.characters);
          if (bundle.floors?.length) setFloorSprites(bundle.floors);
          if (bundle.walls?.length) setWallSprites(bundle.walls);
          const merged = await ensureCatalogForTema(bundle, getTema());
          setLoadedAssets(merged);
          const os = getOfficeState();
          os.rebuildFromLayout(os.getLayout());
        }

        setLoadingProgress(100);
        setLoadingStep('Posicionando o salão…');

        await new Promise((r) => setTimeout(r, 180));
        setLayoutReady(true);
      } catch (err) {
        console.warn('[escritorio] Erro no boot de assets:', err);
        setLayoutReady(true);
      }
    }

    boot();
  }, [applyLayout, getOfficeState, getTema, reloadLayout]);

  return {
    layoutReady,
    loadingProgress,
    loadingStep,
    loadedAssets,
    reloadLayout,
    appliedTema,
  };
}
