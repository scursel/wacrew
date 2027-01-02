import { readFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { writeJsonAtomic } from '@/lib/json-store';
import { safeDataPath } from '@/lib/paths';
import type { OfficeLayout } from '@/app/(painel)/escritorio/office/types';
import {
  fixtureLayoutFileName,
  isLayoutModerno,
  validarFixtureAutocenter,
  type EscritorioTema,
} from './escritorio-layout-tema-core';

export type { EscritorioTema } from './escritorio-layout-tema-core';
export {
  AUTOCENTER_OFICINA_RECT,
  AUTOCENTER_ZONA_BBOX,
  ancoraTile,
  fixtureLayoutFileName,
  isLayoutModerno,
  normalizarTemaEscritorio,
  tileNaOficina,
  tilesNaOficina,
  validarFixtureAutocenter,
} from './escritorio-layout-tema-core';

const LAYOUT_AUTOCENTER = () => safeDataPath('.escritorio-layout-autocenter.json');

export function layoutPersistidoPath(_tema: EscritorioTema = 'autocenter'): string {
  return LAYOUT_AUTOCENTER();
}

/** Caminho do JSON público; Next roda com cwd em `web/`. */
export function fixtureLayoutPath(tema: EscritorioTema = 'autocenter', cwd = process.cwd()): string {
  return resolve(cwd, 'public', 'assets', fixtureLayoutFileName(tema));
}

export async function lerLayoutSalvoOuFixture(
  tema: EscritorioTema = 'autocenter',
  cwd = process.cwd(),
): Promise<OfficeLayout> {
  const fallbackRaw = await readFile(fixtureLayoutPath(tema, cwd), 'utf8');
  const fallback = JSON.parse(fallbackRaw) as OfficeLayout;
  try {
    const raw = await readFile(layoutPersistidoPath(tema), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!isLayoutModerno(parsed)) return fallback;
    // Fixture mais novo (ex.: Autocenter V5) substitui layout persistido obsoleto
    const salvo = parsed;
    if ((fallback.version ?? 0) > (salvo.version ?? 0)) return fallback;
    // A v11 original descontava o fundo duas vezes. Corrija só conjuntos intactos, em memória.
    if (salvo.version === 11 && fallback.version === 11) {
      const itens = new Map(salvo.furniture.map((item) => [item.uid, item]));
      for (const { uid, type, col, row } of fallback.furniture) {
        if (type !== 'AC_LIFT_STATIC') continue;
        const id = uid.slice('ofc-lift-'.length);
        const base = itens.get(uid);
        const esq = itens.get(`ofc-lift-post-w-${id}`);
        const dir = itens.get(`ofc-lift-post-e-${id}`);
        const carro = itens.get(`ofc-car-${id}`);
        if (
          base?.type === type && base.col === col && base.row === row - 3 &&
          esq?.type === 'AC_LIFT_POST_L' && esq.col === col && esq.row === row - 1 &&
          dir?.type === 'AC_LIFT_POST_R' && dir.col === col + 4 && dir.row === row - 1 &&
          carro?.col === col + 1 && carro.row === row + 1
        ) {
          base.row = row;
          esq.row = row;
          dir.row = row;
        }
      }
    }
    return salvo;
  } catch {
    return fallback;
  }
}

export async function lerAssentosSalvos(_tema: EscritorioTema = 'autocenter'): Promise<Record<string, unknown>> {
  return {};
}

export type SalvarLayoutBody = {
  tema?: string;
  layout?: unknown;
};

export async function salvarLayoutEscritorio(
  tema: EscritorioTema,
  body: SalvarLayoutBody,
): Promise<{ ok: true }> {
  if (body.layout != null) {
    if (!isLayoutModerno(body.layout)) {
      throw new Error('layout deve ser moderno (50×36, version ≥ 4)');
    }
    validarFixtureAutocenter(body.layout);
    await writeJsonAtomic(layoutPersistidoPath(tema), body.layout);
  }
  return { ok: true };
}

export async function resetarLayoutEscritorio(
  tema: EscritorioTema = 'autocenter',
  cwd = process.cwd(),
): Promise<OfficeLayout> {
  try {
    await unlink(layoutPersistidoPath(tema));
  } catch {
    // já limpo
  }
  return lerLayoutSalvoOuFixture(tema, cwd);
}
