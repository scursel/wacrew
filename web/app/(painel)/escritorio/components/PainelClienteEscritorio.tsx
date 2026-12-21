'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type {
  ClienteEscritorio,
  ContatoProjetoEscritorio,
  DmDisponivelEscritorio,
} from '@/lib/escritorio-estado';
import { instanteLongo } from '@/lib/formatar-data';
import type { PresenceView } from '@/lib/presence';
import { CharSprite } from './CharSprite';

interface MensagemResumo {
  id: string;
  timestamp: string;
  senderName: string;
  fromMe?: boolean;
  type: string;
  text: string;
  quotedText?: string | null;
}

interface PainelClienteEscritorioProps {
  cliente: ClienteEscritorio;
  palette: number;
  presenca?: PresenceView;
  autonomo?: boolean;
  notaInicial?: string;
  seatLabel?: string;
  canalSelecionado?: string | null;
  onSelectCanal?: (canalSlug: string | null) => void;
  dmsDisponiveis?: DmDisponivelEscritorio[];
  onClose: () => void;
  onWalkTo: () => void;
  onRefreshEstado: () => void;
  onToggleMesa?: (slug: string, acao: 'ocupar_mesa' | 'liberar_mesa') => Promise<void>;
}

/** Decisão de sincronização da nota: monta nova nota, base e se deve gravar estado. */
export function sincronizarNota(
  atual: string,
  baseAnterior: string,
  novaBase: string,
  trocouCliente: boolean,
): { nota: string } {
  if (trocouCliente) return { nota: novaBase };
  // Mesmo cliente: atualização do servidor só entra se o operador não estiver editando.
  return { nota: atual === baseAnterior ? novaBase : atual };
}

const BRL = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  maximumFractionDigits: 0,
});

export function PainelClienteEscritorio({
  cliente,
  palette,
  presenca,
  autonomo,
  notaInicial = '',
  seatLabel,
  canalSelecionado,
  onSelectCanal,
  dmsDisponiveis = [],
  onClose,
  onWalkTo,
  onRefreshEstado,
  onToggleMesa,
}: PainelClienteEscritorioProps) {
  const [mensagens, setMensagens] = useState<MensagemResumo[]>([]);
  const [carregandoMsgs, setCarregandoMsgs] = useState(true);
  const [nota, setNota] = useState(notaInicial);
  const [salvandoNota, setSalvandoNota] = useState(false);
  const [marcandoResolvido, setMarcandoResolvido] = useState(false);
  const [alterandoMesa, setAlterandoMesa] = useState(false);

  // Canal de conversa exibido no drawer: null = grupo/conversa principal do projeto; ou dmSlug de um contato vinculado
  const [canalInterno, setCanalInterno] = useState<string | null>(canalSelecionado ?? null);

  // Formulário para vincular novo contato / DM ao projeto
  const [mostrarFormContato, setMostrarFormContato] = useState(false);
  const [novoContatoNome, setNovoContatoNome] = useState('');
  const [novoContatoPapel, setNovoContatoPapel] = useState('Cliente');
  const [novoContatoDmSlug, setNovoContatoDmSlug] = useState('');
  const [salvandoContato, setSalvandoContato] = useState(false);
  const [confirmandoRemocao, setConfirmandoRemocao] = useState<string | null>(null);
  const [erroAcao, setErroAcao] = useState<string | null>(null);

  useEffect(() => {
    setCanalInterno(canalSelecionado ?? null);
  }, [canalSelecionado, cliente.slug]);

  function selecionarCanal(novo: string | null) {
    setCanalInterno(novo);
    onSelectCanal?.(novo);
  }

  // Encontra o contato vinculado correspondente ao canal ativo, se houver
  const contatoCanalAtivo: ContatoProjetoEscritorio | undefined = canalInterno
    ? cliente.contatosVinculados?.find(
        (ct) => ct.dmSlug === canalInterno || ct.dmSlugs.includes(canalInterno),
      )
    : undefined;

  const querySlugsAtivo = contatoCanalAtivo
    ? contatoCanalAtivo.dmSlugs.join(',')
    : (canalInterno ?? cliente.slug);

  const linkConversaAtiva = contatoCanalAtivo?.dmSlug ?? canalInterno ?? cliente.slug;

  const slugNotaRef = useRef(cliente.slug);
  const notaBaseRef = useRef(notaInicial);
  useEffect(() => {
    const trocouCliente = slugNotaRef.current !== cliente.slug;
    slugNotaRef.current = cliente.slug;
    setNota((atual) => sincronizarNota(atual, notaBaseRef.current, notaInicial, trocouCliente).nota);
    notaBaseRef.current = notaInicial;
  }, [notaInicial, cliente.slug]);

  useEffect(() => {
    let cancelado = false;
    setCarregandoMsgs(true);

    async function load() {
      try {
        const res = await fetch(
          `/api/escritorio/mensagens?slug=${encodeURIComponent(querySlugsAtivo)}&limit=20`,
          {
            cache: 'no-store',
          },
        );
        if (!res.ok) return;
        const data = (await res.json()) as MensagemResumo[] | { messages?: MensagemResumo[] };
        const lista = Array.isArray(data)
          ? data
          : Array.isArray(data?.messages)
            ? data.messages
            : [];
        if (!cancelado) {
          setMensagens(lista.slice(-20));
        }
      } catch {
        // ignore
      } finally {
        if (!cancelado) setCarregandoMsgs(false);
      }
    }

    load();
    const timer = setInterval(load, 6000);
    return () => {
      cancelado = true;
      clearInterval(timer);
    };
  }, [querySlugsAtivo]);

  async function handleVincularContato(e: React.FormEvent) {
    e.preventDefault();
    const nomeLimpo = novoContatoNome.trim();
    if (!nomeLimpo) return;
    setSalvandoContato(true);
    setErroAcao(null);
    try {
      const res = await fetch('/api/escritorio/estado', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: cliente.slug,
          acao: 'vincular_contato',
          contato: {
            nome: nomeLimpo,
            papel: novoContatoPapel.trim() || 'Contato',
            dmSlug: novoContatoDmSlug.trim() || null,
          },
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setNovoContatoNome('');
      setNovoContatoDmSlug('');
      setMostrarFormContato(false);
      onRefreshEstado();
    } catch {
      setErroAcao(`Não deu para vincular ${nomeLimpo}. Tente de novo.`);
    } finally {
      setSalvandoContato(false);
    }
  }

  async function handleRemoverContato(nomeContato: string) {
    setErroAcao(null);
    try {
      const res = await fetch('/api/escritorio/estado', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: cliente.slug,
          acao: 'remover_contato',
          contato: { nome: nomeContato },
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setConfirmandoRemocao(null);
      onRefreshEstado();
    } catch {
      setConfirmandoRemocao(null);
      setErroAcao(`Não deu para remover o vínculo de ${nomeContato}. Tente de novo.`);
    }
  }

  async function handleMarcarResolvido() {
    setMarcandoResolvido(true);
    try {
      await fetch('/api/triage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'resolved',
          slug: cliente.slug,
          value: new Date().toISOString(),
        }),
      });
      onRefreshEstado();
    } finally {
      setMarcandoResolvido(false);
    }
  }

  async function handleSalvarNota() {
    setSalvandoNota(true);
    try {
      await fetch('/api/triage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'note',
          slug: cliente.slug,
          value: nota,
        }),
      });
      onRefreshEstado();
    } finally {
      setSalvandoNota(false);
    }
  }

  const ehUrgente = cliente.band === 'hot' || cliente.band === 'warm';

  return (
    <>
      {/* No celular a gaveta vira folha de baixo: o fundo engole o toque (nada chega ao mapa) e fecha ao tocar fora. */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-black/45 md:hidden"
        style={{ zIndex: 54, touchAction: 'none' }}
      />
    <aside
      role="dialog"
      aria-modal="true"
      aria-label={`Painel de ${cliente.nome}`}
      className="flex shrink-0 flex-col border-line bg-surface text-fg shadow-2xl max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:top-14 max-md:w-full max-md:rounded-t-2xl max-md:border-t md:relative md:h-full md:w-[420px] md:border-l"
      style={{ zIndex: 55 }}
    >
      {/* Topo com Sprite + Nome + Status */}
      <div className="flex items-start gap-3 border-b border-line bg-surface-2 px-4 py-3.5">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-line bg-[#161822]">
          <CharSprite charIndex={palette} size={36} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h2 className="truncate text-[14.5px] font-bold leading-tight text-fg">
              {cliente.nome}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar painel lateral (Esc)"
              title="Fechar painel (Esc)"
              className="ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-dim transition-colors hover:bg-elevated hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              ✕
            </button>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-fg-dim">
              {cliente.tipo === 'dm' ? 'DM' : 'Grupo'}
            </span>
            {cliente.aguardando ? (
              <span
                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                  ehUrgente
                    ? 'border-danger/30 bg-danger-bg text-danger'
                    : 'border-warn-mark/40 bg-warn-bg text-warn'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    ehUrgente ? 'bg-red-500' : 'bg-amber-500'
                  }`}
                />
                Aguardando {cliente.waitingLabel ?? ''}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded border border-ok/30 bg-ok-bg px-1.5 py-0.5 text-[10px] font-bold text-ok">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Em dia
              </span>
            )}
            {autonomo && (
              <span className="rounded border border-accent-line bg-accent-soft px-1.5 py-0.5 text-[10px] font-bold text-info">
                Autônomo
              </span>
            )}
            {presenca?.status === 'typing' && (
              <span className="inline-flex items-center gap-1 rounded border border-accent-line bg-accent-soft px-1.5 py-0.5 text-[10px] font-bold text-info">
                Digitando…
              </span>
            )}
            {presenca?.status === 'recording' && (
              <span className="inline-flex items-center gap-1 rounded border border-accent-line bg-accent-soft px-1.5 py-0.5 text-[10px] font-bold text-info">
                Gravando áudio…
              </span>
            )}
          </div>

          {seatLabel && <p className="mt-0.5 text-[11px] font-medium text-fg-dim">🪑 {seatLabel}</p>}
        </div>
      </div>

      {/* Ações rápidas */}
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-2.5">
        <button
          type="button"
          onClick={onWalkTo}
          className="inline-flex items-center gap-1.5 rounded-md border border-line bg-elevated px-2.5 py-1.5 text-[12px] font-semibold text-fg transition-colors hover:border-line-2"
          title="Caminhar com seu personagem até este cliente"
        >
          <span>🚶</span>
          Ir até o cliente
        </button>

        <Link
          href={`/g/${encodeURIComponent(linkConversaAtiva)}`}
          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-[12px] font-semibold text-accent-ink transition-opacity hover:opacity-90"
        >
          {contatoCanalAtivo
            ? `Abrir DM: ${contatoCanalAtivo.nome.split(' ')[0]} →`
            : 'Abrir conversa →'}
        </Link>

        {cliente.aguardando && (
          <button
            type="button"
            disabled={marcandoResolvido}
            onClick={handleMarcarResolvido}
            className="inline-flex items-center gap-1 rounded-md border border-line bg-elevated px-2.5 py-1.5 text-[11px] font-semibold text-fg hover:border-line-2 disabled:opacity-50"
            title="Marcar conversa como resolvida até agora"
          >
            ✓ Resolvido
          </button>
        )}

      </div>

      {/* WhatsApp e ficha do cliente */}
      <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-3">
        {/* Contatos do Projeto & Conversas Fora do Grupo (DMs Monitoradas) */}
        <div className="rounded-lg border border-line bg-surface-2 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-fg-dim">
              👥 Contatos &amp; Chats ({cliente.contatosVinculados?.length ?? 0})
            </span>
            <button
              type="button"
              onClick={() => setMostrarFormContato((v) => !v)}
              className="rounded border border-line bg-surface px-2 py-0.5 text-[10px] font-semibold text-fg-dim hover:text-fg"
            >
              {mostrarFormContato ? 'Cancelar' : '+ Vincular'}
            </button>
          </div>

          {mostrarFormContato && (
            <form
              onSubmit={handleVincularContato}
              className="mt-2.5 space-y-2 rounded-md border border-line bg-surface p-2.5"
            >
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={novoContatoNome}
                  onChange={(e) => setNovoContatoNome(e.target.value)}
                  placeholder="Nome (ex: Ana, Bruno)"
                  required
                  className="rounded border border-line bg-elevated px-2 py-1 text-[11px] text-fg placeholder:text-fg-faint focus:outline-none"
                />
                <input
                  type="text"
                  value={novoContatoPapel}
                  onChange={(e) => setNovoContatoPapel(e.target.value)}
                  placeholder="Papel (ex: Cliente)"
                  className="rounded border border-line bg-elevated px-2 py-1 text-[11px] text-fg placeholder:text-fg-faint focus:outline-none"
                />
              </div>
              <select
                value={novoContatoDmSlug}
                onChange={(e) => {
                  const val = e.target.value;
                  setNovoContatoDmSlug(val);
                  if (val && !novoContatoNome.trim()) {
                    const found = dmsDisponiveis.find((d) => d.slug === val);
                    if (found) setNovoContatoNome(found.nome);
                  }
                }}
                className="w-full rounded border border-line bg-elevated px-2 py-1 text-[11px] text-fg focus:outline-none"
              >
                <option value="">Sem DM vinculada (apenas contato do grupo)</option>
                {dmsDisponiveis.map((dm) => (
                  <option key={dm.slug} value={dm.slug}>
                    💬 {dm.nome} ({dm.slug}) · {dm.mensagens}m
                    {dm.atividadeLabel ? ` · ${dm.atividadeLabel}` : ''}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={salvandoContato}
                className="w-full rounded bg-accent py-1 text-[11px] font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
              >
                {salvandoContato ? 'Vinculando…' : 'Salvar vínculo no projeto'}
              </button>
            </form>
          )}

          {/* Aba do Grupo Principal */}
          {erroAcao && (
            <p role="alert" className="mt-2.5 rounded-md border border-danger/30 bg-danger-bg px-2.5 py-1.5 text-[11px] font-medium text-danger">
              {erroAcao}
            </p>
          )}
          <div className="mt-2.5 space-y-1.5">
            {cliente.tipo === 'grupo' && (
              <div
                onClick={() => selecionarCanal(null)}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-[11px] transition-colors ${
                  canalInterno === null
                    ? 'border-accent bg-selected font-semibold text-fg'
                    : 'border-line bg-surface text-fg-dim hover:bg-elevated hover:text-fg'
                }`}
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span>👥</span>
                  <span className="truncate font-semibold">Grupo: {cliente.nome}</span>
                </div>
                <span className="shrink-0 font-mono text-[10px] font-medium text-fg-dim">
                  {cliente.atividadeLabel ?? `${cliente.mensagens}m`}
                </span>
              </div>
            )}

            {(cliente.contatosVinculados ?? []).map((ct) => {
              const temDm = Boolean(ct.dmSlug);
              const selecionado =
                temDm &&
                canalInterno !== null &&
                (ct.dmSlug === canalInterno || ct.dmSlugs.includes(canalInterno));
              const dmUrgente = ct.aguardando && (ct.band === 'hot' || ct.band === 'warm');

              return (
                <div
                  key={ct.id}
                  onClick={() => {
                    if (temDm && ct.dmSlug) {
                      selecionarCanal(selecionado ? null : ct.dmSlug);
                    }
                  }}
                  className={`rounded-md border px-2.5 py-1.5 text-[11px] transition-colors ${
                    temDm ? 'cursor-pointer' : ''
                  } ${
                    selecionado
                      ? 'border-accent bg-selected text-fg'
                      : ct.aguardando
                        ? 'border-warn-mark/40 bg-warn-bg text-fg'
                        : 'border-line bg-surface text-fg-dim hover:bg-elevated hover:text-fg'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span>{temDm ? '💬' : '👤'}</span>
                      <span className="truncate font-semibold text-fg">{ct.nome}</span>
                      {ct.papel && (
                        <span className="shrink-0 rounded border border-line bg-elevated px-1.5 py-0.2 text-[9.5px] font-medium text-fg-dim">
                          {ct.papel}
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {ct.aguardando ? (
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[9.5px] font-bold ${
                            dmUrgente
                              ? 'border-danger/30 bg-danger-bg text-danger'
                              : 'border-warn-mark/40 bg-warn-bg text-warn'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              dmUrgente ? 'bg-red-500' : 'bg-amber-500'
                            }`}
                          />
                          {ct.waitingLabel ?? 'Aguardando'}
                        </span>
                      ) : temDm ? (
                        <span className="font-mono text-[10px] font-medium text-fg-dim">
                          {ct.atividadeLabel ? `DM · ${ct.atividadeLabel}` : `DM · ${ct.mensagensDm}m`}
                        </span>
                      ) : (
                        <span className="text-[10px] font-medium text-fg-dim">No grupo</span>
                      )}

                      {temDm && ct.dmSlug && (
                        <Link
                          href={`/g/${encodeURIComponent(ct.dmSlug)}`}
                          onClick={(e) => e.stopPropagation()}
                          title={`Abrir chat individual de ${ct.nome}`}
                          className="rounded border border-line bg-elevated px-1.5 py-0.5 text-[10px] font-semibold text-fg-dim hover:border-accent hover:text-fg"
                        >
                          ↗
                        </Link>
                      )}

                      {ct.custom &&
                        (confirmandoRemocao === ct.nome ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleRemoverContato(ct.nome);
                            }}
                            title={`Confirmar a remoção do vínculo de ${ct.nome}`}
                            aria-label={`Confirmar a remoção do vínculo de ${ct.nome}`}
                            className="rounded border border-danger/40 bg-danger-bg px-1.5 py-0.5 text-[10px] font-semibold text-danger"
                          >
                            Remover?
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setErroAcao(null);
                              setConfirmandoRemocao(ct.nome);
                            }}
                            title={`Remover vínculo de ${ct.nome}`}
                            aria-label={`Remover vínculo de ${ct.nome}`}
                            className="rounded px-1 text-[10px] text-fg-dim hover:text-danger"
                          >
                            ✕
                          </button>
                        ))}
                    </div>
                  </div>

                  {temDm && ct.ultimaPreview && (
                    <p className="mt-1 truncate pl-5 text-[10.5px] text-fg-dim">
                      {ct.ultimaPreview}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Resumo de atividade */}
        <div className="rounded-lg border border-line bg-surface-2 p-3">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-fg-dim">
            <span>Atividade</span>
            <span className="font-mono text-[11px] text-fg">
              {cliente.mensagens} msgs
            </span>
          </div>

          {cliente.etiquetas.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1 border-t border-line pt-2">
              {cliente.etiquetas.map((et) => (
                <span
                  key={et}
                  className="rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-fg-dim"
                >
                  {et}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Notas rápidas do cliente */}
        <div className="rounded-lg border border-line bg-surface-2 p-3">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-fg-dim">
            <span>Nota interna (CRM)</span>
            {nota !== notaInicial && (
              <button
                type="button"
                disabled={salvandoNota}
                onClick={handleSalvarNota}
                className="rounded bg-accent px-2 py-0.5 text-[10px] font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50"
              >
                {salvandoNota ? 'Salvando…' : 'Salvar'}
              </button>
            )}
          </div>
          <textarea
            value={nota}
            onChange={(e) => setNota(e.target.value)}
            rows={2}
            placeholder="Anotações sobre atendimento, veículo ou pendência..."
            className="mt-1.5 w-full resize-none rounded border border-line bg-surface px-2 py-1.5 text-[12px] text-fg placeholder:text-fg-faint focus:border-accent focus:outline-none"
          />
        </div>

        {/* Últimas mensagens do WhatsApp */}
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-bold uppercase tracking-wider text-fg-dim">
              {contatoCanalAtivo
                ? `💬 Mensagens DM: ${contatoCanalAtivo.nome}`
                : '👥 Últimas mensagens no Grupo'}
            </span>
            {contatoCanalAtivo ? (
              <button
                type="button"
                onClick={() => selecionarCanal(null)}
                className="shrink-0 rounded border border-line bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold text-fg-dim hover:text-fg"
              >
                ← Voltar ao grupo
              </button>
            ) : (
              <span className="shrink-0 font-mono text-[10px] font-medium text-fg-dim">
                Somente leitura
              </span>
            )}
          </div>

          {carregandoMsgs ? (
            <div className="rounded-lg border border-line bg-surface-2 p-4 text-center text-[12px] font-medium text-fg-dim">
              Carregando histórico…
            </div>
          ) : mensagens.length === 0 ? (
            <div className="rounded-lg border border-line bg-surface-2 p-4 text-center text-[12px] font-medium text-fg-dim">
              Nenhuma mensagem recente.
            </div>
          ) : (
            <div className="space-y-2">
              {mensagens.map((m) => {
                const ehMinha = Boolean(m.fromMe);
                return (
                  <div
                    key={m.id}
                    className={`rounded-lg border px-3 py-2 text-[12px] ${
                      ehMinha
                        ? 'ml-4 border-accent-line bg-accent-soft text-fg'
                        : 'mr-4 border-line bg-surface-2 text-fg'
                    }`}
                  >
                    <div className="mb-0.5 flex items-center justify-between gap-2 text-[10.5px] text-fg-dim">
                      <span className="truncate font-bold text-fg">
                        {ehMinha ? 'Você' : m.senderName || 'Cliente'}
                      </span>
                      <span className="shrink-0 font-mono font-medium">{instanteLongo(m.timestamp)}</span>
                    </div>
                    {m.quotedText && (
                      <div className="mb-1 truncate border-l-2 border-line-2 pl-2 text-[11px] italic text-fg-dim">
                        {m.quotedText}
                      </div>
                    )}
                    <p className="whitespace-pre-wrap break-words leading-relaxed text-fg">
                      {m.type !== 'text' && !m.text
                        ? `[${m.type}]`
                        : m.type !== 'text'
                          ? `[${m.type}] ${m.text}`
                          : m.text}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </aside>
    </>
  );
}
