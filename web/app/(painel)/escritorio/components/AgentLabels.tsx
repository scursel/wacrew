'use client';

import { useEffect, useState } from 'react';
import {
  estimarLarguraEtiqueta,
  resolverPosicoesEtiquetas,
  type LabelLayoutItem,
} from '@/lib/escritorio-label-layout';
import { CHARACTER_SITTING_OFFSET_PX } from '../constants';
import type { SubagentCharacter } from '../office/components/ToolOverlay';
import { offsetPuloPx } from '../office/engine/characters';
import type { OfficeState } from '../office/engine/officeState';
import { LEADER_ID, PLAYER_ID } from '../office/engine/officeState';
import { CharacterState, TILE_SIZE } from '../office/types';
import { AreaLabelsOverlay, posicionarPlacas, type ZoneOccupancyBadge } from './AreaLabelsOverlay';

export interface AgentLabelMeta {
  nome: string;
  subLabel?: string;
  dotColor?: string;
  pulse?: boolean;
  urgente?: boolean;
  digitando?: boolean;
  atendente?: boolean;
}

interface AgentLabelsProps {
  officeState: OfficeState;
  agents: number[];
  agentMeta: Record<number, AgentLabelMeta>;
  containerRef: React.RefObject<HTMLDivElement | null>;
  zoom: number;
  panRef: React.RefObject<{ x: number; y: number }>;
  subagentCharacters: SubagentCharacter[];
  onSelectAgent?: (id: number) => void;
  playerLabel?: string;
  zoneCounts?: Record<string, ZoneOccupancyBadge>;
}

interface LabelEntry {
  id: number;
  anchorX: number;
  anchorY: number;
  isPlayer: boolean;
  isSub: boolean;
  isSelected: boolean;
  isHovered: boolean;
  isUrgente: boolean;
  isPulse: boolean;
  dotColor: string;
  rawLabel: string;
  labelText: string;
  subLabel?: string;
  canClick: boolean;
  /** Lotação: sem pílula de nome, só um pontinho na âncora. */
  isDotOnly: boolean;
}

export function AgentLabels({
  officeState,
  agents,
  agentMeta,
  containerRef,
  zoom,
  panRef,
  subagentCharacters,
  onSelectAgent,
  playerLabel = 'Você',
  zoneCounts,
}: AgentLabelsProps) {
  const [, setTick] = useState(0);
  useEffect(() => {
    let rafId = 0;
    let lastSig = '';
    let lastCheck = 0;
    const tick = (now: number) => {
      if (now - lastCheck >= 50) {
        lastCheck = now;
        const el = containerRef.current;
        let sig = `${Math.round(panRef.current.x)},${Math.round(panRef.current.y)},${el?.clientWidth ?? 0},${el?.clientHeight ?? 0},${officeState.selectedAgentId ?? ''},${officeState.hoveredAgentId ?? ''}`;
        for (const ch of officeState.characters.values()) {
          sig += `|${ch.id}:${Math.round(ch.x)},${Math.round(ch.y)},${ch.state},${ch.matrixEffect ?? ''},${ch.reacaoMensagem ? Math.round(offsetPuloPx(ch)) : 0}`;
        }
        if (sig !== lastSig) {
          lastSig = sig;
          setTick((n) => n + 1);
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [officeState, containerRef, panRef]);

  const el = containerRef.current;
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  const isMobile = rect.width < 640;
  const dpr = window.devicePixelRatio || 1;
  const canvasW = Math.round(rect.width * dpr);
  const canvasH = Math.round(rect.height * dpr);
  const layout = officeState.getLayout();
  const mapW = layout.cols * TILE_SIZE * zoom;
  const mapH = layout.rows * TILE_SIZE * zoom;
  const deviceOffsetX = Math.floor((canvasW - mapW) / 2) + Math.round(panRef.current.x);
  const deviceOffsetY = Math.floor((canvasH - mapH) / 2) + Math.round(panRef.current.y);
  const tileSize = TILE_SIZE * zoom / dpr;
  const placas = zoneCounts
    ? posicionarPlacas(zoneCounts, deviceOffsetX / dpr, deviceOffsetY / dpr, tileSize)
      .filter(({ x }) => x >= 0 && x <= rect.width)
    : [];
  const reservados = placas.map(({ x, y, width, height }) => ({ x, y, width, height: height + 3 }));
  const navWidth = Math.min(rect.width, 560);
  reservados.push({ x: navWidth / 2, y: -65, width: navWidth, height: 120 });

  const subLabelMap = new Map<number, string>();
  for (const sub of subagentCharacters) {
    subLabelMap.set(sub.id, sub.label);
  }

  const allIds = [
    ...(officeState.characters.has(LEADER_ID) ? [LEADER_ID] : []),
    ...(officeState.characters.has(PLAYER_ID) ? [PLAYER_ID] : []),
    ...agents,
    ...subagentCharacters.map((s) => s.id),
  ];

  const selectedId = officeState.selectedAgentId;
  const hoveredId = officeState.hoveredAgentId;

  const entries: LabelEntry[] = [];
  const layoutItems: LabelLayoutItem[] = [];
  const pillH = isMobile ? 18 : 20;

  for (const id of allIds) {
    const ch = officeState.characters.get(id);
    if (!ch || ch.matrixEffect === 'despawn') continue;

    const isLeader = id === LEADER_ID;
    const isPlayer = id === PLAYER_ID;
    const isSub = subLabelMap.has(id);
    const meta = agentMeta[id];
    const isAttendant = Boolean(meta?.atendente);
    const isSelected = selectedId === id;
    const isHovered = hoveredId === id;
    // A placa do setor já identifica o posto. Mostre a função ao apontar para o atendente.
    if (zoneCounts && (isLeader || isAttendant) && !isHovered && !isSelected) continue;
    const isUrgente = meta?.urgente ?? false;
    const isTyping = meta?.digitando ?? false;
    const isPulse = meta?.pulse ?? false;

    // Com muitos clientes ou a planta distante, mostre só os nomes prioritários.
    const isQuietClient =
      !isLeader &&
      !isPlayer &&
      !isAttendant &&
      !isSub &&
      !isSelected &&
      !isUrgente &&
      !isPulse;
    const isDotOnly = isQuietClient && (agents.length > 14 || tileSize < 12);

    const sittingOffset = ch.state === CharacterState.TYPE ? CHARACTER_SITTING_OFFSET_PX : 0;
    const anchorX = (deviceOffsetX + ch.x * zoom) / dpr;
    const headTopY = (deviceOffsetY + (ch.y + sittingOffset + offsetPuloPx(ch) - 24) * zoom) / dpr;
    const anchorY = headTopY - (isDotOnly ? 5 : pillH + 5);
    if (anchorX < 0 || anchorX > rect.width || anchorY < -pillH || anchorY > rect.height) continue;
    reservados.push({ x: anchorX, y: headTopY, width: tileSize, height: tileSize });

    let dotColor = meta?.dotColor ?? 'transparent';
    if (isLeader) dotColor = '#f59e0b';
    else if (isPlayer) dotColor = '#60a5fa';

    const rawLabel = isLeader
      ? 'Recepção'
      : isPlayer
        ? playerLabel
        : isSub
          ? subLabelMap.get(id)!
          : meta?.nome || ch.folderName || `Cliente #${id}`;

    const labelText =
      isMobile && !isSelected && !isLeader && !isPlayer
        ? rawLabel.split(/\s+/).slice(0, 2).join(' ')
        : rawLabel;

    const canClick = !isLeader && !isPlayer && !isAttendant && !isSub && Boolean(onSelectAgent);

    // O hover destaca o nome sem deslocar o alvo debaixo do cursor.
    const priority = isSelected ? 100
      : isPlayer ? 80
      : isLeader || isAttendant ? 70
      : isTyping ? 60
      : isUrgente ? 50
      : 10;

    entries.push({
      id,
      anchorX,
      anchorY,
      isPlayer,
      isSub,
      isSelected,
      isHovered,
      isUrgente,
      isPulse,
      dotColor,
      rawLabel,
      labelText,
      subLabel: meta?.subLabel,
      canClick,
      isDotOnly,
    });

    // Quietos ocultos não entram no desempilhamento: só quem tem pílula
    // precisa de posição sem sobreposição.
    if (!isDotOnly) {
      const width = estimarLarguraEtiqueta(labelText, isMobile, isSelected);
      layoutItems.push({
        id,
        anchorX: Math.max(width / 2 + 4, Math.min(rect.width - width / 2 - 4, anchorX)),
        anchorY,
        width,
        height: pillH,
        priority,
      });
    }
  }

  const positions = resolverPosicoesEtiquetas(layoutItems, reservados);

  return (
    <>
      <AreaLabelsOverlay placas={placas} />
      {entries.map((entry) => {
        const pos = positions.get(entry.id);
        const x = pos?.x ?? entry.anchorX;
        const y = pos?.y ?? entry.anchorY;
        const dx = entry.anchorX - x;
        const dy = entry.anchorY - y;
        const distance = Math.hypot(dx, dy);
        const active = entry.isSelected || entry.isHovered;
        const Tag = entry.canClick ? 'button' : 'span';
        const bg = entry.isPlayer
          ? '#2057a8'
          : active
            ? '#dbeeff'
            : entry.isUrgente ? '#ffddd5' : '#fffaf0';

        return (
          <Tag
            key={entry.id}
            type={entry.canClick ? 'button' : undefined}
            aria-label={entry.canClick
              ? `${entry.rawLabel}${entry.subLabel ? `, aguardando ${entry.subLabel}` : ''}`
              : undefined}
            onClick={entry.canClick ? (e) => {
              e.stopPropagation();
              onSelectAgent?.(entry.id);
            } : undefined}
            onMouseEnter={entry.canClick ? () => { officeState.hoveredAgentId = entry.id; } : undefined}
            onMouseLeave={entry.canClick ? () => {
              if (officeState.hoveredAgentId === entry.id) officeState.hoveredAgentId = null;
            } : undefined}
            className="group absolute flex items-center justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
            style={{
              left: Math.round(x),
              top: Math.round(y),
              transform: entry.isDotOnly ? 'translate(-50%, -50%)' : 'translateX(-50%)',
              pointerEvents: entry.canClick ? 'auto' : 'none',
              cursor: entry.canClick ? 'pointer' : 'default',
              zIndex: active ? 44 : entry.isPlayer ? 42 : entry.isUrgente ? 41 : 40,
            }}
          >
            {entry.isDotOnly ? (
              <span className="grid size-5 place-items-center">
                <span
                  className="size-2 rounded-full border border-[#172739] ring-1 ring-white/70"
                  style={{ background: entry.dotColor === 'transparent' ? '#9ca3af' : entry.dotColor }}
                />
                <span
                  className={`pointer-events-none absolute bottom-full max-w-40 -translate-x-1/2 truncate rounded border border-[#2c71c1] bg-[#dbeeff] px-1.5 py-0.5 text-[11px] font-bold text-[#16283c] shadow-md ${entry.isHovered ? '' : 'hidden group-focus-visible:block'}`}
                  style={{ left: 10 + Math.max(84, Math.min(rect.width - 84, x)) - x }}
                >
                  {entry.rawLabel}
                </span>
              </span>
            ) : (
              <>
                <span
                  className="inline-flex items-center gap-1 rounded-[5px] border px-1.5 font-bold whitespace-nowrap"
                  style={{
                    height: pillH,
                    background: bg,
                    borderColor: active ? '#2c71c1' : '#192b3e',
                    color: entry.isPlayer ? '#fff' : entry.isUrgente ? '#7e251c' : '#16283c',
                    fontSize: isMobile ? 10 : 11,
                    maxWidth: active ? 220 : isMobile ? 104 : 132,
                    boxShadow: active ? '0 0 0 2px #93c5fd, 0 3px 5px #10203566' : '0 2px 0 #12223959',
                  }}
                >
                  {!entry.isPlayer && entry.dotColor !== 'transparent' && (
                    <span
                      className={`size-1.5 shrink-0 rounded-full ${entry.isPulse ? 'pixel-agents-pulse' : ''}`}
                      style={{ background: entry.dotColor }}
                    />
                  )}
                  <span className={`truncate ${entry.isSub ? 'italic' : ''}`}>
                    {active ? entry.rawLabel : entry.labelText}
                  </span>
                </span>
                {distance < 8 ? (
                  <span
                    aria-hidden="true"
                    className="absolute -bottom-0.5 size-1.5 rotate-45 border-r border-b border-[#192b3e]"
                    style={{ background: bg }}
                  />
                ) : distance < 78 && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1/2 -z-10 h-px origin-left bg-[#16283ca6] shadow-[0_1px_0_#ffffff70]"
                    style={{ top: pillH, width: distance, transform: `rotate(${Math.atan2(dy, dx)}rad)` }}
                  />
                )}
              </>
            )}
          </Tag>
        );
      })}
    </>
  );
}
