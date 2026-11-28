import { corpoSalvarLayout, normalizarTemaCliente } from '@/lib/escritorio-tema-cliente';

interface VsCodeMessage {
  type?: string;
  layout?: unknown;
  seats?: unknown;
  tema?: unknown;
  [key: string]: unknown;
}

function enviarLayout(body: unknown): void {
  fetch('/api/escritorio/layout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => {});
}

export const vscode = {
  postMessage(msg: unknown): void {
    if (!msg || typeof msg !== 'object') return;
    const payload = msg as VsCodeMessage;
    const tema = normalizarTemaCliente(payload.tema);
    if (payload.type === 'saveLayout' && payload.layout) {
      enviarLayout(corpoSalvarLayout(tema, { layout: payload.layout, seats: payload.seats }));
    } else if (payload.type === 'saveAgentSeats' && payload.seats) {
      if (tema !== 'saas') return;
      enviarLayout(corpoSalvarLayout('saas', { seats: payload.seats }));
    }
  },
};
