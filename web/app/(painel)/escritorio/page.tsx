import type { Metadata } from 'next';
import { obterEstadoEscritorioImediato } from '@/lib/escritorio-estado';
import { EscritorioView } from './EscritorioView';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Escritório' };

export default function EscritorioPage() {
  const estado = obterEstadoEscritorioImediato();

  return (
    <EscritorioView
      clientesIniciais={estado.clientes}
      clientesAutocenterIniciais={estado.clientesAutocenter}
      presencasIniciais={estado.presencas}
      autonomoInicial={estado.autonomo}
      notasIniciais={estado.notas}
    />
  );
}
