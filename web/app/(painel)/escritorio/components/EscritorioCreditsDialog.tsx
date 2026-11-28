'use client';

import { useCallback, useEffect, useState } from 'react';

interface EscritorioCreditsDialogProps {
  open: boolean;
  onClose: () => void;
}

export function EscritorioCreditsDialog({ open, onClose }: EscritorioCreditsDialogProps) {
  const [markdown, setMarkdown] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      const res = await fetch('/api/escritorio/credits', { cache: 'no-store' });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setErro(body.error ?? 'Não foi possível carregar os créditos.');
        setMarkdown(null);
        return;
      }
      const data = (await res.json()) as { markdown?: string };
      setMarkdown(data.markdown ?? '');
    } catch {
      setErro('Falha ao buscar LICENSE-CREDITS.md.');
      setMarkdown(null);
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void carregar();
  }, [open, carregar]);

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
  <div
    className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-4"
    role="presentation"
    onMouseDown={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="escritorio-credits-title"
      className="flex max-h-[min(85vh,640px)] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-line bg-elevated shadow-lg"
    >
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 id="escritorio-credits-title" className="text-sm font-semibold text-fg">
          Créditos — tema Autocenter
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md px-2 py-1 text-xs text-fg-dim hover:bg-surface hover:text-fg"
          aria-label="Fechar créditos"
        >
          Esc
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {carregando && <p className="text-xs text-fg-dim">Carregando LICENSE-CREDITS.md…</p>}
        {erro && <p className="text-xs text-warn">{erro}</p>}
        {markdown && (
          <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-fg-dim">
            {markdown}
          </pre>
        )}
      </div>
      <div className="border-t border-line px-4 py-2 text-[10px] text-fg-dim">
        Fonte: <code className="text-fg">LICENSE-CREDITS.md</code> na raiz do repositório.
      </div>
    </div>
  </div>
  );
}