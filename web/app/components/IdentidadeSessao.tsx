"use client";

import { createContext, type ReactNode, useContext, useEffect, useRef } from "react";
import { enviarTexto } from "./chat/enviar-texto";
import { erroDeEnvio, novoIdEnvio } from "./chat/falhas-envio";
import { useRotas } from "./RotasPainel";

const CHAVE = "wac-identidade-sessao";
const Conta = createContext("");

/** O cookie muda para todas as abas, inclusive as que ficaram só na fila. */
export function IdentidadeSessao({ conta, children }: { conta: string; children: ReactNode }) {
  useEffect(() => {
    let canal: BroadcastChannel | undefined;
    try {
      canal = new BroadcastChannel(CHAVE);
      canal.onmessage = (e) => conferir(e.data);
    } catch { /* canal indisponível neste navegador */ }
    function conferir(valor: unknown) {
      if (typeof valor === "string" && valor !== conta) window.location.reload();
    }
    function mudou(e: StorageEvent) {
      if (e.key === CHAVE) conferir(e.newValue);
    }
    window.addEventListener("storage", mudou);
    try {
      window.localStorage.setItem(CHAVE, conta);
    } catch {
      canal?.postMessage(conta);
    }
    return () => {
      canal?.close();
      window.removeEventListener("storage", mudou);
    };
  }, [conta]);
  return <Conta.Provider value={conta} key={conta}>{children}</Conta.Provider>;
}

/** Os formulários sem fila de falhas mantêm a chave até confirmar ou alterar o pedido. */
export function useEnvioAvulso() {
  const rotas = useRotas();
  const conta = useContext(Conta);
  const tentativa = useRef<{ pedido: string; id: string } | null>(null);
  return async (url: string, body: Record<string, unknown>) => {
    const pedido = JSON.stringify([url, body]);
    if (tentativa.current?.pedido !== pedido) tentativa.current = { pedido, id: novoIdEnvio() };
    try {
      const dados = await enviarTexto(rotas, { url, body }, tentativa.current.id, conta);
      tentativa.current = null;
      return dados;
    } catch (erro) {
      throw new Error(erroDeEnvio(erro));
    }
  };
}
