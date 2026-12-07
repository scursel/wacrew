'use client';

import { useEffect, useState } from 'react';
import { areaZonesParaTema } from '@/lib/escritorio-area-labels';
import type { EscritorioTema } from '@/lib/escritorio-tema-cliente';
import type { OfficeState } from '../office/engine/officeState';
import { TILE_SIZE } from '../office/types';

export interface ZoneOccupancyBadge {
  total: number;
  waiting: number;
}

interface AreaLabelsOverlayProps {
  officeState: OfficeState;
  containerRef: React.RefObject<HTMLDivElement | null>;
  zoom: number;
  panRef: React.RefObject<{ x: number; y: number }>;
  visible?: boolean;
  tema?: EscritorioTema;
  zoneCounts?: Record<string, ZoneOccupancyBadge>;
}

export function AreaLabelsOverlay({
  officeState,
  containerRef,
  zoom,
  panRef,
  visible = true,
  tema = 'autocenter',
  zoneCounts,
}: AreaLabelsOverlayProps) {
  const zones = areaZonesParaTema(tema);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!visible) return;
    let rafId = 0;
    let lastSig = '';
    let lastCheck = 0;
    const tick = (now: number) => {
      if (now - lastCheck >= 50) {
        lastCheck = now;
        const el = containerRef.current;
        const w = el ? el.clientWidth : 0;
        const h = el ? el.clientHeight : 0;
        const sig = `${Math.round(panRef.current.x)},${Math.round(panRef.current.y)},${w},${h}`;
        if (sig !== lastSig) {
          lastSig = sig;
          setTick((n) => n + 1);
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [visible, containerRef, panRef]);

  if (!visible) return null;
  const el = containerRef.current;
  if (!el) return null;

  const rect = el.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const canvasW = Math.round(rect.width * dpr);
  const canvasH = Math.round(rect.height * dpr);
  const layout = officeState.getLayout();
  const mapW = layout.cols * TILE_SIZE * zoom;
  const mapH = layout.rows * TILE_SIZE * zoom;
  const deviceOffsetX = Math.floor((canvasW - mapW) / 2) + Math.round(panRef.current.x);
  const deviceOffsetY = Math.floor((canvasH - mapH) / 2) + Math.round(panRef.current.y);

  return (
    <>
      {zones.map((z) => {
        const screenX = (deviceOffsetX + z.col * TILE_SIZE * zoom) / dpr;
        const screenY = (deviceOffsetY + z.row * TILE_SIZE * zoom) / dpr;
        const stats = zoneCounts?.[z.id];
        const hasPeople = Boolean(stats && stats.total > 0);
        const hasWaiting = Boolean(stats && stats.waiting > 0);

        return (
          <div
            key={z.id}
            style={{
              position: 'absolute',
              left: screenX,
              top: screenY,
              transform: 'translate(-50%, -50%)',
              pointerEvents: 'none',
              zIndex: 18,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              background: 'rgba(13, 16, 26, 0.78)',
              border: `1px solid ${z.color}48`,
              borderRadius: 6,
              padding: '2px 8px',
              fontSize: '10px',
              fontWeight: 700,
              letterSpacing: '0.03em',
              color: z.color,
              whiteSpace: 'nowrap',
              backdropFilter: 'blur(4px)',
              boxShadow: '0 2px 6px rgba(0, 0, 0, 0.35)',
              userSelect: 'none',
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 5,
                height: 5,
                borderRadius: 9999,
                background: z.color,
                opacity: 0.85,
                flexShrink: 0,
              }}
            />
            <span>{z.label}</span>
            {hasPeople && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  marginLeft: 2,
                  padding: '0 5px',
                  borderRadius: 9999,
                  background: hasWaiting
                    ? 'rgba(239, 68, 68, 0.24)'
                    : 'rgba(255, 255, 255, 0.1)',
                  border: hasWaiting
                    ? '1px solid rgba(248, 113, 113, 0.45)'
                    : '1px solid rgba(255, 255, 255, 0.14)',
                  color: hasWaiting ? '#fecaca' : 'rgba(255, 255, 255, 0.88)',
                  fontFamily: 'var(--font-mono), monospace',
                  fontSize: '9.5px',
                  fontWeight: 700,
                  lineHeight: '14px',
                }}
              >
                {hasWaiting && (
                  <span
                    className="pixel-agents-pulse"
                    style={{
                      width: 4,
                      height: 4,
                      borderRadius: '50%',
                      background: '#ef4444',
                    }}
                  />
                )}
                {stats!.total}
              </span>
            )}
          </div>
        );
      })}
    </>
  );
}
