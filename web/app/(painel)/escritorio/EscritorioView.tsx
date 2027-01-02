'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClienteEscritorio, DmDisponivelEscritorio } from '@/lib/escritorio-estado';
import { computeContadoresEscritorio, chaveClienteNotificacao } from '@/lib/escritorio-contadores';
import { FreioPorChat, interpretarEventoMensagem } from '@/lib/escritorio-notificacao';
import {
  ATTENDANT_FINANCEIRO_ID,
  ATTENDANT_VENDAS_ID,
  criarMemoriaOcupacao,
  syncAutocenterOccupancy,
} from '@/lib/escritorio-occupancy-autocenter';
import type { PresenceView } from '@/lib/presence';
import type { EscritorioTema } from '@/lib/escritorio-tema-cliente';
import { AMBIENT_STATIONS, type AmbientStation, getAmbientMusic } from './ambientMusic';
import { AgentLabels, type AgentLabelMeta } from './components/AgentLabels';
import type { ZoneOccupancyBadge } from './components/AreaLabelsOverlay';
import { EscritorioCreditsDialog } from './components/EscritorioCreditsDialog';
import { CenaLoaderEscritorio } from './components/CenaLoaderEscritorio';
import { CharSprite } from './components/CharSprite';
import { PainelClienteEscritorio } from './components/PainelClienteEscritorio';
import { PlayerAvatarModal } from './components/PlayerAvatarModal';
import { QuickActionHud } from './components/QuickActionHud';
import { AUTOCENTER_ZONE_TARGETS, ZoneQuickNav, type ZoneCameraTarget } from './components/ZoneQuickNav';
import { ZoomControls } from './components/ZoomControls';
import { PALETTE_COUNT, ZOOM_MAX, ZOOM_MIN } from './constants';
import { useEditorActions } from './hooks/useEditorActions';
import { restaurarMapaPadrao } from './lib/editorSaveController';
import { useEditorKeyboard } from './hooks/useEditorKeyboard';
import { useLeaderKeyboard } from './hooks/useLeaderKeyboard';
import { useOfficeAssets } from './hooks/useOfficeAssets';
import {
  type CicloIluminacaoModo,
  type FaseIluminacao,
  getInfoFase,
  resolverFase,
} from './lib/timeCycle';
import {
  isSoundEnabled,
  playDoneSound,
  playIncomingMessageSound,
  playKeyClickSound,
  playUrgentAlertSound,
  setSoundEnabled,
  unlockAudio,
} from './notificationSound';
import { OfficeCanvas } from './office/components/OfficeCanvas';
import type { SubagentCharacter } from './office/components/ToolOverlay';
import { EditorState } from './office/editor/editorState';
import { EditorToolbar } from './office/editor/EditorToolbar';
import { OfficeState, LEADER_ID, PLAYER_ID } from './office/engine/officeState';
import { getCatalogEntry } from './office/layout/furnitureCatalog';
import { zoomParaPlanta } from './office/toolUtils';
import { EditTool, TILE_SIZE, type OfficeLayout } from './office/types';

interface EscritorioViewProps {
  clientesIniciais: ClienteEscritorio[];
  clientesAutocenterIniciais?: ClienteEscritorio[];
  presencasIniciais: Record<string, PresenceView>;
  autonomoInicial: Record<string, boolean>;
  notasIniciais: Record<string, string>;
}

type FiltroStatus = 'todos' | 'urgentes' | 'aguardando' | 'em_dia';

const ZONA_ROTULO: Record<string, string> = {
  recepcao: 'Recepção',
  vendas: 'Vendas',
  financeiro: 'Financeiro',
  outros: 'Outros',
  saindo: 'Saindo',
};

const ZONA_PARA_AREA_ID: Record<string, string> = {
  recepcao: 'ac-recepcao',
  vendas: 'ac-vendas',
  financeiro: 'ac-financeiro',
  outros: 'ac-outros',
};

/** Cliente com mensagem sem resposta, no grupo ou em DM vinculada */
function temAguardando(c: ClienteEscritorio): boolean {
  return c.aguardando || (c.dmsAguardando ?? 0) > 0;
}

function hashSlug(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function paletteForSlug(slug: string): number {
  return hashSlug(slug) % PALETTE_COUNT;
}

const emptySubagents: SubagentCharacter[] = [];

export function EscritorioView({
  clientesIniciais,
  clientesAutocenterIniciais = [],
  presencasIniciais,
  autonomoInicial,
  notasIniciais,
}: EscritorioViewProps) {
  const [clientesAutocenter, setClientesAutocenter] =
    useState<ClienteEscritorio[]>(clientesAutocenterIniciais);
  const tema: EscritorioTema = 'autocenter';
  const [saindoCanonico, setSaindoCanonico] = useState<string[]>([]);
  const temaRef = useRef<EscritorioTema>('autocenter');
  const memoriaOcupacaoRef = useRef(criarMemoriaOcupacao());
  const saindoKeyRef = useRef('');
  const getTema = useCallback(() => temaRef.current, []);
  const [presencas, setPresencas] = useState<Record<string, PresenceView>>(presencasIniciais);
  const [autonomo, setAutonomo] = useState<Record<string, boolean>>(autonomoInicial);
  const [notas, setNotas] = useState<Record<string, string>>(notasIniciais);
  const [dmsDisponiveis, setDmsDisponiveis] = useState<DmDisponivelEscritorio[]>([]);

  const [statusFiltro, setStatusFiltro] = useState<FiltroStatus>('todos');
  const [busca, setBusca] = useState('');
  const [mostrarAreas, setMostrarAreas] = useState(true);
  const [mostrarCreditos, setMostrarCreditos] = useState(false);
  const [mapaAberto, setMapaAberto] = useState(false);
  const [mostrarRoster, setMostrarRoster] = useState(true);
  const [somAtivo, setSomAtivo] = useState(false);
  const [selectedAgentId, setSelectedAgentId] = useState<number | null>(null);
  const [canalDrawerSelecionado, setCanalDrawerSelecionado] = useState<string | null>(null);
  const [expandedProjetos, setExpandedProjetos] = useState<Record<string, boolean>>({});
  const [expandirTodosContatos, setExpandirTodosContatos] = useState(false);

  // Ciclo Dinâmico de Iluminação (Dia / Tarde / Noite)
  const [cicloModo, setCicloModo] = useState<CicloIluminacaoModo>('auto');
  const [faseIluminacao, setFaseIluminacao] = useState<FaseIluminacao>('dia');

  const freioSomRef = useRef(new FreioPorChat());
  // Último handler de mensagem nova, pra assinatura SSE não precisar reassinar a cada render
  const aoReceberMensagemRef = useRef<(payload: unknown) => void>(() => {});
  const clientesRef = useRef<ClienteEscritorio[]>(clientesAutocenterIniciais);
  useEffect(() => {
    clientesRef.current = clientesAutocenter;
  }, [clientesAutocenter]);

  // Som só sai depois de um gesto do usuário (política dos navegadores): destrava uma vez
  useEffect(() => {
    const destravar = () => unlockAudio();
    window.addEventListener('pointerdown', destravar, { once: true });
    window.addEventListener('keydown', destravar, { once: true });
    return () => {
      window.removeEventListener('pointerdown', destravar);
      window.removeEventListener('keydown', destravar);
    };
  }, []);

  // Decoração de Natal & Luzes Aconchegantes + Rádio Ambiente Lo-Fi / Campo / Natal
  const [natalAtivo, setNatalAtivo] = useState(true);
  const [musicaAtiva, setMusicaAtiva] = useState(false);
  const [estacaoMusica, setEstacaoMusica] = useState<AmbientStation>('lofi');

  // Customizador do Avatar do Jogador ("Você")
  const [playerPalette, setPlayerPalette] = useState<number>(5);
  const [mostrarAvatarModal, setMostrarAvatarModal] = useState(false);
  const [mostrarDicasTeclado, setMostrarDicasTeclado] = useState(true);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Reserve os 800 px da planta antes de abrir a lista junto dela.
  useEffect(() => {
    if (window.innerWidth < 1200) {
      setMostrarRoster(false);
    }
    if (window.innerWidth < 640) setMostrarDicasTeclado(false);
  }, []);

  const officeStateRef = useRef<OfficeState | null>(null);
  const editorStateRef = useRef<EditorState | null>(null);
  const getOfficeState = useCallback(() => {
    if (!officeStateRef.current) {
      officeStateRef.current = new OfficeState();
    }
    return officeStateRef.current;
  }, []);
  const getEditorState = useCallback(() => {
    if (!editorStateRef.current) {
      editorStateRef.current = new EditorState();
    }
    return editorStateRef.current;
  }, []);

  const containerRef = useRef<HTMLDivElement>(null);

  const editor = useEditorActions(getOfficeState, getEditorState(), getTema);

  const { layoutReady, loadingProgress, loadingStep, loadedAssets, reloadLayout, appliedTema } =
    useOfficeAssets(getOfficeState, editor.setLastSavedLayout, getTema);

  useEditorKeyboard(
    editor.isEditMode,
    getEditorState(),
    editor.handleDeleteSelected,
    editor.handleRotateSelected,
    editor.handleToggleState,
    editor.handleUndo,
    editor.handleRedo,
    editor.handleEditorSelectionChange,
    editor.handleToggleEditMode,
  );

  useLeaderKeyboard(getOfficeState, editor.isEditMode);

  // Atualização periódica e via tempo real (SSE) do estado dos clientes
  const refreshEstado = useCallback(async (forceFresh = false) => {
    try {
      const params = new URLSearchParams();
      if (forceFresh) params.set('fresh', '1');
      params.set('tema', 'autocenter');
      const url = `/api/escritorio/estado?${params.toString()}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        clientesAutocenter?: ClienteEscritorio[];
        presencas?: Record<string, PresenceView>;
        autonomo?: Record<string, boolean>;
        notas?: Record<string, string>;
        dmsDisponiveis?: DmDisponivelEscritorio[];
      };
      if (Array.isArray(data.clientesAutocenter)) setClientesAutocenter(data.clientesAutocenter);
      if (data.presencas && Object.keys(data.presencas).length > 0) {
        setPresencas((prev) => ({ ...prev, ...data.presencas }));
      }
      if (data.autonomo) setAutonomo(data.autonomo);
      if (data.notas) setNotas(data.notas);
      if (Array.isArray(data.dmsDisponiveis)) setDmsDisponiveis(data.dmsDisponiveis);
    } catch {
      // mantém último estado
    }
  }, []);

  const [erroMesa, setErroMesa] = useState<string | null>(null);

  const handleToggleMesa = useCallback(
    async (slug: string, acao: 'ocupar_mesa' | 'liberar_mesa') => {
      setErroMesa(null);
      try {
        const res = await fetch('/api/escritorio/estado', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ slug, acao }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        // O POST persiste o config; o estado montado vem do refresh forçado.
        await refreshEstado(true);
      } catch {
        setErroMesa(
          acao === 'ocupar_mesa'
            ? 'Não deu para ocupar a mesa deste cliente. Tente de novo.'
            : 'Não deu para liberar a mesa deste cliente. Tente de novo.',
        );
      }
    },
    [refreshEstado],
  );

  useEffect(() => {
    // Se a página abriu com cache frio (0 clientes iniciais) ou sem lista de DMs, busca imediatamente
    if ((clientesAutocenterIniciais.length === 0 && clientesIniciais.length === 0) || dmsDisponiveis.length === 0) {
      void refreshEstado(true);
    }
    const timer = setInterval(() => void refreshEstado(false), 6000);
    return () => {
      clearInterval(timer);
    };
  }, [clientesAutocenterIniciais.length, clientesIniciais.length, dmsDisponiveis.length, refreshEstado]);

  // Assinatura SSE em tempo real (/api/events) para atualizar instantaneamente quando chegar mensagem ou presença no WhatsApp
  useEffect(() => {
    let es: EventSource | null = null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const triggerInstantRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void refreshEstado(true);
      }, 150);
    };

    try {
      es = new EventSource('/api/events?todos=1&ocultar=coletor');
      es.addEventListener('message', (ev) => {
        try {
          aoReceberMensagemRef.current(JSON.parse((ev as MessageEvent).data));
        } catch {
          // payload fora do padrão: o refresh abaixo ainda atualiza o estado
        }
        triggerInstantRefresh();
      });
      es.addEventListener('presence', (ev) => {
        try {
          const payload = JSON.parse((ev as MessageEvent).data) as {
            groupSlug?: string;
            slug?: string;
            status?: 'typing' | 'recording' | 'online' | 'offline';
            state?: string;
            participantName?: string;
            participante?: string | null;
            lastSeen?: number | null;
          };
          const slug = payload?.groupSlug ?? payload?.slug;
          const rawStatus =
            payload?.status ??
            (payload?.state === 'composing'
              ? 'typing'
              : payload?.state === 'recording'
                ? 'recording'
                : payload?.state === 'available'
                  ? 'online'
                  : 'offline');
          if (slug && rawStatus) {
            setPresencas((prev) => ({
              ...prev,
              [slug]: {
                status: rawStatus,
                lastSeen: payload.lastSeen ?? Date.now(),
                participante: payload.participante ?? payload.participantName ?? null,
              },
            }));
          }
        } catch {
          // ignore
        }
      });
      es.addEventListener('presence-snapshot', (ev) => {
        try {
          const snapshot = JSON.parse((ev as MessageEvent).data) as Record<string, PresenceView>;
          if (snapshot && typeof snapshot === 'object') {
            setPresencas(snapshot);
          }
        } catch {
          // ignore
        }
      });
    } catch {
      // fallback para polling
    }

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      es?.close();
    };
  }, [refreshEstado]);

  // Mapeia cada slug para um ID numérico estável na sessão
  const slugToIdRef = useRef<Map<string, number>>(new Map());
  const nextIdRef = useRef<number>(1);

  const getIdForSlug = useCallback((slug: string): number => {
    const existing = slugToIdRef.current.get(slug);
    if (existing !== undefined) return existing;
    const id = nextIdRef.current++;
    slugToIdRef.current.set(slug, id);
    return id;
  }, []);

  // Mensagem nova de cliente (grupo ou DM vinculada): NPC dá reação discreta no piso e som toca.
  const aoReceberMensagem = useCallback(
    (payload: unknown) => {
      const msg = interpretarEventoMensagem(payload, clientesRef.current);
      if (!msg) return;
      const { slugProjeto } = msg;

      const cli = clientesRef.current.find(
        (c) => c.slug === slugProjeto || (c.canonico ?? '') === slugProjeto,
      );
      const idChave = cli?.canonico || slugProjeto;
      getOfficeState().reagirMensagem(getIdForSlug(idChave));

      if (isSoundEnabled() && freioSomRef.current.permitir(slugProjeto)) {
        if (cli && (cli.band === 'hot' || cli.band === 'warm')) {
          void playUrgentAlertSound();
        } else {
          void playIncomingMessageSound();
        }
      }
    },
    [getIdForSlug, getOfficeState],
  );
  useEffect(() => {
    aoReceberMensagemRef.current = aoReceberMensagem;
  }, [aoReceberMensagem]);

  const passaFiltroBuscaEStatus = useCallback(
    (c: ClienteEscritorio) => {
      if (
        statusFiltro === 'urgentes' &&
        !(c.aguardando && (c.band === 'hot' || c.band === 'warm'))
      ) {
        return false;
      }
      if (statusFiltro === 'aguardando' && !c.aguardando && !(c.dmsAguardando > 0)) return false;
      if (statusFiltro === 'em_dia' && (c.aguardando || (c.dmsAguardando ?? 0) > 0)) return false;
      const q = busca.trim().toLowerCase();
      if (q) {
        const matchNome =
          c.nome.toLowerCase().includes(q) ||
          c.slug.toLowerCase().includes(q) ||
          (c.responsavelNome ?? '').toLowerCase().includes(q);
        const matchTag = c.etiquetas.some((e) => e.toLowerCase().includes(q));
        const matchContato = (c.contatosVinculados ?? []).some(
          (ct) =>
            ct.nome.toLowerCase().includes(q) ||
            (ct.papel ?? '').toLowerCase().includes(q) ||
            (ct.dmSlug ?? '').toLowerCase().includes(q),
        );
        if (!matchNome && !matchTag && !matchContato) return false;
      }
      return true;
    },
    [statusFiltro, busca],
  );

  // Filtra e ordena clientes visíveis no piso do Autocenter
  const clientesVisiveis = useMemo(() => {
    const saindo = new Set(saindoCanonico);
    return clientesAutocenter
      .filter((c) => {
        const chave = c.canonico || c.slug;
        if (c.statusConversa === 'resolvida' && !saindo.has(chave)) return false;
        if (c.visivelAutocenter === false && !saindo.has(chave)) return false;
        return passaFiltroBuscaEStatus(c);
      })
      .sort((a, b) => {
        if (a.aguardando !== b.aguardando) return a.aguardando ? -1 : 1;
        if (a.aguardando && b.aguardando) {
          return b.waitingMs - a.waitingMs;
        }
        if ((a.dmsAguardando ?? 0) !== (b.dmsAguardando ?? 0)) {
          return (b.dmsAguardando ?? 0) - (a.dmsAguardando ?? 0);
        }
        return b.msgsCliente30d - a.msgsCliente30d || a.nome.localeCompare(b.nome);
      });
  }, [clientesAutocenter, saindoCanonico, passaFiltroBuscaEStatus]);

  // Fonte passada ao planejador de ocupação: respeita filtro/busca nos ativos e mantém resolvidas para saída animada
  const clientesOcupacaoFiltrados = useMemo(() => {
    return clientesAutocenter.filter((c) => {
      if (c.statusConversa === 'resolvida') return true;
      if (c.visivelAutocenter === false) return false;
      return passaFiltroBuscaEStatus(c);
    });
  }, [clientesAutocenter, passaFiltroBuscaEStatus]);

  // Carrega e sincroniza ciclo de iluminação dinâmico + decoração de natal + estação musical
  useEffect(() => {
    const salvo = localStorage.getItem('escritorio_ciclo') as CicloIluminacaoModo | null;
    if (salvo && ['auto', 'dia', 'tarde', 'noite'].includes(salvo)) {
      setCicloModo(salvo);
    }
    const natalSalvo = localStorage.getItem('escritorio_natal');
    if (natalSalvo !== null) {
      setNatalAtivo(natalSalvo === 'true');
    }
    const estacaoSalva = localStorage.getItem('escritorio_estacao_musica') as AmbientStation | null;
    if (estacaoSalva && ['lofi', 'campo', 'natal'].includes(estacaoSalva)) {
      setEstacaoMusica(estacaoSalva);
    }
    return () => {
      getAmbientMusic().stop();
    };
  }, []);

  const handleToggleNatal = useCallback(() => {
    playKeyClickSound();
    setNatalAtivo((prev) => {
      const next = !prev;
      localStorage.setItem('escritorio_natal', String(next));
      return next;
    });
  }, []);

  const handleToggleMusica = useCallback(() => {
    const ctrl = getAmbientMusic();
    if (musicaAtiva) {
      ctrl.stop();
      setMusicaAtiva(false);
    } else {
      const ok = ctrl.start(estacaoMusica);
      setMusicaAtiva(ok);
    }
  }, [musicaAtiva, estacaoMusica]);

  const handleCycleEstacaoMusica = useCallback(() => {
    const ordem: AmbientStation[] = ['lofi', 'campo', 'natal'];
    const prox = ordem[(ordem.indexOf(estacaoMusica) + 1) % ordem.length];
    setEstacaoMusica(prox);
    localStorage.setItem('escritorio_estacao_musica', prox);
    const ctrl = getAmbientMusic();
    ctrl.setStation(prox);
    if (!musicaAtiva) {
      const ok = ctrl.start(prox);
      setMusicaAtiva(ok);
    }
  }, [estacaoMusica, musicaAtiva]);

  useEffect(() => {
    const atualiza = () => {
      setFaseIluminacao(resolverFase(cicloModo));
    };
    atualiza();
    const interval = setInterval(atualiza, 30000);
    return () => clearInterval(interval);
  }, [cicloModo]);

  const handleCycleIluminacao = useCallback(() => {
    playKeyClickSound();
    const proximo: Record<CicloIluminacaoModo, CicloIluminacaoModo> = {
      auto: 'dia',
      dia: 'tarde',
      tarde: 'noite',
      noite: 'auto',
    };
    setCicloModo((prev) => {
      const novo = proximo[prev];
      localStorage.setItem('escritorio_ciclo', novo);
      return novo;
    });
  }, []);

  // Carrega e sincroniza paleta do avatar do jogador ("Você")
  useEffect(() => {
    const salvo = localStorage.getItem('escritorio_player_palette');
    if (salvo !== null) {
      const num = parseInt(salvo, 10);
      if (!isNaN(num) && num >= 0 && num < PALETTE_COUNT) {
        setPlayerPalette(num);
        getOfficeState().setPlayerPalette(num);
      }
    }
  }, [getOfficeState]);

  const handleSelectPlayerPalette = useCallback(
    (pal: number) => {
      playKeyClickSound();
      setPlayerPalette(pal);
      getOfficeState().setPlayerPalette(pal);
      localStorage.setItem('escritorio_player_palette', String(pal));
    },
    [getOfficeState],
  );

  // Controle de som retrô quando um cliente entra em aguardando (no grupo ou em DM vinculada)
  const prevAguardandoSlugsRef = useRef<Set<string>>(
    new Set([
      ...clientesIniciais.filter(temAguardando).map((c) => c.slug),
      ...clientesAutocenterIniciais
        .filter(temAguardando)
        .map((c) => c.canonico || c.slug),
    ]),
  );

  useEffect(() => {
    const lista = clientesAutocenter;
    const currentSet = new Set(
      lista.filter(temAguardando).map((c) => chaveClienteNotificacao(c)),
    );
    let novoAguardando = false;
    let novoUrgente = false;
    for (const chave of currentSet) {
      if (!prevAguardandoSlugsRef.current.has(chave)) {
        // O som da mensagem (handler SSE) acabou de sair pra esse chat: a transição não toca em cima
        if (freioSomRef.current.tocouRecentemente(chave)) continue;
        novoAguardando = true;
        const cli = lista.find((c) => chaveClienteNotificacao(c) === chave);
        if (cli && (cli.band === 'hot' || cli.band === 'warm')) {
          novoUrgente = true;
        }
      }
    }
    prevAguardandoSlugsRef.current = currentSet;
    if (novoAguardando && isSoundEnabled()) {
      if (novoUrgente) {
        playUrgentAlertSound();
      } else {
        playDoneSound();
      }
    }
  }, [clientesAutocenter]);

  // Sincroniza clientesVisiveis com os metadados de nome, status no piso e contadores por setor
  const { activeAgentIds, agentMeta, idToCliente, urgentAgentIds, typingAgentIds, zoneCounts } =
    useMemo(() => {
      const ids: number[] = [];
      const meta: Record<number, AgentLabelMeta> = {};
      const byId = new Map<number, { cliente: ClienteEscritorio; palette: number }>();
      const urgent = new Set<number>();
      const typing = new Set<number>();
      const zones: Record<string, ZoneOccupancyBadge> = {
        'ac-recepcao': { total: 0, waiting: 0 },
        'ac-vendas': { total: 0, waiting: 0 },
        'ac-financeiro': { total: 0, waiting: 0 },
        'ac-outros': { total: 0, waiting: 0 },
      };

      for (const c of clientesVisiveis) {
        const chave = c.canonico || c.slug;
        const id = getIdForSlug(chave);
        const palette = paletteForSlug(chave);
        ids.push(id);
        byId.set(id, { cliente: c, palette });

        const pres = presencas[c.slug];
        const isTyping = pres?.status === 'typing' || pres?.status === 'recording';
        const temMensagemSemResposta = c.aguardando || (c.dmsAguardando ?? 0) > 0;
        const isDanger = temMensagemSemResposta;

        if (isTyping) typing.add(id);
        else if (isDanger) urgent.add(id);

        const areaId = ZONA_PARA_AREA_ID[c.zonaAutocenter ?? 'recepcao'] ?? 'ac-recepcao';
        if (zones[areaId]) {
          zones[areaId].total += 1;
          if (isDanger) zones[areaId].waiting += 1;
        }

        let dotColor = '#22c55e';
        let pulse = false;
        if (isTyping) {
          dotColor = '#3b82f6';
          pulse = true;
        } else if (isDanger) {
          dotColor = '#ef4444';
          pulse = true;
        }

        const dmPendente = (c.contatosVinculados ?? []).find((ct) => ct.aguardando);
        const subLabel = c.aguardando
          ? c.waitingLabel ?? 'sem resposta'
          : dmPendente
            ? `DM: ${dmPendente.waitingLabel ?? 'sem resposta'}`
            : undefined;

        meta[id] = {
          nome: c.nome,
          subLabel,
          dotColor,
          pulse,
          urgente: isDanger,
          digitando: isTyping,
        };
      }

      return {
        activeAgentIds: ids,
        agentMeta: meta,
        idToCliente: byId,
        urgentAgentIds: urgent,
        typingAgentIds: typing,
        zoneCounts: zones,
      };
    }, [clientesVisiveis, presencas, getIdForSlug]);

  const urgentAgentIdsRef = useRef<Set<number>>(new Set());
  urgentAgentIdsRef.current = urgentAgentIds;
  const typingAgentIdsRef = useRef<Set<number>>(new Set());
  typingAgentIdsRef.current = typingAgentIds;

  const autocenterFonteRef = useRef(clientesOcupacaoFiltrados);
  autocenterFonteRef.current = clientesOcupacaoFiltrados;
  const presencasAoVivoRef = useRef(presencas);
  presencasAoVivoRef.current = presencas;

  useEffect(() => {
    if (appliedTema !== 'autocenter' || !layoutReady) return;
    const tick = () => {
      const os = getOfficeState();
      const fonte = autocenterFonteRef.current;
      const { saindo } = syncAutocenterOccupancy(os, fonte, memoriaOcupacaoRef.current, {
        now: Date.now(),
        leaderId: LEADER_ID,
        idFor: (canonico) => getIdForSlug(canonico),
        paletteFor: paletteForSlug,
      });
      const chave = [...saindo].sort().join('\0');
      if (chave !== saindoKeyRef.current) {
        saindoKeyRef.current = chave;
        setSaindoCanonico(saindo);
      }
      const pres = presencasAoVivoRef.current;
      for (const c of fonte) {
        if (c.statusConversa === 'resolvida') continue;
        const id = getIdForSlug(c.canonico || c.slug);
        const ch = os.characters.get(id);
        if (!ch || ch.pathLock === 'exit' || ch.matrixEffect === 'despawn') continue;
        const p = pres[c.slug];
        const typing = p?.status === 'typing' || p?.status === 'recording';
        // Mantém animação de atividade sem exibir balão de fala sobre a cabeça do boneco
        os.clearPermissionBubble(id);
        if (ch.bubbleType === 'waiting') {
          ch.bubbleType = null;
          ch.bubbleTimer = 0;
        }
        if (typing || c.aguardando || (c.dmsAguardando ?? 0) > 0) {
          os.setAgentTool(id, 'Write');
        } else {
          os.setAgentTool(id, 'Read');
        }
      }
    };
    tick();
    const timer = setInterval(tick, 400);
    return () => clearInterval(timer);
  }, [appliedTema, layoutReady, getOfficeState, getIdForSlug]);

  const handleSelectAgent = useCallback(
    (id: number | null, focusCamera = false) => {
      if (id !== null) {
        playKeyClickSound();
      }
      const os = getOfficeState();
      os.selectedAgentId = id;
      if (focusCamera && id !== null) {
        os.cameraFollowId = id;
      } else if (id === null) {
        os.cameraFollowId = null;
      }
      setSelectedAgentId(id);
    },
    [getOfficeState],
  );

  const handleWalkToAgent = useCallback(
    (id: number) => {
      playKeyClickSound();
      const os = getOfficeState();
      const ch = os.characters.get(id);
      if (!ch) return;
      os.walkPlayerTo(ch.tileCol, ch.tileRow);
    },
    [getOfficeState],
  );

  const handleCenterPlayer = useCallback(() => {
    playKeyClickSound();
    const os = getOfficeState();
    os.cameraFollowId = null;
    const player = os.characters.get(PLAYER_ID);
    if (!player) {
      editor.panRef.current = { x: 0, y: 0 };
      return;
    }
    const layout = os.getLayout();
    const mapW = layout.cols * TILE_SIZE * editor.zoom;
    const mapH = layout.rows * TILE_SIZE * editor.zoom;
    editor.panRef.current = {
      x: Math.round(mapW / 2 - player.x * editor.zoom),
      y: Math.round(mapH / 2 - player.y * editor.zoom),
    };
  }, [getOfficeState, editor.panRef, editor.zoom]);

  const { handleZoomChange, panRef } = editor;
  const [zoomMinimo, setZoomMinimo] = useState(ZOOM_MIN);
  const ajustarZoom = useCallback((valor: number) => {
    const zoom = Math.min(ZOOM_MAX, Math.max(zoomMinimo, valor));
    if (zoom === editor.zoom) return;
    // Ao ampliar, preserve o setor que está no centro da tela.
    const escala = zoom / editor.zoom;
    panRef.current = zoom < ZOOM_MIN ? { x: 0, y: 0 } : {
      x: Math.round(panRef.current.x * escala),
      y: Math.round(panRef.current.y * escala),
    };
    handleZoomChange(zoom);
  }, [editor.zoom, zoomMinimo, panRef, handleZoomChange]);

  const posicionarMapa = useCallback((target?: ZoneCameraTarget, zoomAtual = 1) => {
    const el = containerRef.current;
    if (!el) return;
    const os = getOfficeState();
    os.cameraFollowId = null;
    const area = el.getBoundingClientRect();
    const layout = os.getLayout();
    const dpr = window.devicePixelRatio || 1;
    const zoom = target
      ? Math.max(zoomAtual, Math.round(dpr * (area.width < 640 ? 1 : 2)))
      : zoomParaPlanta(area, layout, dpr);
    handleZoomChange(zoom);
    const tile = TILE_SIZE * zoom;
    const limiteY = Math.max(0, (layout.rows * tile - (area.height - 100) * dpr) / 2);
    panRef.current = target ? {
      x: Math.round((layout.cols / 2 - target.col) * tile),
      y: Math.round(Math.max(-limiteY, Math.min(limiteY, (layout.rows / 2 - target.row) * tile))),
    } : { x: 0, y: 0 };
  }, [getOfficeState, handleZoomChange, panRef]);

  useEffect(() => {
    const el = containerRef.current;
    if (!layoutReady || !el) return;
    const estreito = el.clientWidth < 640;
    posicionarMapa(estreito ? AUTOCENTER_ZONE_TARGETS[0] : undefined);
    const observer = new ResizeObserver(([{ contentRect }]) => {
      const fit = zoomParaPlanta(contentRect, getOfficeState().getLayout(), window.devicePixelRatio || 1);
      setZoomMinimo(Math.min(ZOOM_MIN, fit));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [layoutReady, posicionarMapa, getOfficeState]);

  const handleFitMap = useCallback(() => {
    playKeyClickSound();
    posicionarMapa();
  }, [posicionarMapa]);

  const handleFocusZone = useCallback(
    (target: ZoneCameraTarget) => {
      playKeyClickSound();
      posicionarMapa(target, editor.zoom);
    },
    [posicionarMapa, editor.zoom],
  );

  // Atalhos globais de teclado: '/' foca busca, 'Escape' fecha seleção/busca/modo edição
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === '/' && !isEditable && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (e.key === 'Escape') {
        if (mostrarAvatarModal) return;
        if (isEditable && target === searchInputRef.current) {
          if (busca) setBusca('');
          searchInputRef.current?.blur();
          return;
        }
        if (editor.isEditMode) {
          editor.handleToggleEditMode();
          return;
        }
        if (selectedAgentId !== null) {
          handleSelectAgent(null);
          setCanalDrawerSelecionado(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mostrarAvatarModal, busca, editor, selectedAgentId, handleSelectAgent]);

  const handleToggleSound = useCallback(() => {
    const next = !somAtivo;
    setSomAtivo(next);
    setSoundEnabled(next);
    if (next) playDoneSound();
  }, [somAtivo]);

  const handleResetDefaultMap = useCallback(async () => {
    // Descarta o debounce/sessão do editor antes do reset: senão o timer de 500 ms
    // regravaria o layout antigo por cima do mapa padrão recém-restaurado.
    await restaurarMapaPadrao({
      tema: temaRef.current,
      descartarSessao: editor.discardEditorSession,
      temaAtual: () => temaRef.current,
      reloadLayout,
    });
  }, [reloadLayout, editor.discardEditorSession]);

  const officeState = getOfficeState();
  const editorState = getEditorState();

  const selectedEntry = selectedAgentId !== null ? idToCliente.get(selectedAgentId) : undefined;

  // Calcula contadores rápidos do topo (sincronizados com o alerta vermelho imediato de sem-resposta)
  const capacidadeAssentosAutocenter = useMemo(() => {
    if (appliedTema !== 'autocenter' || !layoutReady) return 14;
    return [...getOfficeState().seats.keys()].filter((uid) => uid.startsWith('seat-')).length;
  }, [appliedTema, layoutReady, getOfficeState, editor.editorTick]);

  const contadores = useMemo(
    () =>
      computeContadoresEscritorio({
        clientesAutocenter,
        saindoCanonico,
        clientesVisiveisCount: clientesVisiveis.length,
        totalMesas: capacidadeAssentosAutocenter,
      }),
    [
      clientesAutocenter,
      saindoCanonico,
      clientesVisiveis.length,
      capacidadeAssentosAutocenter,
    ],
  );

  // Verifica cor do móvel selecionado para o EditorToolbar
  const selectedFurnitureColor = useMemo(() => {
    const uid = editorState.selectedFurnitureUid;
    if (!uid) return null;
    const item = officeState.getLayout().furniture.find((f) => f.uid === uid);
    return item?.color ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor.editorTick, editorState.selectedFurnitureUid, officeState]);

  const showRotateHint =
    editor.isEditMode &&
    (() => {
      if (editorState.selectedFurnitureUid) {
        const item = officeState
          .getLayout()
          .furniture.find((f) => f.uid === editorState.selectedFurnitureUid);
        if (item) {
          const entry = getCatalogEntry(item.type);
          if (entry && entry.canPlaceOnWalls) return true;
        }
      }
      if (
        editorState.activeTool === EditTool.FURNITURE_PLACE &&
        editorState.selectedFurnitureType
      ) {
        const entry = getCatalogEntry(editorState.selectedFurnitureType);
        if (entry && entry.canPlaceOnWalls) return true;
      }
      return false;
    })();

  return (
    <div
      className="escritorio-pixel-root flex h-full w-full flex-col overflow-hidden bg-bg text-fg"
      style={
        {
          '--pixel-bg': '#1e1e2e',
          '--pixel-border': '#4a4a6a',
          '--pixel-border-light': '#6a6a8a',
          '--pixel-accent': '#5a8cff',
          '--pixel-green': '#4ade80',
          '--pixel-shadow': '2px 2px 0px #0a0a14',
          '--pixel-text': 'rgba(255, 255, 255, 0.9)',
          '--pixel-text-dim': 'rgba(255, 255, 255, 0.65)',
          '--pixel-btn-bg': 'rgba(255, 255, 255, 0.08)',
          '--pixel-btn-hover-bg': 'rgba(255, 255, 255, 0.16)',
          '--pixel-btn-disabled-opacity': 0.35,
          '--pixel-active-bg': 'rgba(90, 140, 255, 0.25)',
          '--pixel-agent-bg': '#2e7d32',
          '--pixel-agent-hover-bg': '#388e3c',
          '--pixel-agent-border': '#66bb6a',
          '--pixel-agent-text': 'rgba(255, 255, 255, 0.95)',
          '--pixel-close-text': 'rgba(255, 255, 255, 0.6)',
          '--pixel-close-hover': '#ef4444',
          '--pixel-status-permission': '#ef4444',
          '--pixel-status-active': '#3b82f6',
          '--pixel-vignette':
            'radial-gradient(ellipse at center, transparent 58%, rgba(8, 10, 18, 0.55) 100%)',
          '--pixel-controls-z': 48,
          '--pixel-overlay-z': 44,
          '--pixel-overlay-selected-z': 46,
          '--vscode-foreground': 'rgba(255, 255, 255, 0.92)',
        } as React.CSSProperties
      }
    >
      <style>{`
        @font-face {
          font-family: 'FS Pixel Sans';
          font-style: normal;
          font-weight: 400;
          font-display: swap;
          src: url('/fonts/FSPixelSansUnicode-Regular.ttf') format('truetype');
        }
        @keyframes pixel-agents-pulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.4; transform: scale(1.25); }
        }
        @media (prefers-reduced-motion: no-preference) {
          .pixel-agents-pulse {
            animation: pixel-agents-pulse 1.5s ease-in-out infinite;
          }
        }
      `}</style>

      {/* Barra Superior do Autocenter — Hierarquia limpa e focada */}
      <header
        aria-label="Barra de controle do Autocenter"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-3 py-2 md:gap-2.5 md:px-4"
      >
        {/* Zona Esquerda: Identidade ao vivo + Filtros de SLA + Ocupação */}
        <div className="flex flex-wrap items-center gap-1.5 max-sm:mr-auto md:gap-2">
          {/* Identidade Autocenter Ao Vivo */}
          <div className="inline-flex h-8 items-center gap-2 rounded-lg border border-line bg-elevated px-2.5">
            <span className="relative flex h-2 w-2" aria-hidden="true">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            <span className="text-[11.5px] font-bold tracking-tight text-fg md:text-xs">
              Autocenter 2D
            </span>
          </div>

          <div className="hidden h-5 w-px bg-line lg:block" aria-hidden="true" />

          {/* Filtros de Atendimento (SLA) */}
          <div
            role="group"
            aria-label="Filtrar clientes por status de resposta"
            className="hidden h-8 items-center rounded-lg border border-line bg-elevated p-0.5 md:inline-flex"
          >
            <button
              type="button"
              aria-pressed={statusFiltro === 'todos'}
              onClick={() => setStatusFiltro('todos')}
              className={`inline-flex h-full items-center gap-1.5 rounded-md px-1.5 text-[11px] 2xl:px-2.5 font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                statusFiltro === 'todos'
                  ? 'border border-line bg-surface text-fg shadow-xs'
                  : 'text-fg-dim hover:text-fg'
              }`}
            >
              <span>Todos</span>
              <span className="font-mono text-[10px] tabular-nums opacity-80">
                {contadores.total}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={statusFiltro === 'aguardando'}
              onClick={() =>
                setStatusFiltro(statusFiltro === 'aguardando' ? 'todos' : 'aguardando')
              }
              title="Filtrar clientes aguardando resposta"
              className={`inline-flex h-full items-center gap-1.5 rounded-md px-1.5 text-[11px] 2xl:px-2.5 font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                statusFiltro === 'aguardando'
                  ? 'border border-danger/50 bg-danger-bg text-danger shadow-xs'
                  : 'text-fg-dim hover:text-fg'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full bg-red-500 ${
                  contadores.aguardando > 0 ? 'animate-pulse' : 'opacity-60'
                }`}
                aria-hidden="true"
              />
              <span>Sem Resposta</span>
              <span className="font-mono text-[10px] font-bold tabular-nums">
                {contadores.aguardando}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={statusFiltro === 'urgentes'}
              onClick={() =>
                setStatusFiltro(statusFiltro === 'urgentes' ? 'todos' : 'urgentes')
              }
              title="Filtrar clientes aguardando retorno há mais de 4 horas"
              className={`inline-flex h-full items-center gap-1.5 rounded-md px-1.5 text-[11px] 2xl:px-2.5 font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                statusFiltro === 'urgentes'
                  ? 'border border-danger bg-danger-bg text-danger shadow-xs'
                  : 'text-fg-dim hover:text-fg'
              }`}
            >
              <span className="text-[10px]" aria-hidden="true">
                🔥
              </span>
              <span>Críticos +4h</span>
              <span className="font-mono text-[10px] font-bold tabular-nums">
                {contadores.urgentes}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={statusFiltro === 'em_dia'}
              onClick={() => setStatusFiltro(statusFiltro === 'em_dia' ? 'todos' : 'em_dia')}
              title="Filtrar clientes com atendimento em dia"
              className={`inline-flex h-full items-center gap-1.5 rounded-md px-1.5 text-[11px] 2xl:px-2.5 font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                statusFiltro === 'em_dia'
                  ? 'border border-ok/50 bg-ok-bg text-ok shadow-xs'
                  : 'text-fg-dim hover:text-fg'
              }`}
            >
              <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
              <span>Em Dia</span>
              <span className="font-mono text-[10px] tabular-nums opacity-80">
                {contadores.emDia}
              </span>
            </button>
          </div>

          {/* Ocupação do piso */}
          <span
            className="hidden h-8 items-center gap-1.5 rounded-lg border border-line bg-elevated px-2.5 text-[11px] font-medium tabular-nums text-fg-dim 2xl:inline-flex"
            title="Clientes no piso de atendimento (assentos + fila)"
          >
            <strong className="font-mono text-fg">{contadores.mesasOcupadas}</strong>
            <span>/ {capacidadeAssentosAutocenter} assentos</span>
          </span>
        </div>

        {/* Zona Direita: Busca + Camadas do Mapa + Ambiente/Áudio + Ações */}
        <div className="flex flex-wrap items-center gap-1.5 max-sm:contents md:gap-2">
          {/* Campo de Busca com atalho '/' e botão Limpar */}
          <div role="search" className="relative flex items-center max-sm:order-1 max-sm:min-w-36 max-sm:flex-1">
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 text-fg-dim"
            >
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              ref={searchInputRef}
              type="search"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              aria-label="Buscar cliente ou contato (atalho: tecla /)"
              placeholder="Buscar cliente"
              className="h-8 w-full min-w-0 rounded-lg border border-line bg-elevated pr-7 pl-7 text-[12px] font-medium text-fg placeholder:text-fg-faint transition-colors focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:w-48 2xl:w-56"
            />
            {busca ? (
              <button
                type="button"
                onClick={() => {
                  setBusca('');
                  searchInputRef.current?.focus();
                }}
                aria-label="Limpar busca"
                title="Limpar busca (Esc)"
                className="absolute right-1.5 flex h-5 w-5 items-center justify-center rounded text-[11px] text-fg-dim hover:bg-surface hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                ✕
              </button>
            ) : (
              <kbd
                aria-hidden="true"
                className="pointer-events-none absolute right-2 hidden rounded border border-line bg-surface px-1 font-mono text-[10px] font-medium text-fg-dim sm:inline-block"
              >
                /
              </kbd>
            )}
          </div>

          {/* Grupo 1: Camadas de Visão do Mapa (Lista Lateral, Salas) */}
          <div
            role="group"
            aria-label="Camadas visuais do mapa"
            className="inline-flex h-8 items-center rounded-lg border border-line bg-elevated p-0.5 max-sm:order-2"
          >
            <button
              type="button"
              aria-pressed={mostrarRoster}
              onClick={() => setMostrarRoster((v) => !v)}
              className={`inline-flex h-full items-center gap-1.5 rounded-md px-2 text-[11px] font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent md:px-2.5 ${
                mostrarRoster
                  ? 'border border-line bg-surface text-fg shadow-xs'
                  : 'text-fg-dim hover:text-fg'
              }`}
              title="Mostrar/ocultar lista lateral de clientes"
            >
              <span aria-hidden="true">👥</span>
              <span>Lista</span>
              <span className="font-mono text-[10px] tabular-nums opacity-75">
                {clientesVisiveis.length}
              </span>
            </button>

            <button
              type="button"
              aria-pressed={mostrarAreas}
              onClick={() => setMostrarAreas((v) => !v)}
              className={`inline-flex h-full items-center gap-1 rounded-md px-2 text-[11px] font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                mostrarAreas
                  ? 'border border-line bg-surface text-fg shadow-xs'
                  : 'text-fg-dim hover:text-fg'
              }`}
              title="Mostrar/ocultar placas com os nomes dos setores no mapa"
              aria-label="Setores"
            >
              <span aria-hidden="true">🏷️</span>
              <span className="hidden lg:inline">Setores</span>
            </button>
          </div>

          {/* Grupo 2: Ambiente, Clima & Áudio */}
          <div
            role="group"
            aria-label="Ambiente, iluminação e som"
            className="inline-flex h-8 items-center rounded-lg border border-line bg-elevated p-0.5"
          >
            {/* Ciclo Dia / Tarde / Noite */}
            {(() => {
              const infoFase = getInfoFase(faseIluminacao);
              return (
                <button
                  type="button"
                  onClick={handleCycleIluminacao}
                  aria-label={`Iluminação atual: ${infoFase.rotulo} (${cicloModo}). Clique para alternar`}
                  className="inline-flex h-full items-center gap-1 rounded-md px-2 text-[11px] font-semibold text-fg transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  title={`Iluminação: ${infoFase.rotulo} (${infoFase.descricao}) · Modo: ${cicloModo}. Clique para alternar.`}
                >
                  <span aria-hidden="true">{infoFase.icone}</span>
                  <span className="hidden 2xl:inline">
                    {cicloModo === 'auto' ? `Auto (${infoFase.rotulo})` : infoFase.rotulo}
                  </span>
                </button>
              );
            })()}

            {/* Alerta Sonoro de Mensagem */}
            <button
              type="button"
              aria-pressed={somAtivo}
              aria-label={
                somAtivo
                  ? 'Alerta sonoro ativado. Clique para silenciar'
                  : 'Alerta sonoro silenciado. Clique para ativar'
              }
              onClick={handleToggleSound}
              className={`hidden h-full items-center gap-1 rounded-md px-2 text-[11px] font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:inline-flex ${
                somAtivo
                  ? 'border border-warn-mark/60 bg-warn-bg text-warn shadow-xs'
                  : 'text-fg-dim hover:bg-surface hover:text-fg'
              }`}
              title="Aviso sonoro quando um cliente entrar em espera"
            >
              <span aria-hidden="true">{somAtivo ? '🔔' : '🔕'}</span>
              <span className="hidden 2xl:inline">{somAtivo ? 'Som' : 'Mudo'}</span>
            </button>
          </div>

          {/* Grupo 3: Avatar ("Você") e o menu Mapa */}
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={mostrarAvatarModal}
            onClick={() => {
              playKeyClickSound();
              setMostrarAvatarModal(true);
            }}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-elevated px-2.5 text-[11px] font-semibold text-fg transition-colors hover:border-line-2 hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            title="Personalizar seu personagem ('Você') no mapa"
          >
            <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-line bg-[#161822]">
              <CharSprite charIndex={playerPalette} size={16} />
            </div>
            <span className="hidden sm:inline">Você</span>
          </button>

          {editor.isEditMode && (
            <button
              type="button"
              onClick={() => {
                editor.handleToggleEditMode();
                setMapaAberto(false);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-accent bg-accent px-2.5 text-[11px] font-semibold text-accent-ink shadow-xs transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent md:px-3"
              title="Sair do modo de edição do mapa (Esc)"
            >
              <span aria-hidden="true">✓</span>
              <span>Concluir edição</span>
            </button>
          )}

          {/* Menu Mapa: edição, ambiente e créditos moram aqui, fora da barra principal */}
          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={mapaAberto}
              onClick={() => setMapaAberto((v) => !v)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-elevated px-2.5 text-[11px] font-semibold text-fg transition-colors hover:border-line-2 hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              title="Opções do mapa: editar, decoração, rádio e créditos"
            >
              <span aria-hidden="true">🗺️</span>
              <span>Mapa</span>
              <span aria-hidden="true" className="text-[9px] text-fg-dim">▾</span>
            </button>
            {mapaAberto && (
              <>
                <div aria-hidden="true" className="fixed inset-0 z-40" onClick={() => setMapaAberto(false)} />
                <div
                  role="menu"
                  aria-label="Opções do mapa"
                  className="absolute top-full right-0 z-50 mt-1 flex w-64 flex-col gap-1 rounded-xl border border-line bg-elevated p-1.5 shadow-2xl"
                >
                  <button
                    type="button"
                    role="menuitem"
                    aria-pressed={editor.isEditMode}
                    onClick={() => {
                      editor.handleToggleEditMode();
                      setMapaAberto(false);
                    }}
                    className="inline-flex h-8 w-full items-center gap-1.5 rounded-lg px-2.5 text-left text-[11px] font-semibold text-fg transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <span aria-hidden="true">{editor.isEditMode ? '✓' : '🛠️'}</span>
                    <span>{editor.isEditMode ? 'Concluir edição do mapa' : 'Editar móveis e paredes'}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    aria-pressed={natalAtivo}
                    onClick={handleToggleNatal}
                    className="inline-flex h-8 w-full items-center gap-1.5 rounded-lg px-2.5 text-left text-[11px] font-semibold text-fg transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <span aria-hidden="true">🎄</span>
                    <span>{natalAtivo ? 'Desativar decoração de Natal' : 'Ativar decoração de Natal'}</span>
                  </button>
                  {(() => {
                    const st =
                      AMBIENT_STATIONS.find((s) => s.id === estacaoMusica) ?? AMBIENT_STATIONS[0];
                    return (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          aria-pressed={musicaAtiva}
                          onClick={handleToggleMusica}
                          className="inline-flex h-8 w-full items-center gap-1.5 rounded-lg px-2.5 text-left text-[11px] font-semibold text-fg transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                          <span aria-hidden="true">{musicaAtiva ? '🎵' : '🎧'}</span>
                          <span>{musicaAtiva ? `Pausar rádio (${st?.label})` : 'Tocar rádio ambiente'}</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          aria-label={`Trocar estação musical (atual: ${st?.label})`}
                          onClick={handleCycleEstacaoMusica}
                          className="inline-flex h-8 w-full items-center gap-1.5 rounded-lg px-2.5 text-left text-[11px] font-semibold text-fg transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                        >
                          <span aria-hidden="true">{st?.emoji}</span>
                          <span>Trocar estação musical</span>
                        </button>
                      </>
                    );
                  })()}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      playKeyClickSound();
                      setMostrarCreditos(true);
                      setMapaAberto(false);
                    }}
                    className="inline-flex h-8 w-full items-center gap-1.5 rounded-lg px-2.5 text-left text-[11px] font-semibold text-fg transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <span aria-hidden="true">©</span>
                    <span>Créditos dos desenhos</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Corpo Principal */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Backdrop mobile para fechar o Roster ao tocar fora */}
        {mostrarRoster && (
          <div
            aria-hidden="true"
            className="fixed inset-0 z-40 bg-black/50 md:hidden"
            onClick={() => setMostrarRoster(false)}
          />
        )}

        {/* Mini-Roster Lateral de Clientes no Autocenter */}
        {mostrarRoster && (
          <aside
            aria-label="Lista de clientes no atendimento"
            className="flex h-full w-72 shrink-0 flex-col border-r border-line bg-surface max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-50 max-md:w-76 max-md:shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-line bg-surface-2 px-3 py-2.5">
              <div>
                <span className="text-[11px] font-bold tracking-wider uppercase text-fg">
                  No piso ({clientesVisiveis.length})
                </span>
                <div className="text-[11px] font-medium tabular-nums text-fg-dim">
                  {contadores.aguardando > 0
                    ? `${contadores.aguardando} aguardando · ${contadores.mesasVazias} assentos livres`
                    : `${contadores.mesasVazias} assentos livres`}
                </div>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-pressed={expandirTodosContatos}
                  onClick={() => setExpandirTodosContatos((v) => !v)}
                  title="Expandir ou recolher contatos e DMs"
                  className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[10px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                    expandirTodosContatos
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-line bg-surface text-fg-dim hover:bg-elevated hover:text-fg'
                  }`}
                >
                  <span aria-hidden="true">👥</span>
                  <span>Contatos {expandirTodosContatos ? '▴' : '▾'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMostrarRoster(false)}
                  aria-label="Fechar lista lateral"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-xs text-fg-dim hover:bg-elevated hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent md:hidden"
                >
                  ✕
                </button>
              </div>
            </div>

            <div className="flex-1 divide-y divide-line overflow-y-auto">
              {clientesVisiveis.length === 0 && (
                <div className="px-4 py-8 text-center text-xs text-fg-dim">
                  Nenhum cliente corresponde ao filtro atual.
                </div>
              )}
              {clientesVisiveis.map((c) => {
                const id = getIdForSlug(c.canonico || c.slug);
                const palette = paletteForSlug(c.canonico || c.slug);
                const selecionado = selectedAgentId === id;
                const m = agentMeta[id];
                const contatos = c.contatosVinculados ?? [];
                const dmsPendentes = c.dmsAguardando ?? 0;
                const buscaAtiva = busca.trim().length > 0;
                const zonaTexto = ZONA_ROTULO[c.zonaAutocenter ?? ''] ?? 'Recepção';
                const aberto =
                  expandedProjetos[c.slug] !== undefined
                    ? expandedProjetos[c.slug]
                    : expandirTodosContatos || selecionado || dmsPendentes > 0 || buscaAtiva;

                const toggleProjeto = () => {
                  if (selecionado) {
                    handleSelectAgent(null);
                    setCanalDrawerSelecionado(null);
                  } else {
                    handleSelectAgent(id, true);
                    setCanalDrawerSelecionado(null);
                    setExpandedProjetos((prev) => ({ ...prev, [c.slug]: true }));
                  }
                  if (typeof window !== 'undefined' && window.innerWidth < 860) {
                    setMostrarRoster(false);
                  }
                };

                return (
                  <div key={c.slug} className="flex flex-col">
                    <div
                      role="button"
                      tabIndex={0}
                      aria-pressed={selecionado}
                      aria-label={`${c.nome}, ${zonaTexto}, ${
                        c.aguardando
                          ? `aguardando resposta ${c.waitingLabel ?? 'pendente'}`
                          : dmsPendentes > 0
                            ? `${dmsPendentes} DM aguardando`
                            : 'em dia'
                      }`}
                      onClick={toggleProjeto}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          toggleProjeto();
                        }
                      }}
                      className={`flex cursor-pointer items-center gap-2.5 px-3 py-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${
                        selecionado
                          ? 'bg-selected text-fg ring-1 ring-inset ring-accent/40'
                          : 'hover:bg-surface-2'
                      }`}
                    >
                      <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-[#161822]">
                        <CharSprite charIndex={palette} size={24} />
                        {selecionado && (
                          <span
                            aria-hidden="true"
                            className="absolute -top-1 -left-1 h-2.5 w-2.5 rounded-full border border-surface bg-accent"
                          />
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            aria-hidden="true"
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              m?.pulse ? 'animate-pulse' : ''
                            }`}
                            style={{ background: m?.dotColor ?? '#22c55e' }}
                          />
                          <span className="truncate text-[12.5px] font-semibold text-fg">
                            {c.nome}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-1 text-[11px] font-medium text-fg-dim">
                          <span className="truncate">
                            {zonaTexto}
                            {c.aguardando && c.waitingLabel
                              ? ` · ${c.waitingLabel}`
                              : dmsPendentes > 0
                                ? ` · ${dmsPendentes} DM pendente`
                                : c.responsavelNome
                                  ? ` · ${c.responsavelNome}`
                                  : ' · Em dia'}
                          </span>
                          {c.msgsCliente30d > 0 && (
                            <span className="shrink-0 font-mono text-[10.5px] font-semibold tabular-nums text-fg-dim">
                              {c.msgsCliente30d}m
                            </span>
                          )}
                        </div>
                      </div>

                      {contatos.length > 0 && (
                        <button
                          type="button"
                          aria-expanded={aberto}
                          aria-label={`${
                            aberto ? 'Recolher' : 'Expandir'
                          } ${contatos.length} ${contatos.length === 1 ? 'contato' : 'contatos'} de ${c.nome}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedProjetos((prev) => ({
                              ...prev,
                              [c.slug]: !aberto,
                            }));
                          }}
                          title="Mostrar/ocultar contatos e conversas fora do grupo"
                          className={`inline-flex h-6 shrink-0 items-center gap-0.5 rounded border px-1.5 text-[10px] font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                            dmsPendentes > 0
                              ? 'border-danger/50 bg-danger-bg text-danger'
                              : aberto
                                ? 'border-line-2 bg-elevated text-fg'
                                : 'border-line bg-surface-2 text-fg-dim hover:text-fg'
                          }`}
                        >
                          <span aria-hidden="true">{dmsPendentes > 0 ? '💬' : '👥'}</span>
                          <span className="font-mono">{contatos.length}</span>
                          <span aria-hidden="true">{aberto ? '▴' : '▾'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        aria-label={`Caminhar até ${c.nome}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSelectAgent(id, true);
                          handleWalkToAgent(id);
                        }}
                        title="Ir até o cliente com seu personagem"
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-xs text-fg-dim transition-colors hover:bg-elevated hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        🚶
                      </button>
                    </div>

                    {/* Dropdown de Contatos do Grupo + DMs Monitoradas */}
                    {aberto && contatos.length > 0 && (
                      <div className="border-t border-line bg-surface-2 pt-1 pr-2.5 pb-1.5 pl-6">
                        {contatos.map((ct, cIdx) => {
                          const ehUltimo = cIdx === contatos.length - 1;
                          const temDm = Boolean(ct.dmSlug);
                          const dmAtivaNoDrawer =
                            selecionado &&
                            temDm &&
                            canalDrawerSelecionado !== null &&
                            (ct.dmSlug === canalDrawerSelecionado ||
                              ct.dmSlugs.includes(canalDrawerSelecionado));

                          const selectContato = () => {
                            handleSelectAgent(id, true);
                            if (temDm && ct.dmSlug) {
                              setCanalDrawerSelecionado(ct.dmSlug);
                            } else {
                              setCanalDrawerSelecionado(null);
                            }
                            if (typeof window !== 'undefined' && window.innerWidth < 860) {
                              setMostrarRoster(false);
                            }
                          };

                          return (
                            <div
                              key={ct.id}
                              role="button"
                              tabIndex={0}
                              aria-label={`Contato ${ct.nome} (${temDm ? 'DM' : 'Grupo'})`}
                              onClick={(e) => {
                                e.stopPropagation();
                                selectContato();
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  selectContato();
                                }
                              }}
                              className={`group flex cursor-pointer flex-col rounded-md px-2 py-1 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                                dmAtivaNoDrawer
                                  ? 'bg-selected font-semibold text-fg ring-1 ring-inset ring-accent/40'
                                  : ct.aguardando
                                    ? 'bg-danger-bg/60 text-fg hover:bg-danger-bg'
                                    : 'text-fg-dim hover:bg-elevated hover:text-fg'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <div className="flex min-w-0 items-center gap-1.5">
                                  <span
                                    aria-hidden="true"
                                    className="font-mono text-[10px] text-fg-dim"
                                  >
                                    {ehUltimo ? '└─' : '├─'}
                                  </span>
                                  <span aria-hidden="true" className="shrink-0 text-[11px]">
                                    {temDm ? '💬' : '👤'}
                                  </span>
                                  <span className="truncate font-semibold text-fg">
                                    {ct.nome}
                                  </span>
                                </div>

                                <div className="flex shrink-0 items-center gap-1">
                                  {ct.aguardando ? (
                                    <span className="inline-flex items-center gap-1 rounded border border-danger/30 bg-danger-bg px-1.5 py-0.2 font-mono text-[9.5px] font-bold tabular-nums text-danger">
                                      <span
                                        aria-hidden="true"
                                        className="h-1.5 w-1.5 animate-pulse rounded-full bg-red-500"
                                      />
                                      {ct.waitingLabel ?? 'DM'}
                                    </span>
                                  ) : temDm ? (
                                    <span
                                      className="rounded border border-line bg-surface px-1.5 py-0.2 font-mono text-[9.5px] font-medium tabular-nums text-fg-dim"
                                      title={`Chat individual monitorado (${ct.dmSlug})`}
                                    >
                                      {ct.atividadeLabel
                                        ? `DM · ${ct.atividadeLabel}`
                                        : `DM · ${ct.mensagensDm}m`}
                                    </span>
                                  ) : (
                                    <span className="text-[10px] font-medium text-fg-dim">
                                      grupo
                                    </span>
                                  )}

                                  {temDm && ct.dmSlug && (
                                    <Link
                                      href={`/g/${encodeURIComponent(ct.dmSlug)}`}
                                      onClick={(e) => e.stopPropagation()}
                                      aria-label={`Abrir conversa completa de ${ct.nome}`}
                                      title={`Abrir conversa individual de ${ct.nome}`}
                                      className="rounded px-1 text-[10px] font-semibold text-fg-dim hover:bg-surface hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                                    >
                                      ↗
                                    </Link>
                                  )}
                                </div>
                              </div>

                              {temDm && ct.ultimaPreview && (
                                <div className="mt-0.5 truncate pl-6 text-[10.5px] font-normal text-fg-dim">
                                  {ct.ultimaPreview}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </aside>
        )}

        {/* Palco 2D Autocenter */}
        <div
          ref={containerRef}
          className="relative min-w-0 flex-1 overflow-hidden bg-[#12131c]"
        >
          {!layoutReady ? (
            <CenaLoaderEscritorio
              progress={loadingProgress}
              step={loadingStep}
              totalClientes={clientesVisiveis.length}
            />
          ) : (
            <>
              <OfficeCanvas
                officeState={officeState}
                onClick={handleSelectAgent}
                isEditMode={editor.isEditMode}
                editorState={editorState}
                onEditorTileAction={editor.handleEditorTileAction}
                onEditorEraseAction={editor.handleEditorEraseAction}
                onEditorSelectionChange={editor.handleEditorSelectionChange}
                onDeleteSelected={editor.handleDeleteSelected}
                onRotateSelected={editor.handleRotateSelected}
                onDragMove={editor.handleDragMove}
                editorTick={editor.editorTick}
                zoom={editor.zoom}
                onZoomChange={ajustarZoom}
                panRef={editor.panRef}
                faseIluminacao={faseIluminacao}
                natalAtivo={natalAtivo}
                temaRef={temaRef}
                urgentAgentIdsRef={urgentAgentIdsRef}
                typingAgentIdsRef={typingAgentIdsRef}
              />

              <AgentLabels
                officeState={officeState}
                zoneCounts={mostrarAreas && !editor.isEditMode ? zoneCounts : undefined}
                agents={[...activeAgentIds, ATTENDANT_VENDAS_ID, ATTENDANT_FINANCEIRO_ID]}
                agentMeta={{
                  ...agentMeta,
                  [ATTENDANT_VENDAS_ID]: { nome: 'Vendas', dotColor: '#3b82f6', atendente: true },
                  [ATTENDANT_FINANCEIRO_ID]: {
                    nome: 'Financeiro',
                    dotColor: '#22c55e',
                    atendente: true,
                  },
                }}
                containerRef={containerRef}
                zoom={editor.zoom}
                panRef={editor.panRef}
                subagentCharacters={emptySubagents}
                onSelectAgent={(id) => handleSelectAgent(id)}
                playerLabel="Você"
              />

              {!editor.isEditMode && (
                <ZoneQuickNav
                  zoneCounts={zoneCounts}
                  onFocusZone={handleFocusZone}
                  onFitAll={handleFitMap}
                />
              )}

              <ZoomControls
                zoom={editor.zoom}
                minZoom={zoomMinimo}
                onZoomChange={ajustarZoom}
                onCenterPlayer={handleCenterPlayer}
                onFitMap={handleFitMap}
              />

              {/* Vignette suave */}
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  inset: 0,
                  background: 'var(--pixel-vignette)',
                  pointerEvents: 'none',
                  zIndex: 38,
                }}
              />

              {/* Barra Flutuante de Ações Rápidas (1-Click HUD) */}
              {selectedEntry && selectedAgentId !== null && !editor.isEditMode && (
                <QuickActionHud
                  cliente={selectedEntry.cliente}
                  palette={selectedEntry.palette}
                  onWalkTo={() => handleWalkToAgent(selectedAgentId)}
                  onClose={() => handleSelectAgent(null)}
                />
              )}

              {/* Dica de Controles de Movimento (canto inferior esquerdo — recolhível e semântico) */}
              {!editor.isEditMode && (
                <div
                  style={{
                    position: 'absolute',
                    left: 12,
                    zIndex: 45,
                  }}
                  className={`bottom-3 flex items-center gap-2 rounded-lg border border-white/20 bg-[#132337]/95 px-2.5 py-1.5 text-[11px] text-white/85 shadow-lg ${mostrarDicasTeclado ? 'max-sm:bottom-16' : ''}`}
                >
                  {mostrarDicasTeclado ? (
                    <>
                      <span className="hidden items-center gap-1 sm:inline-flex">
                        <kbd className="rounded border border-white/20 bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                          WASD
                        </kbd>
                        <span>Andar</span>
                        <span className="mx-0.5 text-white/30" aria-hidden="true">
                          ·
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <kbd className="rounded border border-white/20 bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                          Arrastar
                        </kbd>
                        <span>Câmera</span>
                      </span>
                      <span className="text-white/30" aria-hidden="true">
                        ·
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <kbd className="rounded border border-white/20 bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                          <span className="hidden sm:inline">Clique</span>
                          <span className="sm:hidden">Toque</span>
                        </kbd>
                        <span>Abrir Ficha</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setMostrarDicasTeclado(false)}
                        aria-label="Ocultar legenda de controles"
                        title="Ocultar legenda de controles"
                        className="ml-1 flex h-5 w-5 items-center justify-center rounded text-white/50 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                      >
                        ✕
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setMostrarDicasTeclado(true)}
                      aria-label="Mostrar atalhos e controles do mapa"
                      title="Mostrar controles do mapa"
                      className="inline-flex items-center gap-1 px-1 py-0.5 font-semibold text-white/80 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                    >
                      <kbd className="rounded border border-white/20 bg-white/10 px-1.5 py-0.2 font-mono text-[10px] text-white">
                        ?
                      </kbd>
                      <span>Controles</span>
                    </button>
                  )}
                </div>
              )}

              {/* Barra Superior de Ações do Editor (Undo / Redo / Salvar / Restaurar Padrão) */}
              {editor.isEditMode && (
                <>
                  <div
                    role="toolbar"
                    aria-label="Ações de edição do mapa"
                    style={{
                      position: 'absolute',
                      top: 12,
                      left: 12,
                      zIndex: 'var(--pixel-controls-z)',
                    }}
                    className="flex flex-wrap items-center gap-1.5 rounded-xl border border-white/15 bg-[#141624]/95 p-1.5 shadow-2xl backdrop-blur-md"
                  >
                    <button
                      type="button"
                      onClick={editor.handleUndo}
                      disabled={editorState.undoStack.length === 0}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:pointer-events-none disabled:opacity-35"
                      title="Desfazer (Ctrl+Z)"
                    >
                      <span aria-hidden="true">↶</span>
                      <span>Desfazer</span>
                    </button>
                    <button
                      type="button"
                      onClick={editor.handleRedo}
                      disabled={editorState.redoStack.length === 0}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:pointer-events-none disabled:opacity-35"
                      title="Refazer (Ctrl+Y)"
                    >
                      <span aria-hidden="true">↷</span>
                      <span>Refazer</span>
                    </button>
                    <div className="mx-0.5 h-5 w-px bg-white/15" aria-hidden="true" />
                    <button
                      type="button"
                      onClick={editor.handleSave}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-600 px-3 text-xs font-semibold text-white shadow transition-colors hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                    >
                      <span aria-hidden="true">💾</span>
                      <span>Salvar Mapa</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleResetDefaultMap}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 text-xs font-medium text-white/85 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                      title="Restaurar mapa original de fábrica"
                    >
                      <span aria-hidden="true">↺</span>
                      <span>Restaurar Padrão</span>
                    </button>
                    {showRotateHint && (
                      <span className="ml-1 inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 text-xs text-amber-200">
                        <kbd className="rounded border border-amber-400/40 bg-amber-500/20 px-1 font-mono text-[10px] font-bold">
                          R
                        </kbd>{' '}
                        girar ·{' '}
                        <kbd className="rounded border border-amber-400/40 bg-amber-500/20 px-1 font-mono text-[10px] font-bold">
                          T
                        </kbd>{' '}
                        estado ·{' '}
                        <kbd className="rounded border border-amber-400/40 bg-amber-500/20 px-1 font-mono text-[10px] font-bold">
                          Del
                        </kbd>{' '}
                        remover
                      </span>
                    )}
                  </div>

                  <EditorToolbar
                    activeTool={editorState.activeTool}
                    selectedTileType={editorState.selectedTileType}
                    selectedFurnitureType={editorState.selectedFurnitureType}
                    selectedFurnitureUid={editorState.selectedFurnitureUid}
                    selectedFurnitureColor={selectedFurnitureColor}
                    floorColor={editorState.floorColor}
                    wallColor={editorState.wallColor}
                    onToolChange={editor.handleToolChange}
                    onTileTypeChange={editor.handleTileTypeChange}
                    onFloorColorChange={editor.handleFloorColorChange}
                    onWallColorChange={editor.handleWallColorChange}
                    onSelectedFurnitureColorChange={editor.handleSelectedFurnitureColorChange}
                    onFurnitureTypeChange={editor.handleFurnitureTypeChange}
                    loadedAssets={loadedAssets}
                  />
                </>
              )}
            </>
          )}
        </div>

        {erroMesa && (
          <p
            role="alert"
            className="pointer-events-auto fixed top-16 left-1/2 z-[60] -translate-x-1/2 rounded-md border border-danger/40 bg-danger-bg px-3 py-1.5 text-[12px] font-semibold text-danger shadow-lg"
          >
            {erroMesa}
          </p>
        )}

        {/* Gaveta Lateral do Cliente Selecionado */}
        {selectedEntry && selectedAgentId !== null && (
          <PainelClienteEscritorio
            cliente={selectedEntry.cliente}
            palette={selectedEntry.palette}
            presenca={presencas[selectedEntry.cliente.slug]}
            autonomo={autonomo[selectedEntry.cliente.slug]}
            notaInicial={notas[selectedEntry.cliente.slug] ?? ''}
            seatLabel={`${ZONA_ROTULO[selectedEntry.cliente.zonaAutocenter ?? ''] ?? 'Recepção'}${
              selectedEntry.cliente.responsavelNome
                ? ` · ${selectedEntry.cliente.responsavelNome}`
                : ''
            }`}
            canalSelecionado={canalDrawerSelecionado}
            onSelectCanal={setCanalDrawerSelecionado}
            dmsDisponiveis={dmsDisponiveis}
            onClose={() => {
              handleSelectAgent(null);
              setCanalDrawerSelecionado(null);
            }}
            onWalkTo={() => {
              handleWalkToAgent(selectedAgentId);
            }}
            onRefreshEstado={refreshEstado}
            onToggleMesa={handleToggleMesa}
          />
        )}
      </div>

      {/* Modal de Personalização do Avatar ("Você") */}
      <PlayerAvatarModal
        currentPalette={playerPalette}
        isOpen={mostrarAvatarModal}
        onSelectPalette={handleSelectPlayerPalette}
        onClose={() => setMostrarAvatarModal(false)}
      />

      <EscritorioCreditsDialog
        open={mostrarCreditos}
        onClose={() => setMostrarCreditos(false)}
      />
    </div>
  );
}
