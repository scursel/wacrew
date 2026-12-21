# Plano de prontidão para produção

Versão 1 · Base `29934413` · [Auditoria consolidada](auditoria-producao-2026-12-21.md)

## Coordenação

Plano consolidado a partir da auditoria funcional de 2026-12-21 (35 P1) e da revisão independente do Mistral Vibe (`/tmp/wacrew-audit/revisao-independente-task_99aa34513d86.md`, 25 confirmados, 10 contestados/rebaixados). Cada etapa é independente e entrega valor verificável; a ordem minimiza retrabalho. Antes de iniciar a etapa 2, confirmar se a produção alvo roda multi-linha (`DATA_DIR/.linhas.json` no volume de produção). Se multi-linha **não** estiver ativo: a etapa 2 continua válida (corrige código latente) mas vira prioridade menor que as etapas 1 e 3, e seu teste de colisão (item 07) permanece como teste latente sem bloquear o go-live (ver Critério de saída).

**Serialização por arquivo:** itens que editam o mesmo arquivo em etapas diferentes devem rodar sequencialmente ou sob o mesmo worker. Pares com arquivo compartilhado: `src/app/sla-vigia.ts` (11, 20, 23), `src/app/csat.ts` (12, 21), `src/app/agendador.ts` (21, 26), `web/mcp/server.ts` (01, 13, 37), `src/whatsapp/gateway.ts` (17, 27), `src/app/collector.ts` + `src/storage/fileStore.ts` (17, 18), `web/app/api/v1/chats/[slug]/route.ts` (14, 37).

Cada item começa com um teste que falha (dados sintéticos, diretório temporário, integrações simuladas), depois a correção. Não usar dados de cliente, enviar WhatsApp, criar jobs reais, publicar, fazer push ou deploy durante a verificação. Caminhos relativos à raiz do repositório; `web/` para o painel.

## Etapa 1 — Segurança imediata (independente de multi-linha)

- [x] 01. **Restringir caminhos absolutos no MCP.** `web/mcp/server.ts` (`responder_midia` ~1721, `editar_perfil` ~2007): reusar a allowlist existente `ehCaminhoDeMidia`/`PASTAS_DE_MIDIA` (`web/lib/caminho-midia.ts`) e `resolveOutboundMedia` (`web/lib/outbound-media.ts`, que já sobe bytes em modo remoto), em vez de "qualquer caminho dentro de DATA_DIR". `DATA_DIR/api-tokens.json` (`web/lib/api-v1.ts:30`) deve ser **rejeitado** (não é dotfile). Rejeitar `..` após `resolve` e dotfiles. As tools de leitura (`ver_imagem`, `ver_video`, `assistir_video`, `ler_documento`, `transcrever`) já passam por `ensureLocalMedia`/`safeDataPath` (`web/lib/cloud-media.ts:30`, `web/lib/paths.ts:83-96`): incluir um teste de regressão nelas sem ampliar escopo. Testar `/etc/passwd`, `/proc/self/environ`, `DATA_DIR/api-tokens.json`, caminho válido de mídia e traversal.
- [x] 02. **Rate-limit/lockout no login por senha.** `web/app/api/login/route.ts`: contador por login+e-mail/IP em janela deslizante, bloquear com 429 e `Retry-After` após N falhas, manter `timingSafeEqual` e atraso base. Testar força bruta paralela, reset após sucesso e usuário desconhecido.
- [x] 03. **Teto global e IP no código por e-mail.** `web/app/api/login/codigo/route.ts` e `web/lib/equipe/codigo-email.ts`: limitar por IP e global antes do ramo do dono; não invalidar código anterior silenciosamente (manter os dois válidos ou avisar). Testar rajada de requisições de terceiros, esgotamento de cota e múltiplos códigos válidos.
- [x] 04. **Chave do 9router ao trocar URL.** `web/app/api/config/modelos/route.ts` e `web/lib/ia/config.ts`: se `baseUrl` mudar de host e não vier chave nova, limpar a chave salva ou exigir nova; nunca enviar a chave antiga a host novo. Testar troca de host sem chave, com chave nova e mesmo host.
- [x] 05. **Bloquear SSRF no `assistir_video`.** `web/lib/assistir-video.ts`: allowlist de hosts (YouTube, Instagram, TikTok) ou bloqueio de IP privado/loopback/metadata via DNS + validação após redirect; rejeitar URLs locais antes do yt-dlp. Testar `http://127.0.0.1`, `169.254.169.254`, `file://`, host permitido e redirect para IP interno.
- [x] 06. **Copiloto sem exposição indevida (P2):** revisar `web/app/api/atendimento/copiloto/route.ts` e `web/lib/copilot.ts` para limitar `groupMemory`/catálogo ao necessário ao papel; manter `copilotoLiberado` + `exigirChat` + `isCopilotEnabled`. Testar atendente sem flag, chat não liberado e contexto mínimo.

## Etapa 2 — Multi-linha (disciplina de chave)

Regra única: leitura/escrita usa chave completa normalizada (`<linha>--<slug>`) ou irmãos já filtrados por linha; fallback por slug puro só na linha padrão e nunca para cruzar linhas. Gate: teste de colisão do mesmo `dm-<telefone>` e mesmo slug em duas linhas.

- [ ] 07. **Criar teste de colisão multi-linha** cobrindo agendamentos, orçamentos, veículos, SlaVigia, CSAT, MCP (incluindo `marcar_resolvido` via `slugDeChat`), API v1 e webhooks, com colisão de `dm-<telefone>` **e** de slug de grupo; deve falhar antes das correções.
- [x] 08. **Agendamentos:** `web/app/api/atendimento/agendamentos/route.ts` filtrar/gravar por chave completa; remover `|| x.slug === chave`; POST persiste chave completa.
- [x] 09. **Orçamentos:** `web/app/api/atendimento/orcamentos/route.ts` validar `job`/`registro` por chave completa antes de aprovar/dispensar; bloquear quando `registroId` ausente e a chave não autorizar.
- [x] 10. **Veículos:** `web/app/api/atendimento/veiculos/route.ts` usar só `chaveNormalizada` e irmãos da linha; não reintroduzir chave crua em `ids`.
- [x] 11. **SlaVigia:** `src/app/sla-vigia.ts` consultar só `chave` em `muted`/`snoozedUntil`/`resolved`; alinhar com `radar.ts`.
- [x] 12. **CSAT:** `src/app/csat.ts` casar resposta por chave completa (não `slug` puro); janela de 7 dias documentada.
- [x] 13. **MCP leituras e escritas:** `web/mcp/server.ts` `slugDeChat`, `buscar` e setters de triagem (`silenciar_grupo`, `anotar`, `alertar_chat`, `definir_modo`, `etiquetar`, `marcar_resolvido`) usam `linhaDoPedido`/chave completa; `slugDeChat` consulta o config da linha do pedido; fusão de irmãos DM aceita chave composta.
- [x] 14. **API v1:** `web/app/api/v1/chats/route.ts`, `[slug]/route.ts` e `lib/api-v1.ts` expõem/aceitam `linha`/`chave`; `[slug]` resolve chave composta e não dá 404; atualizar `docs/api-v1.md` e OpenAPI.
- [x] 15. **Webhooks por linha:** `src/app/webhooks.ts:32` passa a ler `process.env.WAC_WEBHOOKS_FILE` (hoje fixa `join(dataDir, '.webhooks.json')`; a env não existe), `scripts/supervisor.mjs` injeta `WAC_WEBHOOKS_FILE` em `envsGlobaisDoPainel` e `web/lib/webhooks.ts:24` grava no mesmo caminho; testar entrega em linha secundária.

## Etapa 3 — Integridade de dados e resiliência

- [x] 16. **Lock entre processos nos JSONs compartilhados.** Criar lockfile (ex.: flock via `open` exclusivo + stale TTL) para `groups.config.json`, `.contatos-crm.json`, `.push-subscriptions.json`/`.triage.json` e demais read-modify-write entre coletor e painel (`src/storage/atomic.ts`, `web/lib/json-store.ts`, `src/config/groups.ts`, `web/lib/config.ts`, `src/app/optout.ts`, `web/lib/contatos-crm.ts`, `src/app/web-push.ts`). Testar dois processos concorrentes preservando `watch`, opt-out e inscrições.
- [x] 17. **Dedup de mensagens robusto.** `src/storage/fileStore.ts`: leitura em stream/indexação por grupo, evitação de `readFile().split` e de evicção que reaceita IDs antigos; `src/whatsapp/gateway.ts` dedup por chave composta. Testar arquivo > 50k linhas e reinício.
- [x] 18. **Timeout de mídia fora do lock.** `src/app/collector.ts` + `src/storage/fileStore.ts`: baixar com timeout/abort fora de `serializarArquivo`, salvar depois; `saveAvatar` de grupo com timeout; falha vira pendência/retry em vez de `mediaPath:null` permanente. Testar download pendurado, falha e reenvio.
- [x] 19. **Shutdown gracioso.** `src/index.ts`: rastrear promessas de `collector.handle`, `server.close` com timeout, flush de `AncorasGruposStore`/`StatusStore`/fila, `process.exit` só após prazo. Testar SIGTERM com mensagem em voo.
- [x] 20. **Radar e SlaVigia sobrevivem a exceção.** `src/app/radar.ts`, `src/app/sla-vigia.ts`: reagendar timer em `finally`/catch. Testar tick que lança e tick seguinte.
- [x] 21. **CSAT grava envio após enfileirar.** `src/app/agendador.ts`, `src/app/csat.ts`: mover marcação de envio para depois do aceite na fila ou reverter em `RecusaEnvio`. Testar recusa, retry e sucesso.
- [x] 22. **VAPID corrompido não regenera.** `src/app/web-push.ts`: gerar só em `ENOENT`; JSON inválido loga erro e não sobrescreve. Testar arquivo corrompido.
- [x] 23. **SLA sem duplicar notificação.** `src/app/sla-vigia.ts`: enviar só o nível mais alto; testar primeiro tick ≥100%.
- [x] 24. **Backfill retomável.** `src/app/backfill-grupos.ts`, `backfill-grupos-core.ts`: falha transitória mantém `pendente`; só conclui com resposta vazia real; testar 5 falhas e reconexão.
- [x] 25. **Opt-out nos irmãos LID/telefone.** `src/app/optout.ts`, `web/lib/posvenda.ts`: propagar SAIR para fichas irmãs da mesma linha; testar LID/telefone e linhas distintas.
- [x] 26. **Agendador consistente.** `src/app/agendador.ts` + `src/app/jobs.ts:177,194` (`registrarRecusa`/`jobEsgotado`; `web/lib/jobs.ts` é só o client do painel): validar `executarEm` (hoje `NaN` prende o job), erro transitório com retry/backoff em vez de `falha` em 1 tentativa, teste de job inválido.
- [x] 27. **Echo da própria conta.** `src/whatsapp/gateway.ts`: registrar envio mesmo se socket cair após `sendMessage` (persistir pendente e reconciliar no reconectar). Testar queda após envio.
- [ ] 28. **Retenção, backup e disco.** Definir e implementar retenção de `messages.jsonl`/mídia/transcrições, limpeza de `.tmp` em falha (`src/storage/atomic.ts`, `web/lib/json-store.ts`), métrica/alerta de ENOSPC e rotina de backup do volume `/data`. Definir RPO/RTO mínimos e incluir teste de restauração documentado como aceite (restaurar backup em volume temporário e validar contagem/últimas mensagens). Testar `.tmp` órfão e política de retenção.

## Etapa 4 — Escritório, painel e frontend

- [x] 29. **POST `/api/escritorio/estado`.** Implementar em `web/app/api/escritorio/estado/route.ts` (ou remover controles): vincular/remover contato, ocupar/liberar mesa; conferir auth dono, `res.ok` e feedback de erro nos componentes (`PainelClienteEscritorio.tsx`, `EscritorioView.tsx`). Testar sucesso/falha/404.
- [x] 30. **Salvar layout do Escritório.** `useEditorActions.ts`/`EscritorioView.tsx`: chamar `flushPendingSave` ao fechar/desmontar e `discardEditorSession`/cancelar timer no “Restaurar padrão”. Testar saída antes de 500 ms.
- [x] 31. **Ficha/CRM e perfil.** `web/app/components/caixa/PainelCliente.tsx`: salvar veículo só após leitura válida do contato e enviar apenas campos editados; `web/app/components/AtendimentoSidebar.tsx`: bloquear submit do perfil se a carga falhou; `web/app/(painel)/clientes/MetricasResumo.tsx`: checar `r.ok`/array. Testar falha de leitura e JSON de erro.
- [x] 32. **SSE do painel e Escritório.** `web/app/api/events/route.ts`, `web/lib/sse-stream.ts`: fonte nova com base = tamanho do arquivo (não 0), remover slugs/watch de conversas removidas; `web/app/atendimento/layout.tsx` montar `ProvedorTempoReal`; `escritorio-estado.ts` carregar `links.json`, presencas reais e `event: presence`; corrigir `forceFresh` concorrente e reset de textarea de nota. Testar stream sem duplicação, remoção e duas abas.
- [x] 33. **Timeline e avisos.** `web/app/components/caixa/PainelCliente.tsx` disparar `copiloto:mudou` (`web/app/components/Timeline.tsx:412-428` já escuta); `web/app/(painel)/dashboard/RelatoriosEquipeCard.tsx:34-60` sair do loading em erro; `web/app/components/AtendimentoSidebar.tsx` tratar 401/sessão vencida; `Ignorar sinal` atômico; modal Agenda remove evento 404; `web/app/(painel)/config/NotificacoesCard.tsx` feedback ao desligar push. Testar falhas simuladas.

## Etapa 5 — Automações e API (P2)

- [x] 34. **Kanban/fluxos serializados.** `web/app/api/kanban/route.ts`, `web/lib/kanban.ts`, `web/lib/orcamento-servico.ts`: serializar read-modify-write, preservar posições do Oficina, reconciliação de orçamento não sobrescrever decisão manual, novo orçamento cancela follow-ups anteriores. Testar concorrência e estados finais.
- [x] 35. **Google e pós-venda.** `web/lib/google/calendario.ts` × desconexão: não gravar token após desconectar; `web/app/api/posvenda/route.ts`: ler `veiculoId` correto, deduplicar `preparar`; testar reconexão/desconexão e execução dupla.
- [x] 36. **Latência e controle.** `src/humano/latencia.ts`: `agora` não ignora `segurarEnvios`, `segurarPor_s` respeita teto/fuso; `src/control/server.ts`: exigir token fail-closed nas rotas mutantes (`/reset-session`, `/pair-code`, `/profile/*`; hoje ora só em `127.0.0.1`, `:1226-1227`, sem token — o bind local é atenuante, não solução); `web/app/api/control/[...path]/route.ts`: timeout compatível com `aguardar=true` (hoje 15s). Testar madrugada/domingo e chamada longa.
- [ ] 37. **MCP e v1 restantes.** `web/lib/data-source.ts`: timeout em chamadas locais; `responder_midia`/mídia com limite; v1: validar corpo inteiro antes de PATCH, reação resolver `fromMe`/`participant`, corpo 400 claro, envio v1 com JID corrigido/LID e revisão de texto quando aplicável; OpenAPI 3.1 válido. Testar contrato das rotas.
- [x] 38. **IA e limites.** `web/lib/equipe/classificar-departamento.ts`, `web/lib/estilo/postura.ts`, `web/lib/copilot.ts` (`buildContext`) e `web/app/api/atendimento/copiloto/route.ts`: teto de caracteres e delimitação anti-injeção; `web/lib/documents.ts:43,103`: teto de tamanho (`stat`) antes de `readFile` de PDF/texto plano (`web/lib/transcribe.ts:22,63-64` já tem teto de 25 MB — apenas revisar se é suficiente); cache de sugestão invalidar por hash/conteúdo. Testar prompt adversarial e arquivo grande.

## Etapa 6 — Processo, CI e observabilidade

- [x] 39. **Gate de qualidade no CI.** `.github/workflows/docker.yml`: adicionar job com `npm test`, `npm run typecheck`, `cd web && ./node_modules/.bin/tsc --noEmit` e `npm run check` (biome em `src/`; não há script `lint` — não usar `npm run lint`), antes de publicar imagem; bloquear publish se falhar. Se lint em `web/` for desejado, criar script/config como parte do item.
- [x] 40. **Docker não-root e healthcheck.** `Dockerfile`/`docker-entrypoint.sh`: usuário dedicado com permissões no volume; alinhar `scripts/healthcheck.sh:14-16` (prioriza `WAC_CONTROL_PORT` sobre `CONTROL_PORT`) com o supervisor (`scripts/supervisor.mjs:253`, inverso). Testar boot do container.
- [x] 41. **Cobertura de rotas críticas.** `vitest.config.ts`: incluir `web/app/**`/`web/mcp/**` onde aplicável; testes de contrato para `web/proxy.ts` (lógica de auth), `/api/send`, `/api/cancelar-envio`, `/api/webhooks`, `/api/events`, `/api/equipe`, OAuth Google e v1. Não testes de fonte/regex nem sleeps frágeis.
- [x] 42. **Fila local e infra.** `scripts/supervisor.mjs` já tem lock exclusivo entre supervisores (`.supervisor.lock`, `:334-429`); a lacuna é o coletor manual (`node dist/index.js`) — bloquear segundo coletor via lock/checagem sem supervisor; `scripts/sync-pull.ts:32-37,87-99`: não reescrever `messages.jsonl` concorrente (anexar incremental); uploads grandes em streaming ou teto coerente (`send-media`, `enviar-midia`, `next.config.ts`). Testar processo duplicado e sync concorrente.

## P2 diferidos (registrados, sem item bloqueante)

`/api/busca` relê todos os `messages.jsonl`/transcrições por requisição; `/api/history` entrega 100 em vez dos 200 prometidos; `/api/document` não valida mtime do sidecar; `readStatus` descarta campos de diagnóstico; notas internas sem limite de tamanho; disponibilidade/presença interna do atendimento só em memória; remoção de inscrições Web Push concorrente; `ResolverRespostaManual` perde pendência no restart. Corrigir em backlog normal ou incorporar aos itens vizinhos quando tocarem o mesmo arquivo.

## Rastreabilidade achado → item

#1→08, #2→09, #3→10, #4→11, #5→12, #6→14, #7→13, #8→13, #9→01, #10→02, #11→03, #12→04, #13→05, #14→06, #15→16, #16→17, #17+#26→18, #18→19, #19→28, #20→15, #21→20, #22→22, #23→23, #24→21, #25→24, #27→27, #28→31, #29→31, #30→31, #31→29, #32→30, #33→29+32, #34→39, #35→41; P2→32,33,34,35,36,37,38,40,42.

## Verificação e entrega

Por item: teste focado (falha antes, passa depois) + casos de edge listados. Por etapa: `npm test -- web`, `(cd web && ./node_modules/.bin/tsc --noEmit --incremental false)`, `npm run typecheck`, `npm run check`, `git diff --check`. Testar também módulos externos à web quando alterados. Ao final de cada etapa, registrar arquivos alterados, resultado por item, artigos/testes e pendências. Coordenador confere compatibilidade antes de integrar; nenhuma etapa faz push/deploy.

## Critério de saída (go-live)

Etapas 1, 3, 4 e itens obrigatórios da 6 concluídos com testes verdes; item 39 (CI) ativo; backup/restauração validados. A etapa 2 é **bloqueante para o go-live somente se a produção alvo rodar multi-linha** (confirmado por `DATA_DIR/.linhas.json`); se não rodar, o item 07 permanece como teste latente e a etapa 2 entra no backlog pós-go-live. Etapas 5 e 6 podem seguir em paralelo conforme prioridade de negócio, desde que sem regressão nos gates.
