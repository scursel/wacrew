# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Operador (dono/gerente):** gestor de um autocenter que atende clientes pelo WhatsApp da empresa. Usa o painel no computador e no celular para acompanhar filas, orçamentos, departamentos, agenda e desempenho da equipe.
- **Atendentes (equipe):** colaboradores (Recepção, Vendas, Financeiro, Oficina) com login próprio em `/atendimento`. Enxergam as conversas da central, assumem/delegam atendimentos, assinam mensagens com o próprio nome e usam respostas prontas e notas internas.
- **Agente de IA:** classifica departamentos automaticamente, gera resumos/sugestões (quando liberado) e no futuro poderá responder clientes com entrega humanizada.

## Product Purpose

Centralizar o atendimento de WhatsApp do autocenter num painel multi-atendente: mostrar quem espera resposta e há quanto tempo, organizar por departamentos e responsáveis, rastrear orçamentos enviados (texto/PDF/foto) e garantir que nenhum cliente fique sem retorno.

## Capabilities and Constraints

- Next.js 16 (App Router) + React 19 + Tailwind; tema claro e escuro; PWA instalável com Web Push; interface em pt-BR.
- Telas: Hoje (`/`), Caixa (`/inbox`), Atendimento da equipe (`/atendimento`), Clientes (tabela e Kanban com orçamentos e CRM), Painel (`/dashboard` com métricas de atendimento e equipe), Agenda Google (`/agenda`), Escritório 2D tema Autocenter (`/escritorio`), Equipe & Departamentos (`/equipe`), Nova conversa (`/novo`), Configurações (`/config`).
- Coletor Baileys 24/7 + transcrição de áudio na nuvem + anti-flood + motor de envio humanizado (`src/humano/`).

## Product Principles

1. O que precisa de resposta aparece primeiro, com tempo de espera visível.
2. Quem fez o quê nunca é ambíguo (cliente, operador, atendente, IA).
3. Densidade com calma: muita informação, pouco ruído, tudo operável pelo teclado.
4. O operador decide: a IA auxilia e classifica no ritmo da operação, nunca por cima da equipe.
