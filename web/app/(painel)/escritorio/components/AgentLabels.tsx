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
}

interface LabelEntry {
  id: number;
  anchorX: number;
  anchorY: number;
  isLeader: boolean;
  isPlayer: boolean;
  isSub: boolean;
  isAttendant: boolean;
  isSelected: boolean;
  isHovered: boolean;
  isUrgente: boolean;
  isTyping: boolean;
  isPulse: boolean;
  dotColor: string;
  rawLabel: string;
  labelText: string;
  subLabel?: string;
  canClick: boolean;
  priority: number;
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
    const isUrgente = meta?.urgente ?? false;
    const isTyping = meta?.digitando ?? false;
    const isPulse = meta?.pulse ?? false;

    // Em telas mobile muito estreitas com muitos personagens, preserva legibilidade
    const isQuietClient =
      !isLeader &&
      !isPlayer &&
      !isAttendant &&
      !isSub &&
      !isSelected &&
      !isHovered &&
      !isUrgente &&
      !isPulse;
    if (isMobile && agents.length > 14 && isQuietClient) {
      continue;
    }

    // No desktop lotado, cliente quieto vira só um pontinho na âncora: 30
    // pílulas de até 132px não cabem nos 800px do mapa. O hover (ou a
    // seleção) tira o cliente dessa condição e a pílula volta a aparecer.
    const isDotOnly = !isMobile && agents.length > 14 && isQuietClient;

    const sittingOffset = ch.state === CharacterState.TYPE ? CHARACTER_SITTING_OFFSET_PX : 0;
    const anchorX = (deviceOffsetX + ch.x * zoom) / dpr;
    const headTopY = (deviceOffsetY + (ch.y + sittingOffset + offsetPuloPx(ch) - 24) * zoom) / dpr;
    const anchorY = headTopY - (isMobile ? 21 : 23);

    // Pula rótulos muito fora da área visível
    if (
      anchorX < -160 ||
      anchorX > rect.width + 160 ||
      anchorY < -80 ||
      anchorY > rect.height + 80
    ) {
      continue;
    }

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
      isMobile && !isSelected && !isHovered && !isLeader && !isPlayer
        ? rawLabel.split(/\s+/).slice(0, 2).join(' ')
        : rawLabel;

    const canClick = !isLeader && !isPlayer && !isAttendant && !isSub && Boolean(onSelectAgent);

    const priority = isSelected
      ? 100
      : isHovered
        ? 95
        : isPlayer
          ? 80
          : isLeader || isAttendant
            ? 70
            : isTyping
              ? 60
              : isUrgente
                ? 50
                : 10;

    entries.push({
      id,
      anchorX,
      anchorY,
      isLeader,
      isPlayer,
      isSub,
      isAttendant,
      isSelected,
      isHovered,
      isUrgente,
      isTyping,
      isPulse,
      dotColor,
      rawLabel,
      labelText,
      subLabel: meta?.subLabel,
      canClick,
      priority,
      isDotOnly,
    });

    // Quietos ocultos não entram no desempilhamento: só quem tem pílula
    // precisa de posição sem sobreposição.
    if (!isDotOnly) {
      layoutItems.push({
        id,
        anchorX,
        anchorY,
        width: estimarLarguraEtiqueta(labelText, isMobile),
        height: pillH,
        priority,
      });
    }
  }

  const positions = resolverPosicoesEtiquetas(layoutItems);

  return (
    <>
      {entries.map((entry) => {
        if (entry.isDotOnly) {
          const dotBg = entry.dotColor === 'transparent' ? '#9ca3af' : entry.dotColor;
          return (
            <div
              key={entry.id}
              role={entry.canClick ? 'button' : undefined}
              tabIndex={entry.canClick ? 0 : undefined}
              aria-label={
                entry.canClick
                  ? `${entry.rawLabel}${entry.subLabel ? `, aguardando ${entry.subLabel}` : ''}`
                  : undefined
              }
              onClick={
                entry.canClick
                  ? (e) => {
                      e.stopPropagation();
                      onSelectAgent?.(entry.id);
                    }
                  : undefined
              }
              onMouseEnter={
                entry.canClick
                  ? () => {
                      officeState.hoveredAgentId = entry.id;
                    }
                  : undefined
              }
              onMouseLeave={
                entry.canClick
                  ? () => {
                      if (officeState.hoveredAgentId === entry.id) {
                        officeState.hoveredAgentId = null;
                      }
                    }
                  : undefined
              }
              onKeyDown={
                entry.canClick
                  ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        e.stopPropagation();
                        onSelectAgent?.(entry.id);
                      }
                    }
                  : undefined
              }
              className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
              style={{
                position: 'absolute',
                left: entry.anchorX,
                top: entry.anchorY,
                transform: 'translate(-50%, -50%)',
                width: 7,
                height: 7,
                borderRadius: '50%',
                background: dotBg,
                boxShadow: '0 0 0 1px rgba(0, 0, 0, 0.4)',
                pointerEvents: entry.canClick ? 'auto' : 'none',
                cursor: entry.canClick ? 'pointer' : 'default',
                zIndex: 40,
              }}
            />
          );
        }

        const pos = positions.get(entry.id) ?? {
          id: entry.id,
          x: entry.anchorX,
          y: entry.anchorY,
          shifted: false,
        };
        const dx = entry.anchorX - pos.x;
        const dy = entry.anchorY + pillH - (pos.y + pillH);
        const showStem = pos.shifted && Math.hypot(dx, dy) > 8 && Math.hypot(dx, dy) < 68;
        const stemLen = showStem ? Math.max(4, Math.round(Math.hypot(dx, dy))) : 0;
        const stemAngle = showStem ? (Math.atan2(dy, dx) * 180) / Math.PI : 0;

        const isRoleBadge = entry.isLeader || entry.isAttendant;

        const bg = entry.isSelected
          ? 'rgba(20, 32, 56, 0.96)'
          : entry.isHovered
            ? 'rgba(22, 26, 40, 0.96)'
            : entry.isPlayer
              ? 'rgba(23, 37, 84, 0.88)'
              : entry.isLeader
                ? 'rgba(54, 34, 12, 0.86)'
                : entry.isAttendant
                  ? 'rgba(18, 28, 42, 0.86)'
                  : entry.isUrgente
                    ? 'rgba(42, 14, 19, 0.88)'
                    : 'rgba(15, 18, 28, 0.82)';

        const border = entry.isSelected
          ? '1.5px solid #60a5fa'
          : entry.isHovered
            ? '1px solid rgba(148, 163, 184, 0.7)'
            : entry.isPlayer
              ? '1px solid rgba(96, 165, 250, 0.65)'
              : entry.isLeader
                ? '1px solid rgba(251, 191, 36, 0.55)'
                : entry.isTyping
                  ? '1px solid rgba(96, 165, 250, 0.6)'
                  : entry.isUrgente
                    ? '1px solid rgba(248, 113, 113, 0.55)'
                    : '1px solid rgba(255, 255, 255, 0.14)';

        const textColor = entry.isLeader
          ? '#fde68a'
          : entry.isPlayer
            ? '#bfdbfe'
            : entry.isUrgente && !entry.isSelected
              ? '#ffe4e6'
              : 'rgba(248, 250, 252, 0.95)';

        return (
          <div
            key={entry.id}
            role={entry.canClick ? 'button' : undefined}
            tabIndex={entry.canClick ? 0 : undefined}
            aria-label={
              entry.canClick
                ? `${entry.rawLabel}${entry.subLabel ? `, aguardando ${entry.subLabel}` : ''}`
                : undefined
            }
            onClick={
              entry.canClick
                ? (e) => {
                    e.stopPropagation();
                    onSelectAgent?.(entry.id);
                  }
                : undefined
            }
            onMouseEnter={
              entry.canClick
                ? () => {
                    officeState.hoveredAgentId = entry.id;
                  }
                : undefined
            }
            onMouseLeave={
              entry.canClick
                ? () => {
                    if (officeState.hoveredAgentId === entry.id) {
                      officeState.hoveredAgentId = null;
                    }
                  }
                : undefined
            }
            onKeyDown={
              entry.canClick
                ? (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      onSelectAgent?.(entry.id);
                    }
                  }
                : undefined
            }
            className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
            style={{
              position: 'absolute',
              left: pos.x,
              top: pos.y,
              transform: 'translateX(-50%)',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              pointerEvents: entry.canClick ? 'auto' : 'none',
              cursor: entry.canClick ? 'pointer' : 'default',
              zIndex: entry.isSelected
                ? 44
                : entry.isHovered
                  ? 43
                  : entry.isPlayer
                    ? 42
                    : entry.isUrgente
                      ? 41
                      : 40,
            }}
          >
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                height: pillH,
                background: bg,
                border,
                borderRadius: 9999,
                padding: isMobile ? '0 6px' : '0 8px',
                whiteSpace: 'nowrap',
                maxWidth: entry.isSelected || entry.isHovered ? 220 : isMobile ? 104 : 132,
                boxShadow: entry.isSelected
                  ? '0 0 0 2px rgba(96, 165, 250, 0.3), 0 3px 10px rgba(0, 0, 0, 0.5)'
                  : entry.isHovered
                    ? '0 3px 10px rgba(0, 0, 0, 0.5)'
                    : '0 2px 5px rgba(0, 0, 0, 0.42)',
                backdropFilter: 'blur(4px)',
                transition: 'transform 120ms ease, box-shadow 120ms ease, border-color 120ms ease',
                transform: entry.isHovered || entry.isSelected ? 'translateY(-1px)' : undefined,
              }}
            >
              {entry.dotColor !== 'transparent' && (
                <span
                  className={entry.isPulse ? 'pixel-agents-pulse' : undefined}
                  style={{
                    width: isMobile ? 5 : 6,
                    height: isMobile ? 5 : 6,
                    borderRadius: '50%',
                    background: entry.dotColor,
                    flexShrink: 0,
                    boxShadow:
                      entry.isUrgente || entry.isTyping
                        ? `0 0 6px ${entry.dotColor}`
                        : undefined,
                  }}
                />
              )}
              <span
                style={{
                  fontSize: isMobile ? '10px' : '11px',
                  fontStyle: entry.isSub ? 'italic' : undefined,
                  fontWeight: isRoleBadge || entry.isPlayer || entry.isSelected ? 700 : 600,
                  fontFamily: 'var(--font-sans), system-ui, sans-serif',
                  color: textColor,
                  letterSpacing: '-0.01em',
                  lineHeight: 1,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {entry.isSelected || entry.isHovered ? entry.rawLabel : entry.labelText}
              </span>
            </div>

            {showStem && (
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: pillH - 1,
                  width: stemLen,
                  height: 1,
                  transformOrigin: '0 50%',
                  transform: `rotate(${stemAngle}deg)`,
                  background: entry.isUrgente
                    ? 'linear-gradient(90deg, rgba(248,113,113,0.55), rgba(248,113,113,0.08))'
                    : 'linear-gradient(90deg, rgba(255,255,255,0.38), rgba(255,255,255,0.05))',
                  pointerEvents: 'none',
                }}
              />
            )}
          </div>
        );
      })}
    </>
  );
}
