# Auditoria funcional para produção — 2026-12-21

Base `29934413` · Revisão independente: Mistral Vibe (`task_99aa34513d86`, somente leitura).
Baseline verde: `npm test` (265 arquivos, 2268 testes), `npm run typecheck`, `cd web && npx tsc --noEmit`.

Escopo: auditoria paralela de todo o programa (coletor/WhatsApp, envio humanizado, automações, storage/infra, auth/RBAC nas 124 rotas, API v1/MCP, painel do dono, atendimento, CRM/agenda, IA/estilo/voz, frontend, escritório/config/dashboard, cobertura de testes). 35 achados P1 levantados; a revisão independente confirmou 25 com `arquivo:linha` (26 linhas na tabela: #26 duplicado de #17), rebateu 1 falso positivo (#14) e rebaixou 9 (severidade inflada/citações imprecisas). Parecer sobre o plano aprovado com ajustes (aplicados).

**Condição de implantação:** nesta máquina não existe `data/.linhas.json` (multi-linha inativo localmente). Os achados multi-linha são latentes aqui e críticos se a produção alvo rodar 2+ linhas.

## P1 confirmados

| # | Achado | Evidência |
|---|---|---|
| 1 | Agendamentos da equipe vazam entre linhas | `web/app/api/atendimento/agendamentos/route.ts:23-27` (`x.chave === chave \|\| x.slug === chave`), POST grava slug puro (`:49`) |
| 2 | Follow-up de orçamento pode cruzar linha | `web/app/api/atendimento/orcamentos/route.ts:83-91` (abre quando `registroId` ausente) |
| 4 | SlaVigia vaza mute/snooze/resolved | `src/app/sla-vigia.ts:205-216`; contradiz `src/app/radar.ts:136-138` |
| 5 | CSAT atribui resposta à linha errada | `src/app/csat.ts:211-216`; `.csat-envios.jsonl` global, janela 7 dias (`:46`) |
| 6 | API v1 multi-linha | `web/app/api/v1/chats/route.ts:27,36-49`; `[slug]/route.ts:48`. `jidDoSlug` é ciente de linha (`web/lib/api-v1.ts:356-367`) |
| 7 | MCP ignora `linha` nas leituras | `web/mcp/server.ts:297-299,737`; chave composta funciona na leitura e envio usa `linhaDoPedido` (`:1137`) |
| 8 | MCP grava triagem na linha errada | `web/mcp/server.ts:2075,2097,2141,2180-2182,2278`; `chaveDe` cai na padrão (`web/lib/triage.ts:148-150`) |
| 9 | MCP lê/exfiltra arquivo absoluto arbitrário | `web/mcp/server.ts:1721-1725` (`responder_midia`, só `bloquearDotfile`); **`editar_perfil` (`:2007`) sem proteção nenhuma** |
| 10 | Login por senha sem rate-limit/lockout | `web/app/api/login/route.ts:14,80-82`; `pedidoDoProprioSite` aceita requests sem header (`web/lib/equipe/login-externo.ts:31-36`) |
| 11 | Código por e-mail sem teto global/IP; novo código invalida o anterior | `web/app/api/login/codigo/route.ts:32-34`; `web/lib/equipe/codigo-email.ts:15-18,67-95` |
| 15 | JSONs compartilhados sem lock entre processos | `src/storage/atomic.ts:17-30`; `web/lib/json-store.ts:18-29`; `src/config/groups.ts:50-67` vs `web/lib/config.ts:68-77`; `src/app/optout.ts:24-57` vs `web/lib/contatos-crm.ts:177-188`; `src/app/web-push.ts:114-125` |
| 16 | Dedup perde IDs > 50k e lê jsonl inteiro | `src/storage/fileStore.ts:24,94-131,191-194`; `src/whatsapp/gateway.ts:793-800` |
| 17 | Download de mídia sem timeout dentro do lock | `src/app/collector.ts:338-361`; `src/storage/fileStore.ts:166-179`; avatar de grupo sem timeout (`collector.ts:304-316`) |
| 18 | Shutdown descarta trabalho em voo | `src/index.ts:449-483` |
| 19 | Disco sem retenção/backup; `.tmp` órfãos | `src/storage/fileStore.ts:27-31`; `src/storage/atomic.ts:10-15`; `web/lib/json-store.ts:10-16` |
| 20 | Webhooks nunca disparam em linha secundária | `src/app/webhooks.ts:32`; `scripts/supervisor.mjs:63-72`; `web/lib/webhooks.ts:24` |
| 21 | Radar e SlaVigia param para sempre após exceção | `src/app/radar.ts:80-116`; `src/app/sla-vigia.ts:100-105,185-193` |
| 22 | VAPID corrompido regenera silenciosamente | `src/app/web-push.ts:56-84` |
| 24 | CSAT grava enviado antes de enfileirar | `src/app/agendador.ts:78-102`; `src/app/csat.ts:163-190` (janela 7 dias) |
| 25 | Backfill desiste após 5 falhas transitórias | `src/app/backfill-grupos.ts:266-278`; `src/app/backfill-grupos-core.ts:79-90,109-114` |
| 26 | Falha de mídia sem retry/pendência (fundir com #17) | `src/app/collector.ts:358-362` |
| 27 | Echo da própria conta perdido se socket cair | `src/whatsapp/gateway.ts:773-787` |
| 31 | POST `/api/escritorio/estado` inexistente | `web/app/api/escritorio/estado/route.ts:7-19` só GET; `PainelClienteEscritorio.tsx:149-161,174-185`; `EscritorioView.tsx:244-248` |
| 32 | Editor de layout perde edição / reset desfeito | `useEditorActions.ts:377,397,675-677` sem chamadores; `EscritorioView.tsx:849-864` |
| 33 | Mutações do Escritório ignoram `res.ok` + cache stale; refresh concorrente | `PainelClienteEscritorio.tsx:149-161`; `web/lib/escritorio-estado.ts:839-853`; `forceFresh` `:856-862` |
| 34 | CI só publica Docker (sem gate de testes/lint) | `.github/workflows/docker.yml`; `Dockerfile:28` roda build/typecheck |

## P1 rebaixados / corrigidos pela revisão independente

| # | Status | Detalhe |
|---|---|---|
| 3 | P3 | Chave crua em `ids` difere só por caixa/espaço; escrita usa `chaveNormalizada` (`veiculos/route.ts:50,54-62,82-84`) |
| 12 | P2 | Troca de `baseUrl` preserva chave (`ia/config.ts:90-106`), mas dono-only e `validarUrl9router` bloqueia metadata/link-local/4310 (`ia/url.ts:51-72`) |
| 13 | P2 | SSRF `assistir_video` confirmado (`assistir-video.ts:106-121,195-204`), só alcançável via MCP/prompt injection |
| 14 | P2/P3 | Copiloto exige `copilotoLiberado` + `exigirChat` + `isCopilotEnabled`; `sharedMemory=""` (`copilot.ts:85`); catálogo filtrado por relevância. Ressalva: `groupMemory`/catálogo ainda vão ao prompt |
| 23 | P3 | SLA notifica "estourada" duas vezes (`sla-vigia.ts:162-186`) |
| 28 | P2 | Salvar veículo sobrescreve CRM se leitura falhar (`PainelCliente.tsx:756-765`; `contatos-crm.ts:129-134`) |
| 29 | P3 | Perfil já mostra aviso em falha (`AtendimentoSidebar.tsx:218-222`); resta bloquear submit sem carga válida |
| 30 | P3 | `MetricasResumo` quebra em JSON de erro (`MetricasResumo.tsx:47-68`) |
| 35 | P2 | `proxy` tem teste de matcher (`rotas-publicas.test.ts`); falta testar lógica de auth e rotas `web/app/**` (`vitest.config.ts:14`) |

## P2 relevantes

- SSE `?todos=1`: fonte nova com base 0 e slugs removidos não saem (`web/app/api/events/route.ts:114-141`; `web/lib/sse-stream.ts:319-340`).
- Área da equipe sem SSE (`web/app/atendimento/layout.tsx` não monta `ProvedorTempoReal`).
- Toggle Copiloto não avisa Timeline (`PainelCliente.tsx:154-174`; `Timeline.tsx:412-428`).
- Relatórios da equipe em loading infinito em erro (`RelatoriosEquipeCard.tsx:34-60`).
- Escritório: `links.json` nunca carregado (`escritorio-estado.ts:789,815`), presenças `{}` fixo (`:739,893`), contadores misturam base.
- Kanban read-modify-write sem serialização (`web/app/api/kanban/route.ts:37-74`); Oficina descarta posições (`web/lib/kanban.ts:49-58`).
- Reconciliação de orçamento sobrescreve decisão manual (`orcamento-servico.ts:134-146`); novo orçamento não cancela follow-ups (`:190-217`).
- Pós-venda: `veiculoIds` vs `veiculoId` (`web/app/api/posvenda/route.ts:26-32,65`), `preparar` duplica jobs (`:42-67`), opt-out não alcança irmãos (`src/app/optout.ts:45,72-75`).
- Google: desconexão revertida por renovação em voo (`web/lib/google/calendario.ts:49-76`).
- Agendador: `executarEm` inválido preso (`src/app/agendador.ts:60-61`); erro transitório vira falha definitiva (`:94-121`).
- Latência: `agora` ignora `segurarEnvios` (`src/humano/latencia.ts:167-175`); `segurarPor_s` truncado por `tetoChat` (`:211`).
- Control server local mutante sem auth (`src/control/server.ts:383-395,570-584,1183-1210`); proxy corta `aguardar=true` em 15s (`web/app/api/control/[...path]/route.ts:103-110`).
- MCP sem timeout local (`web/lib/data-source.ts:277-409`); v1 PATCH muta antes de validar (`v1/chats/[slug]/route.ts:72-91`), reaction sem `fromMe`/`participant`, OpenAPI inválido, envio sem revisão/JID corrigido; PATCH v1.
- IA: prompts sem teto/delimitação anti-injeção (`classificar-departamento.ts:315`, `postura.ts:129-136`, `copiloto/route.ts:50-58`); PDF/texto plano em `web/lib/documents.ts:43,103` leem arquivo inteiro em RAM sem teto (`web/lib/transcribe.ts:22,63-64` já tem teto de 25 MB).
- Frontend/atendimento: `AtendimentoSidebar` sem tratar 401; `Ignorar sinal` não atômico; Agenda modal obsoleto/404; `NotificacoesCard` sem feedback ao desligar push; disponibilidade/presença só em memória; notas sem limite; envio de mídia com timeout 15s para 64MB.
- Painel: `/api/send-media-json` sem teto antes de temp; `/api/busca` relê tudo por requisição; `/api/history` corta 100 vs 200; `/api/document` não valida mtime; `readStatus` descarta campos.
- Infra: supervisor lock não bloqueia segundo coletor manual; `sync-pull` reescreve `messages.jsonl` concorrente; Docker root; uploads 64MB em RAM.

## Pontos verificados e OK

- `web/proxy.ts` nega por padrão para não-dono; rotas `/api/atendimento/**` revalidam sessão/chat; API v1 exige Bearer+escopo; proxy `/api/control` fail-closed sem `CONTROL_TOKEN`.
- Path traversal bloqueado por `ehCaminhoDeMidia`/`safeDataPath`/`segmentoValido` nas rotas de mídia/sync/v1.
- Fila humanizada: persistência atômica, abort entre balões, trava de balão repetido 30min, `safe-url` com bloqueio de IP privado via DNS e redirects.
- Revisão de texto: bloqueios resistem a `ignorarScore`; postura falha sem bloquear envio; sem fallback silencioso para OpenRouter.
- Correções da auditoria de 2026-12-15 presentes (posVendaOptOutEm, veículos sem CRM, chaveAutorizada, FichaCrm travada, CSAT decisão mais recente, CardPassagem última delegação).

## Veredito

Não pronto para go-live irrestrito. Obrigatório: (1) fechar leitura de arquivo arbitrário no MCP; (2) rate-limit/lockout no login e teto global/IP no código por e-mail; (3) se multi-linha estiver ativo, corrigir disciplina de chave em todos os pontos + teste de colisão; (4) CSAT após enfileirar, Radar/SlaVigia rearmando em `finally`; (5) lock entre processos nos JSONs compartilhados; (6) POST do Escritório. O restante segue em ritmo normal conforme o plano.

---

## Execução do plano (2026-12-21)

Os 42 itens do plano foram implementados em commits sequenciais na `main` (baseline `7bcb3792` → `6b88665b`). Gate final: `npm test` 305 arquivos / 2520 testes verdes; `npm run typecheck` e `tsc --noEmit` do `web/` verdes; `npm run check` (biome) verde; `git diff --check` limpo.

Revisão independente final apontou e foi corrigido na rodada final:
- control server mutante agora fail-closed sem `CONTROL_TOKEN` (e o compose exige a env);
- PATCH v1 valida `resolvedAt` como data ISO antes de mutar;
- `sync-pull` usa o mesmo lock do coletor ao anexar `messages.jsonl`;
- `salvarConfigAssentos` do Escritório serializado entre processos (lock de JSON).

Pendências conhecidas para o go-live (não bloqueiam o gate de código, exigem ação operacional):
- validar boot da imagem Docker não-root em staging (item 40) — `gosu`/permissão do volume `/data`, tailscaled;
- exercitar callback OAuth Google de sucesso em staging (item 41);
- definir `WAC_RETENCAO_DIAS > 0` e agendar backup do volume (item 28 — retenção desligada por padrão; alerta de disco é no boot);
- uploads de mídia até 64 MB ainda bufferizados em RAM (item 42 parcial);
- validar `CONTROL_TOKEN` no `.env` de produção (o compose agora exige).

---

## Revisão independente do Claude (2026-12-22) e correções

O Claude revisou a entrega em sessão persistente no Orca (worktree `auditoria-claude`). Veredito: a maior parte das correções é real, mas 3 P1, 7 P2 e 4 P3 passaram pelos gates. Todos foram corrigidos em `d956eccb`, `851fe181` e `ca6...` (flake do anti-flood):

| Item | Correção |
|---|---|
| P1-1 mídia pendente só em memória | Registro gravado na hora com `mediaPendente` durável; download bem-sucedido anexa `media.jsonl` (overlay por id lido em `readGroupMessages`); reinício não perde a mensagem (`collector.midia.test.ts`, `data-midia-overlay.test.ts`). **Limitação:** o registro/legenda sobrevivem a reinício; o arquivo só se resolve com reentrega do WhatsApp; sem reinício desiste após 5 tentativas de 30s; varredura pós-boot é pendência |
| P1-2 retenção sem lock e só jsonl | `aplicarRetencaoJsonl` sob `serializarArquivo(groupDir)`; `podarMidiaPorIdade` cobre mídia e `transcripts/`; teste de 200 appends concorrentes sem perda |
| P1-3 shutdown saía sem flush | `pararAsync` (fila) antes de fechar; orçamento por fase com reserva de 35% para flush; `flush` sempre executa (testes de servidor travado e parar rejeitando) |
| P2-1 slug composto no agendamento quebrava lembrete | `agendamento` grava `chave` completa e `slug` puro; testes de colisão ajustados |
| P2-2 lock same-PID / corrida de retomada | `donoVivo(pid próprio)=true`; TTL configurável (`WAC_LOCK_TTL_MS`); restauração se o descarte não era o obsoleto; heartbeat de renovação |
| P2-3 timeout 15s em mídia MCP | `timeoutEnvioMidiaMs` (30s + 1s/MB, até 5min) e erro orientando conferir o chat antes de reenviar; rotas do painel 60s |
| P2-4 CI não barra Coolify | Documentado no README/compose: `build: .` não passa pelo gate; pinar imagem GHCR por sha |
| P2-5 backup não cobre `/data` | `BACKUP_ROOT` no script (inclui `auth/`, `groups.config.json`), exclusões seguras, teste de restauração |
| P2-6 backfill infinito bloqueando fila | Retry fora da fila com `setTimeout`/backoff e `stop` cancelando timers; teste A falha/B sucede |
| P2-7 (P3) `resolvedAt: ""` no v1 | Aceito (reabre); ISO só para não vazio; doc atualizado |
| P3 groups.sync, agendador pós-fila, agenda dono | `sync` preserva entradas fora da recarga; agendador não reenvia após aceite; filtro por chave composta sem fallback cruzando linhas |
| v1 sem revisão de texto | Documentado: v1 é API de integrador, não aplica bloqueios de estilo da equipe |

Gate após as correções: `npm test` 306 arquivos / 2538 testes verdes; `typecheck` root/web verdes; `biome check src` verde; `git diff --check` limpo.

---

## Auditoria adversarial das correções (2026-12-22)

3 revisores independentes atacaram os commits `d956eccb`/`851fe181`/`6a66e989` (diff `84b3ba66..HEAD`). Acharam 2 P1 e 7 P2 novos; tudo corrigido em `f2f122d1`.

| Severidade | Achado | Correção |
|---|---|---|
| P1 | Reentrega de id pendente com download OK descartava a mídia (`saveRecord=false` retornava antes do overlay) | `gravarRegistro` grava `saveMediaPath` quando o registro já existia |
| P1 | SSE emitia `event: media` mas `TempoRealProvider`/`Timeline` não escutavam | `"media"` no tipo e nos listeners SSE; Timeline organiza poll |
| P2 | `readGroupRecords` (inbox/clientes/métricas/busca) não aplicava overlay | Aplica `readMediaOverlays` sem mutar o cache |
| P2 | `mediaPendente` vazava em mensagem apagada; `??` incoerente | `midiaPendente` exige `!deleted`; overlay vence `mediaPath` |
| P2 | Transcrição de irmão DM no slug errado | `transcriptPathFor` usa o slug do próprio `mediaPath` quando tem 3 segmentos |
| P2 | Lock same-PID + PID reutilizado segurava 20s; retomada podia apagar lock fresco; testes passavam pela fila | `inicio` do `/proc/<pid>/stat` no lockfile; `conferirPosse`/`perdeu`; testes com 2 processos reais e ready-file |
| P2 | Shutdown não aguardava execução em voo da fila; supervisor SIGKILL aos 10s sem margem; throws pulavam flush | `fila.parar()` aguarda `execucoes`+gravação; orçamento maior para `pararAsync`; supervisor 15s; try/catch nas fases |
| P2 | Retenção deixava sidecars/`media.jsonl` órfãos | `compactarOverlayMidia` + `podarSidecarJsonl` sob o lock |
| P1/P2 | Agendador: falha de gravação de `enviada` + restart reenviava; CRM cross-line; GET dono misturava linhas; `groups.sync` ressuscitava removido; `resolvedAt` aceitava data não-ISO | `enviando` órfão vira `falha` terminal; CRM só pela chave; GET normaliza chave; disco é fonte no sync; regex ISO estrita |

Gate final: `npm test` **307 arquivos / 2557 testes** verdes; `typecheck` root/web; `biome check src`; `git diff --check` limpo.

---

## Segunda rodada de auditoria (2026-12-22) — P2/P3

Achados novos da auditoria independente da rodada 2, corrigidos nesta árvore:

| Severidade | Achado | Correção |
|---|---|---|
| P2 | Compose sem `stop_grace_period` (default 10s) matava o supervisor (shutdown 15s) antes do flush | `stop_grace_period: 20s` no serviço `wacrew` (o STOP do Compose dá 20s; o supervisor interno segue com 15s) |
| P2 | Mídia pendente sobrevive ao reinício só como registro/legenda; o arquivo não é baixado retroativamente e a varredura pós-boot é pendência | **Limitação documentada:** o registro/legenda sobrevivem a reinício; o arquivo só se resolve com reentrega do WhatsApp; sem reinício desiste após 5 tentativas de 30s; varredura pós-boot é pendência |
| P2 | Jobs marcados como `falha` no `carregar()` (`enviando` → `falha`, `estado_incerto_apos_reinicio`) não logavam nem chamavam `aoFalhar` (janela de ausência ficava consumida) | `JobsStore.carregar()` loga cada job marcado (jobId, tipo, slug) e chama o callback opcional `aoFalhar`; `src/index.ts` liga `aoFalhar: (job) => ausencia.aoFalhar(job)`; `?estado=falha` na rota de jobs continua listando falhas para o operador |
| P3 | Falso "lock perdido" em `src/storage/atomic.ts`: `heartbeat` renovava fire-and-forget e `liberar()` podia rodar antes da renovação em voo | Renovação encadeada em `renovando`; `finally` aguarda a renovação pendente antes de `liberar()`; teste com TTL baixo sem falso positivo |
| P3 | `poll-votes.jsonl` ficou fora da poda de sidecars | Incluído em `aplicarRetencaoNoDataDir` |
| P3 | Retenção no Mac: `compactarOverlayMidia` descarta overlays sem arquivo local (sync nuvem→Mac baixa mídia sob demanda) | Aviso adicionado em comentário de `aplicarRetencaoNoDataDir` e no `.env.example`: não ligar `WAC_RETENCAO_DIAS` no Mac (lógica inalterada) |

---

## Rodada 2 do Claude (2026-12-22) — correções aplicadas

Parecer do Claude (sessão `auditoria-claude-2`, veredito "ainda não pronto", 2 P1 + 3 P2 + 4 P3). Tudo corrigido em `e6d3aa71`:

| Severidade | Achado | Correção |
|---|---|---|
| P1-A | `backup-data.sh` abortava (`set -e`) com `tar` exit 1 quando `messages.jsonl` mudava durante a cópia; deixava `.tmp` órfão | `--warning=no-file-changed`, aceita 0/1 (avisa no stderr), falha >1, `trap` limpa o parcial, rotação remove `.backup-*.tar.gz.tmp`; teste com `appendFile` concorrente |
| P1-B | `parar()` não aguardava `tick()`: ticket podia ser entregue depois do shutdown | `ticks` rastreados, `parar()` aguarda ticks → execuções → persistir; recheck de `parado` em cada `await` do `tick`; teste com `marcarLido` pendente |
| P2-A | `stop_grace_period` ausente (default Compose 10s < supervisor 15s) | `stop_grace_period: 20s` no compose + comentário |
| P2-B | Mídia pendente só se recupera por reentrega (não há varredura no boot) | Documentado explicitamente; varredura pós-boot ficou como pendência |
| P2-C | `enviando`→`falha` silencioso no `carregar()` | `logger.warn` por job + callback `aoFalhar` no `JobsStore` (wired a `ausencia.aoFalhar` no index, liberando a janela) + testes |
| Regressão P2 | `groups.sync` sem arquivo em disco zerava `watch` e trocava slug | `existing = (temArquivo ? emDisco : this.entries).get(id)`; teste com arquivo apagado |
| P3 | Falso "lock perdido" com TTL curto (heartbeat fire-and-forget) | Renovação encadeada e aguardada antes de `liberar()`; teste com TTL 30ms × 150 |
| P3 | `poll-votes.jsonl` fora da poda | Incluído na retenção |
| P3 | Retenção no Mac descarta overlay de mídia sob demanda | Aviso no `.env.example` e comentário (não ligar `WAC_RETENCAO_DIAS` no Mac) |

Gate após as correções: `npm test` 307 arquivos / **2562 testes**; `typecheck` root/web; `biome check src` (0 erros); `git diff --check`.
