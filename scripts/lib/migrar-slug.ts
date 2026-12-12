// Núcleo puro da migração de rename: valida os argumentos e reescreve o
// prefixo de mediaPath nas linhas jsonl que apontavam pro diretório do slug
// duplicado.
import { resolve, sep } from 'node:path';
import { slugify } from '../../src/storage/paths.js';

/** O que o script faz: funde, move e apaga. O ajuda sai antes de qualquer I/O. */
export const USAGE = [
  'uso: npm run migrar-slug -- [--dry-run] <slug-canonico> <slug-duplicado>',
  '',
  'Funde o diretório do slug duplicado no canônico, reescreve os mediaPath,',
  'aponta o groups.config.json pro slug estável e apaga o diretório duplicado.',
  '',
  '  --dry-run   lista o que seria fundido, movido e removido, sem mudar nada',
  '  -h, --help  mostra esta ajuda',
].join('\n');

/**
 * Um slug só pode ser o nome de uma pasta dentro do DATA_DIR: o mesmo texto que
 * `slugify` produz, então sem `/`, `\`, `..` nem hífen na ponta.
 * Devolve o motivo da recusa, ou null quando o slug serve.
 */
export function slugProblem(slug: string): string | null {
  const esperado = slugify(slug);
  if (slug === esperado) return null;
  return `slug inválido: ${JSON.stringify(slug)} (use ${JSON.stringify(esperado)})`;
}

/** Caminho do diretório do slug dentro do DATA_DIR, ou null se escapar dele. */
export function pathInside(dataDir: string, slug: string): string | null {
  const base = resolve(dataDir);
  const alvo = resolve(base, slug);
  if (alvo === base) return null;
  return alvo.startsWith(base + sep) ? alvo : null;
}

export type Args = { kind: 'help' } | { kind: 'error'; message: string } | { kind: 'run'; canon: string; dup: string; dryRun: boolean };

/** Lê a linha de comando: ajuda, erro com motivo, ou os dois slugs validados. */
export function parseArgs(argv: readonly string[]): Args {
  if (argv.includes('-h') || argv.includes('--help')) return { kind: 'help' };
  const dryRun = argv.includes('--dry-run');
  const posicionais = argv.filter((a) => !a.startsWith('-'));
  const desconhecida = argv.find((a) => a.startsWith('-') && a !== '--dry-run');
  if (desconhecida) return { kind: 'error', message: `opção desconhecida: ${desconhecida}` };
  if (posicionais.length !== 2) {
    return { kind: 'error', message: `esperava 2 slugs, recebi ${posicionais.length}` };
  }
  const [canon, dup] = posicionais as [string, string];
  if (canon === dup) return { kind: 'error', message: 'os dois slugs são iguais' };
  for (const slug of [canon, dup]) {
    const problema = slugProblem(slug);
    if (problema) return { kind: 'error', message: problema };
  }
  return { kind: 'run', canon, dup, dryRun };
}

export function rewriteMediaPrefix(jsonl: string, from: string, to: string): string {
  const prefix = `${from}/`;
  const out = jsonl
    .split('\n')
    .map((line) => {
      const l = line.trim();
      if (!l) return line;
      let obj: { mediaPath?: string | null };
      try {
        obj = JSON.parse(l);
      } catch {
        return line;
      }
      if (typeof obj.mediaPath === 'string' && obj.mediaPath.startsWith(prefix)) {
        obj.mediaPath = `${to}/${obj.mediaPath.slice(prefix.length)}`;
        return JSON.stringify(obj);
      }
      return line;
    })
    .filter(Boolean);
  return out.length ? out.join('\n') + '\n' : '';
}
