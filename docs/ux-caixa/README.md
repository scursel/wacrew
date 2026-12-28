# WACrew · Filtros e menus da Caixa

[Caixa integrada](caixa-integrada.png) · [Filtros](filtros-integrados.png) · [Celular](filtros-celular.png) · [Menu de conversa](menu-conversa-integrado.png) · [Menu de mensagem](menu-mensagem-integrado.png)

## Plano executado

1. **Começar em Todas.** Abaixo da busca ficam **Todas**, **Fila**, **Esperando**, **Não lidas** e **Minhas**. O navegador lembra a vista e a linha escolhidas. Sem uma preferência válida, a Caixa abre em **Todas**, com as conversas diretas. As fixadas aparecem no início e as arquivadas ficam abertas no fim, com opção de recolher. Cada conversa aparece uma vez. Os selos separam leitura e atendimento. Uma conversa pode estar **Lida** e continuar na **Fila** até alguém assumi-la.
2. **Agrupar as demais condições.** O botão **Filtros** reúne as outras vistas, o tipo de conversa, as etiquetas e, quando aplicáveis, departamento, linha e ordenação. A prévia usa a mesma regra da lista. Esc e clique fora descartam as mudanças. Tanto **Todas** quanto **Limpar** removem os filtros extras e preservam a busca. A vista padrão não conta como filtro extra.
3. **Agir sobre uma conversa sem trocar de chat.** O clique direito na lista e os três pontos oferecem os comandos permitidos. O cabeçalho atua no chat aberto. A delegação conserva o rascunho e as não lidas de outra conversa. Adiar tira a conversa de Esperando para o dono e mostra a data de retorno no menu. A equipe mantém as próprias pendências.
4. **Agir sobre o balão escolhido.** Responder, copiar, reagir e encaminhar ficam no menu da mensagem. O atendente pode editar texto e apagar mensagens enviadas pelo próprio login. O servidor confere a autoria. O encaminhamento pede confirmação do destino e do conteúdo, incluindo arquivo e legenda quando houver mídia. Apagar exige confirmação no balão.
5. **Conferir a integração.** A navegação lateral, a ficha do cliente e os atalhos de gestão foram preservados. No celular, use os três pontos. No teclado, use Shift + F10, setas, Enter e Esc. O menu do navegador continua disponível nos campos de edição e ao selecionar texto.

## Contatos e grupos

A lista e a conversa aberta dão preferência ao nome sincronizado pelo WhatsApp de cada linha. Sem um nome válido na agenda, a Caixa usa o nome de perfil recebido na conversa ou o telefone, quando disponível. O histórico original é preservado.

Para ver os grupos, use **Filtros → Tipo de conversa → Grupos**. Clique em **Todas** para voltar às conversas diretas. Nas demais vistas, os grupos continuam disponíveis junto com as diretas para que os atendimentos em andamento apareçam na fila.

## Validação local

As capturas acima são do painel compilado com dados fictícios e sem conexão com o WhatsApp. Os exemplos de menus foram registrados antes da inclusão do atalho **Todas**. A demonstração original abaixo preserva o estudo com quatro atalhos.

- A suíte do projeto passou com 2.582 testes em 309 arquivos. As checagens de tipos da raiz e de `web`, a compilação do painel e `git diff --check` passaram.
- Em uma base de 318 conversas diretas e dois grupos, a rolagem de **Todas** carregou apenas as 318 diretas, cada uma com seu selo de leitura. O teste incluiu três arquivadas e verificou a abertura e o recolhimento da seção em quatro larguras, de 320 a 1.440 px.
- Uma alteração na agenda de teste apareceu na lista, no cabeçalho, na ficha e na citação ao responder. A verificação também cobriu um mesmo número salvo com nomes distintos em duas linhas.
- No Chromium, as verificações cobriram os perfis de dono e atendente, os temas claro e escuro, teclado, toque emulado, erros de conexão e larguras entre 320 e 1.440 px. Os testes de filtros também simularam duas linhas e mais de 250 etiquetas.
- Os pedidos de envio, reação, edição e exclusão foram interceptados nos testes. Não houve tráfego para o WhatsApp. Celulares físicos, leitor de tela e entrega real ficaram fora desta validação.

## Demonstração original

O estudo interativo usa a revisão `183590b9` com dados fictícios. Funciona localmente e descarta alterações ao recarregar. A barra de comparação pertence só ao estudo. A IA e a mídia são ilustrativas.

[Prévia interativa](prototipo-caixa.html) · [Antes e depois dos filtros](filtros.png) · [Análise ilustrada](analise-caixa.pdf)

Abra o HTML no navegador. A versão **Menus e filtros** já vem selecionada. Na barra inferior, mude para **Menus** para comparar só a organização da lista. **Atual** mostra a Caixa original. As três versões usam os mesmos dados fictícios.

### Busca e filtros

A busca fica logo abaixo do título. **Fila**, **Esperando**, **Não lidas** e **Minhas** ficam em uma linha. Na mesma fila em 1.280 × 720 px, a primeira conversa subiu 192 px e passaram a caber cinco conversas inteiras em vez de três, com a barra de comparação oculta.

![Caixa antes, com os quatro atalhos e com o painel de filtros aberto](filtros.png)

1. Procure a placa `ABC-1D23` ou `abc1d23`. A busca encontra Marina. Pressione Esc para limpar.
2. Em **Esperando**, abra **Filtros** e escolha **Revisão**. O botão mostra **Ver 2 conversas** antes de aplicar. Esc ou um clique fora cancela a escolha.
3. Remova a etiqueta pelo ×. Procure **Rita** e escolha **Buscar em Todas** para encontrá-la sem redigitar o nome.

Em **Filtros → Mostrar**, escolha Todas, Departamento ou as outras opções do seu perfil. A ordenação aparece onde altera a lista. **Limpar** remove os filtros extras e mantém o texto da busca.

### Menu de conversa

Escreva um rascunho para Marina. Clique com o botão direito em Fábio e escolha **Delegar**. Confira que Marina continua aberta, o rascunho permanece no campo e Fábio ainda tem duas mensagens não lidas.

![Menu de Fábio com a conversa de Marina aberta e as duas laterais do WACrew](conversas.png)

Os três pontos no cabeçalho atuam na conversa aberta. Adiar, marcar leitura e silenciar ficam nesse menu. Departamento, responsável, Delegar e Resolver continuam nos lugares atuais. A lista mostra comandos diferentes conforme o perfil e o estado da conversa.

### Menu de mensagem

Clique com o botão direito em um balão para responder, copiar, reagir ou encaminhar. Compare as opções de uma mensagem recebida e de uma enviada. A confirmação de exclusão aparece junto ao balão escolhido.

![Menu de uma mensagem própria com a opção de responder em destaque](mensagens.png)

No celular, toque nos três pontos. No teclado, use Shift + F10, as setas e Esc. O menu nativo continua disponível em campos de texto e sobre uma seleção.
