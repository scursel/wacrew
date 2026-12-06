import { readFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { writeJsonAtomic } from '@/lib/json-store';
import { safeDataPath } from '@/lib/paths';
import type { OfficeLayout } from '@/app/(painel)/escritorio/office/types';
import {
  fixtureLayoutFileName,
  isLayoutModerno,
  layoutTemAncorasAutocenter,
  normalizarTemaEscritorio,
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

const LAYOUT_SAAS = () => safeDataPath('.escritorio-layout.json');
const LAYOUT_AUTOCENTER = () => safeDataPath('.escritorio-layout-autocenter.json');
const SEATS_SAAS = () => safeDataPath('.escritorio-assentos.json');

export function layoutPersistidoPath(tema: EscritorioTema): string {
  return tema === 'autocenter' ? LAYOUT_AUTOCENTER() : LAYOUT_SAAS();
}

/** Caminho do JSON público; Next roda com cwd em `web/`. */
export function fixtureLayoutPath(tema: EscritorioTema, cwd = process.cwd()): string {
  return resolve(cwd, 'public', 'assets', fixtureLayoutFileName(tema));
}

export async function lerLayoutSalvoOuFixture(
  tema: EscritorioTema,
  cwd = process.cwd(),
): Promise<OfficeLayout> {
  const fallbackRaw = await readFile(fixtureLayoutPath(tema, cwd), 'utf8');
  const fallback = JSON.parse(fallbackRaw) as OfficeLayout;
  try {
    const raw = await readFile(layoutPersistidoPath(tema), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!isLayoutModerno(parsed)) return fallback;
    // Fixture mais novo (ex.: Autocenter V5) substitui layout persistido obsoleto
    const salvo = parsed as OfficeLayout;
    if ((fallback.version ?? 0) > (salvo.version ?? 0)) return fallback;
    return salvo;
  } catch {
    return fallback;
  }
}

export async function lerAssentosSalvos(tema: EscritorioTema): Promise<Record<string, unknown>> {
  if (tema !== 'saas') return {};
  try {
    const raw = await readFile(SEATS_SAAS(), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export type SalvarLayoutBody = {
  tema?: string;
  layout?: unknown;
  seats?: Record<string, unknown>;
};

export async function salvarLayoutEscritorio(
  tema: EscritorioTema,
  body: SalvarLayoutBody,
): Promise<{ ok: true }> {
  if (body.layout != null) {
    if (!isLayoutModerno(body.layout)) {
      throw new Error('layout deve ser moderno (50×36, version ≥ 4)');
    }
    if (tema === 'saas' && layoutTemAncorasAutocenter(body.layout)) {
      throw new Error('layout Autocenter não pode ser salvo no tema SaaS');
    }
    if (tema === 'autocenter') {
      validarFixtureAutocenter(body.layout);
    }
    await writeJsonAtomic(layoutPersistidoPath(tema), body.layout);
  }
  if (tema === 'saas' && body.seats && typeof body.seats === 'object') {
    await writeJsonAtomic(SEATS_SAAS(), body.seats);
  }
  return { ok: true };
}

export async function resetarLayoutEscritorio(
  tema: EscritorioTema,
  cwd = process.cwd(),
): Promise<OfficeLayout> {
  try {
    await unlink(layoutPersistidoPath(tema));
  } catch {
    // já limpo
  }
  return lerLayoutSalvoOuFixture(tema, cwd);
}