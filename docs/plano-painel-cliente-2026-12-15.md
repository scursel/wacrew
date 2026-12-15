# Correções do painel lateral da conversa

Versão 1 · Base ffb6565 · [Auditoria e evidências](auditoria-painel-cliente-2026-12-15.md)

## Coordenação

Claude Code revisa os onze achados e a viabilidade do plano antes de qualquer implementação. O coordenador só aciona o Cursor com aprovação explícita da versão revisada. Se houver objeções, revisar o plano e solicitar nova decisão. O Cursor implementa e registra evidências de cada etapa.

A aba Orca 809347ef-0467-430e-8eee-5fd981c3613f trabalha no plano v4 de mensagens novas em pendências. Usar worktree filha isolada. Preservar as alterações locais de InboxItem, PainelCliente e SecaoOS na main. Em PainelCliente manter a montagem de SecaoOS com key por slug na integração. Não editar InboxItem, ListaConversas, GroupWorkspace, Timeline, AnelEspera, Contador, caixa-atualizacao, triage, rotas de visto e triagem ou arquivos do plano de pendências. Usar os contratos existentes de leitura e gravação de notas e etiquetas. Se surgir dependência de escrita em arquivo compartilhado, comunicar ao coordenador antes de editar. Comparar os caminhos alterados e os trechos de PainelCliente novamente antes de integrar.

## Sequência e critérios de aceite

Cada item começa com uma reprodução ou teste que falhe. Usar dados sintéticos, diretório temporário e integrações simuladas. Caminhos relativos a web/. Revisar achados estáticos contra a implementação antes de alterar comportamento.

### 1. Proteger os dados e as permissões

- [ ] 01. Em lib/contatos-crm.ts preservar posVendaOptOutEm e os demais campos não relacionados na gravação atômica dos veículos. Testar inclusão, edição e remoção do último veículo. O cliente que escolheu SAIR continua fora do pós-venda.
- [ ] 02. Em app/api/atendimento/veiculos validar a chave completa em todas as operações. Restringir a resolução de contatos e irmãos à linha permitida, incluindo o carregamento inicial em lib/painel-cliente.ts. Retornar à equipe apenas dados necessários ao painel. Testar duas linhas, mesmo identificador local, acesso autorizado e negado e ausência de campos privados na resposta.
- [ ] 03. Em app/api/atendimento/orcamentos e lib/orcamento-servico.ts, lib/orcamentos.ts vincular a transição à conversa autorizada no momento da escrita. Conferir a chave, o tipo e a associação dos lembretes antes de aprovar ou dispensar. Cobrir registros válidos, divergências e dados legados sem ampliar acesso. Rejeição não altera estado nem aciona lembrete.

### 2. Prevenir perda de alterações

- [ ] 04. Em app/components/ContextoCard.tsx e Etiqueta.tsx separar a carga da equipe das propriedades do dono. Habilitar edição após leitura válida, serializar gravações, atualizar o painel após confirmação e reverter falhas. Testar expansão de Mídia, nova renderização, falha e troca de conversa.
- [ ] 05. Em app/components/NotesPanel.tsx manter o salvamento após pausa e despachar a alteração pendente ao trocar ou desmontar, sempre para o slug original. Evitar leitura atrasada e gravações fora de ordem. Preservar o rascunho em caso de erro e indicar falha. Testar troca antes de 600 ms, retorno ao chat, edição rápida e erro de rede.
- [ ] 06. Em FichaCrm de app/components/caixa/PainelCliente.tsx distinguir carga, ausência confirmada e falha. Permitir nova tentativa, bloquear gravação sem leitura válida, restaurar valores ao cancelar. Testar cadastro novo e existente, erro e salvamento sem perda de campos.

### 3. Corrigir os fluxos visuais

- [ ] 07. Em SecaoVeiculos de PainelCliente.tsx normalizar a seleção antes de enviar. Ao marcar o segundo veículo, só ele fica principal, inclusive após recarregar, nos dois perfis. Verificar remoção e lista vazia.
- [ ] 08. Em PainelCliente e ResumoConversa.tsx consumir cada pedido do compositor uma única vez, inclusive ao abrir histórico recolhido. Reabrir sem novo pedido não gera chamada. Proteger o resultado contra leitura atrasada e troca de chat.
- [ ] 09. Em CardPassagem.tsx considerar a última delegação antes de avaliar texto, destinatário e dispensa. Testar delegação posterior sem texto, mudança de destinatário e nova passagem após dispensa.

### 4. Reconciliar orçamento e avaliação

- [ ] 10. Em BotaoOrcamento.tsx e lib/orcamento-servico.ts bloquear ações durante carga ou erro. Validar destino antes de registrar. Tratar criação parcial dos lembretes de 24 e 48 horas com recuperação sem duplicatas. Manter a chave completa e o identificador local adequado ao coletor. Testar falha no segundo lembrete, retomada, resposta do cliente e estados finais. Não anunciar cancelamento sem confirmação.
- [ ] 11. Em lib/equipe/csat-gatilho.ts distinguir marca manual pendente da marca já coberta por um registro encerrado. Respeitar marca posterior, linha, consentimento, regras de elegibilidade e deduplicação. Testar aprovado, recusado, pendente e segunda linha. Simular criação e decisão do pedido de avaliação.

## Verificação e entrega

Executar testes focados por etapa, depois `npm test -- web`, `(cd web && ./node_modules/.bin/tsc --noEmit --incremental false)` e `git diff --check`. Testar também módulos externos à web se alterados. No Chrome, repetir os quatro casos da auditoria e verificar os dois perfis, painel fixo e sobreposto, rascunho e confirmação de Serviço atual com rede simulada. Não usar dados de cliente, enviar WhatsApp, criar jobs reais, publicar, fazer push ou deploy. Entregar relação de arquivos, resultado por item, testes e pendências. Coordenador confere a compatibilidade com as mudanças locais antes de qualquer integração.
