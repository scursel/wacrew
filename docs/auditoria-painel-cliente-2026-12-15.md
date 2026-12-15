# Auditoria do painel lateral da conversa

15 de dezembro de 2026 · versão local com os ajustes de “Serviço atual” e da lista de conversas.

## Escopo e método

Revisei o PainelCliente e as rotas usadas pelo dono e pela equipe. Executei `npm test -- web` com 1.762 testes aprovados em 198 arquivos. Em uma montagem local dos componentes React no Chrome, simulei a navegação e as respostas das APIs, com dados fictícios. Os testes de navegador foram temporários. Os caminhos abaixo são relativos a `web/`.

Não validei a entrega pelo WhatsApp, o Google Agenda, os provedores de IA, o download real de mídia, as sessões de produção ou a execução futura de lembretes. Nenhum envio ou alteração em cadastro real foi feito.

## Quatro falhas reproduzidas no Chrome

| Prioridade | Como reproduzir | Resultado e correção indicada |
|---|---|---|
| Alta | Na equipe, abrir um cliente com etiqueta e expandir Mídia. | A etiqueta desapareceu. O editor pode salvar uma lista incompleta. Em `app/components/ContextoCard.tsx`, separar o estado carregado da equipe das propriedades iniciais do dono. Bloquear edição durante carga ou erro. |
| Alta | Digitar em Notas e trocar de conversa em menos de 600 ms. | A última alteração não gerou pedido de gravação. A edição com espera normal gravou. Em `app/components/NotesPanel.tsx`, preservar a alteração pendente vinculada à conversa original e evitar que uma leitura atrasada substitua a digitação. |
| Média | Adicionar outro veículo e marcá-lo como principal. | Nos dois perfis a tela enviou dois veículos principais. O servidor preserva a primeira marca. Desmarcar os demais em `app/components/caixa/PainelCliente.tsx` antes de salvar. Ver também `lib/contatos-crm.ts`, função sanitizarVeiculos. |
| Média | Com o histórico recolhido, acionar Resumir no compositor. | Simulei a mudança do contador do compositor. A seção abriu sem solicitar a geração. O botão interno funcionou. Em `app/components/ResumoConversa.tsx`, consumir cada pedido uma vez, inclusive ao montar, sem repetir ao reabrir. |

## Riscos encontrados no código

Estes achados decorrem da leitura dos fluxos. Não há evidência nesta auditoria de acesso indevido, envio indevido ou perda de dados em produção.

| Prioridade | Área | Evidência e critério para correção |
|---|---|---|
| Alta | Pós-venda | Em `lib/contatos-crm.ts`, salvarVeiculosDoContato reconstrói o cadastro sem posVendaOptOutEm. Preservar a opção SAIR ao editar ou remover veículos pela equipe. A exclusão da lista depende desse campo em `lib/posvenda.ts`. |
| Alta | Veículos da equipe | Em `app/api/atendimento/veiculos/route.ts`, a permissão e a busca retiram a linha da chave. Manter a linha completa e restringir a resposta aos dados necessários. Hoje a gravação e a remoção devolvem também o contato CRM com campos como e-mail e notas. |
| Alta | Orçamentos | Em `app/api/atendimento/orcamentos/route.ts`, `lib/orcamento-servico.ts` e `lib/orcamentos.ts`, falta conferir se o registro a atualizar pertence à conversa autorizada. Vincular também o lembrete à linha, à conversa e ao tipo correto antes de decidir. |
| Alta | Ficha CRM | Em `app/components/caixa/PainelCliente.tsx`, FichaCrm exibe erro de leitura mas permite salvar campos vazios sobre dados existentes. Bloquear até carregar e restaurar os valores originais ao cancelar. |
| Média | Orçamento e lembretes | `app/components/BotaoOrcamento.tsx` permite marcar durante carga ou erro. Em `lib/orcamento-servico.ts`, o registro é criado antes da validação do destino e dos dois lembretes. Tratar falha parcial sem duplicar lembretes e distinguir a chave completa do identificador local da linha. |
| Média | Avaliação | Em `lib/equipe/csat-gatilho.ts`, a marca manual pode continuar contando como pendência após aprovação ou recusa em `lib/orcamentos.ts`. Conferir a decisão mais recente e testar conversas de linhas secundárias. |
| Média | Passagem | `app/components/caixa/CardPassagem.tsx` procura a última delegação com texto. Uma nova delegação sem resumo pode deixar uma passagem antiga visível. Usar o evento mais recente antes de verificar o texto e o destinatário. |

## Demais resultados da simulação

- O painel mostrou nove seções para o dono e sete para a equipe com copiloto liberado. A lista de pessoas exibiu o participante e os links de mídia usaram a rota de cada perfil.
- Serviço atual abriu a prévia e inseriu o rascunho no compositor. O agendamento abriu a confirmação para revisão. Nos testes de envio, os dois perfis distinguiram sucesso, fila e erro.
- A marcação simples de orçamento atualizou o contador. O cartão de passagem pôde ser dispensado. Os controles de avaliação solicitaram aprovação ou dispensa nas rotas esperadas.
- O dono conseguiu salvar a ficha no cenário de leitura bem-sucedida, alternar o copiloto e gerar resumo dentro da seção. A equipe conseguiu gerar e inserir um rascunho simulado.

## Ordem recomendada

Primeiro proteger os dados do CRM, as permissões, a opção SAIR e as gravações de notas e etiquetas. Depois corrigir as falhas de seleção e resumo, reconciliar orçamentos e avaliações e revisar a passagem. Incluir testes de regressão para troca rápida de conversa, falhas de carga e duas linhas com contatos de mesmo identificador.
