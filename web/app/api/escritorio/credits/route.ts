import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { NextResponse } from 'next/server';

const CREDITS_PATH = resolve(process.cwd(), '..', 'LICENSE-CREDITS.md');

export async function GET() {
  try {
    const markdown = await readFile(CREDITS_PATH, 'utf8');
    return NextResponse.json({ markdown, source: 'LICENSE-CREDITS.md' });
  } catch {
    return NextResponse.json(
      { error: 'Arquivo LICENSE-CREDITS.md não encontrado na raiz do projeto.' },
      { status: 404 },
    );
  }
}