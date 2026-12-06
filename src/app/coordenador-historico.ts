/** Exclusão por chat entre pedidos de histórico e suas respostas assíncronas. */
export class CoordenadorHistorico {
  private readonly filas = new Map<string, Promise<void>>();

  async executar<T>(
    jid: string,
    fn: () => Promise<T>,
    esperaDepois?: (resultado: T) => number,
  ): Promise<T> {
    const anterior = this.filas.get(jid) ?? Promise.resolve();
    let liberar!: () => void;
    const atual = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    this.filas.set(jid, atual);
    await anterior;
    const concluir = () => {
      if (this.filas.get(jid) === atual) this.filas.delete(jid);
      liberar();
    };
    try {
      const resultado = await fn();
      const espera = esperaDepois?.(resultado) ?? 0;
      if (espera > 0) {
        const timer = setTimeout(concluir, espera);
        timer.unref?.();
      } else concluir();
      return resultado;
    } catch (err) {
      concluir();
      throw err;
    }
  }
}
