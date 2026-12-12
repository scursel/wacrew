import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { NextResponse } from 'next/server';
import { linhasAtivas } from '@/lib/linhas';
import { DATA_DIR, dirDaLinha, registroDeLinhas } from '@/lib/paths';

export const runtime = 'nodejs';

/** Lista os .jsonl de cada grupo pro sync do Mac puxar e mergear. Multi-linha: varre o dataDir de cada linha ativa (path relativo à raiz do painel: `linhas/<id>/<slug>/<arquivo>` fora da padrão). */
export async function GET() {
  const files: { path: string; size: number; mtime: number }[] = [];
  const registro = registroDeLinhas();
  for (const linha of linhasAtivas(registro)) {
    const base = dirDaLinha(linha.id, registro);
    const prefixo = linha.dataDir === '.' ? '' : `${linha.dataDir}/`;
    let groups: string[] = [];
    try {
      const entries = await readdir(base, { withFileTypes: true });
      groups = entries
        .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !(linha.padrao && e.name === 'linhas' && registro.linhas.some((l) => !l.padrao)))
        .map((e) => e.name);
    } catch {
      continue;
    }
    for (const g of groups) {
      let inner: string[] = [];
      try {
        inner = await readdir(join(base, g));
      } catch {
        continue;
      }
      for (const f of inner) {
        // .jsonl de verdade; ignora dotfiles e o lixo AppleDouble "._*.jsonl".
        if (!f.endsWith('.jsonl') || f.startsWith('.')) continue;
        const s = await stat(join(base, g, f));
        files.push({ path: `${prefixo}${g}/${f}`, size: s.size, mtime: s.mtimeMs });
      }
    }
  }
  return NextResponse.json({ files });
}
