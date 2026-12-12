import type { Comando } from "@/lib/equipe/admin";
import type { UsuarioPublico } from "@/lib/equipe/usuarios";
import type { Departamento } from "@/lib/equipe/departamentos";

export interface DadosEquipe {
  usuarios: UsuarioPublico[];
  departamentos: Departamento[];
  nomeDono: string;
  donoAssinar: boolean;
  /** CSAT na resolução (F7): opt-in do dono e nota de corte do alerta. */
  csatAtivo?: boolean;
  csatNotaBaixaMax?: number;
  /** Quem abriu a tela é o dono (e não uma conta com acesso de administrador). */
  souDono: boolean;
}

/** Roda um comando da tela de equipe; devolve a resposta ou null se falhou (o erro já foi avisado). */
export type RodarComando = (c: Comando) => Promise<{ senhaGerada?: string } | null>;

export type { Comando, Departamento, UsuarioPublico };
