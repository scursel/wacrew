'use client';

import { useEffect, useState } from 'react';
import { areaZonesParaTema } from '@/lib/escritorio-area-labels';
import type { EscritorioTema } from '@/lib/escritorio-tema-cliente';
import type { OfficeState } from '../office/engine/officeState';
import { TILE_SIZE } from '../office/types';

interface AreaLabelsOverlayProps {
  officeState: OfficeState;
  containerRef: React.RefObject<HTMLDivElement | null>;
  zoom: number;
  panRef: React.RefObject<{ x: number; y: number }>;
  visible?: boolean;
  tema?: EscritorioTema;
}

export function AreaLabelsOverlay({
  officeState,
  containerRef,
  zoom,
  panRef,
  visible = true,
  tema = 'autocenter',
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

        return (
          <div
            key={z.id}
            style={{
              position: 'absolute',
              left: screenX,
              top: screenY,
              transform: 'translate(-50%, -50%)',
              pointerEvents: 'none',
              zIndex: 15,
              background: 'rgba(12, 14, 22, 0.62)',
              border: `1px solid ${z.color}44`,
              borderRadius: 4,
              padding: '1px 7px',
              fontSize: '10px',
              fontWeight: 600,
              letterSpacing: '0.02em',
              color: z.color,
              whiteSpace: 'nowrap',
              backdropFilter: 'blur(2px)',
              userSelect: 'none',
            }}
          >
            {z.label}
          </div>
        );
      })}
    </>
  );
}
