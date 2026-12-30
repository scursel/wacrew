"use client";

import { useSyncExternalStore } from "react";
import { atalhoDaPaleta } from "@/lib/paleta";

const semAssinatura = () => () => {};
const noNavegador = () => atalhoDaPaleta(navigator.platform || navigator.userAgent);
const noServidor = () => atalhoDaPaleta("");

/** "⌘ K" no Mac e "Ctrl K" no resto. O servidor não sabe o sistema: o valor certo entra depois da hidratação. */
export function useAtalhoDaPaleta(): string {
  return useSyncExternalStore(semAssinatura, noNavegador, noServidor);
}

export function AtalhoPaleta() {
  return useAtalhoDaPaleta();
}
