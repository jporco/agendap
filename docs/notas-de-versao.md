# Agenda Ponto Com — Notas de versão

## 26/11/2026 — Configurações, auditoria e notas

- **Abas de Configurações.** As categorias ficam agrupadas (Empresa, Operação, Integrações, Sistema), no estilo de abas compactas do tema escuro, sem perder as funções já existentes.
- **Auditoria em Configurações.** A consulta de auditoria saiu de Ordens de Serviço e passou para **Configurações → Auditoria**, com os mesmos filtros, tabela e API.
- **Notas da versão.** Nova aba em Configurações lê o arquivo `docs/notas-de-versao.md` pela API `GET /api/version-notes/`.
- **Permissões.** `view_audit` (Configurações: consultar auditoria) e `view_version_notes` (Configurações: consultar notas da versão). Nos perfis já criados, as duas ficam habilitadas por padrão (migração `0093`). A API de auditoria passa a exigir `view_audit`.

## 26/11/2026 — Operação, web e APK 1.10.40 a 1.10.43

- **Disco e conectividade.** Backups de evidências encheram o disco do servidor e derrubaram o Postgres, gerando “sem conexão” na web e no APK. Foi liberado espaço e a retenção do deploy passou a manter só os **2** pares mais recentes (`BACKUP_KEEP=2`), sem tocar em `media/`, `.env` nem no banco.
- **APK 1.10.40 — multi-endereço legível.** Prévia do endereço em até duas linhas, com rolagem horizontal se ainda for longo; toque abre a lista completa. Consulta e lista de clientes na gerência também cabem em duas linhas; o catálogo local ressincroniza `service_addresses`.
- **APK 1.10.41 e 1.10.42 — fila offline.** Se o servidor já concluiu ou cancelou o atendimento, ou a operação não pertence à conta, o celular arquiva o rascunho e libera “Enviando registros…” sem depender da administração.
- **APK 1.10.43 — conclusão e sync.** A conclusão otimista no celular não apaga mais a fila antes do envio ao servidor; conflito 403/409 não reenvia em loop; status concluído/cancelado no servidor prevalece; lotes curtos aliviam aparelhos fracos. Corrige a aparência de reabertura ao fechar outro atendimento.
- **Estimativa no agendamento (web).** Em **Novo atendimento**, **Valor total no atendimento** soma em tempo real serviço (com desconto, se houver) e valores extras. Não altera regra de cobrança nem a O.S.
- **Mapa e coordenadas do cliente.** Sem ponto no mapa, o endereço do cadastro serve de fallback. **Localizar endereço** / edição de coordenadas no mapa exige `manage_clients`; gravação atualiza o cadastro. Em **Clientes**, **Buscar endereço** preenche latitude/longitude na própria tela, sem precisar salvar e reabrir só para identificar.
- **Usuários e permissões.** Campo de busca por nome ou usuário, junto dos filtros de perfil, equipe, acesso e estado, com **Remover filtros**.
- **O.S. para impressão e apresentação.** Em **Configurações → E-mails**, entrega ao cliente, O.S. interna e **O.S. para impressão** ficam em blocos separados, com destinatários da impressão. Em **Ordens de Serviço**, cada tipo (cliente, interna, impressão) tem seções próprias; opções **Mostrar aviso de revisão na O.S.** e **Repetir assinatura do cliente em todas as páginas** (padrão: ligadas só na interna). Título da seção de cobrança na O.S. passa a **VALORES:**. Migração `0092`.

## 26/11/2026 — Web e APK 1.10.39

- **Multi-endereço no APK.** No agendamento, quando o cliente tem mais de um endereço, o aplicativo pede a seleção antes de salvar. A consulta e a edição de cliente no celular listam os endereços com atalho de mapa e permitem alterar endereços adicionais.
- **Catálogo offline no agendamento.** Sem internet, a busca usa a cópia local já sincronizada e o horário é escolhido pelos atendimentos em cache. O agendamento fica numa fila própria e é enviado ao reconectar, com identificação idempotente.
- **Conflito de horário no sync.** Se o mesmo intervalo for ocupado na web enquanto o celular estava offline, o rascunho permanece marcado como conflito, sem inventar atendimento duplicado; o técnico pode descartar ou reagendar.
- **Endereço em atendimento aberto.** Alterar o texto de um endereço do cliente (principal ou adicional) atualiza os atendimentos abertos que usavam aquele endereço, também pela edição de contatos do APK.
- **Notificações mais específicas.** Mudanças de horário, técnico, serviço ou endereço passam a gerar título e texto descritivos no celular, sem alterar o canal periódico de avisos.

## 23/11/2026 — Web e APK 1.10.36

- **Coordenadas dos clientes.** Em **Clientes e contratos**, a coluna **Localização** mostra se os endereços estão localizados. O filtro separa cadastros completos dos que ainda têm endereços sem coordenadas. Na edição, **Localização** permite buscar, conferir no mapa e ajustar as coordenadas de cada endereço, inclusive os adicionais. Consulta e edição têm permissões separadas.
- **Fontes da busca.** Ao cadastrar, importar ou alterar um endereço, a Agenda enfileira a busca em segundo plano. O servidor consulta primeiro o índice local do [CNEFE do IBGE, Censo 2022](https://www.ibge.gov.br/estatisticas/sociais/populacao/38734-cadastro-nacional-de-enderecos-para-fins-estatisticos.html), com dados de Bagé e outros municípios da região. Se não houver uma correspondência segura, reaproveita o resultado em cache ou consulta o [Photon](https://github.com/komoot/photon), que usa dados do OpenStreetMap. Pontos aproximados de rua ficam disponíveis para conferência. Coordenadas salvas são reutilizadas nos alfinetes e no cálculo da distância em linha reta da empresa para a regra de uso de carro.
- **Clientes offline no APK.** O aplicativo sincroniza o catálogo de clientes ativos com o servidor da Agenda. A primeira sincronização baixa os dados em lotes e guarda uma cópia criptografada por conta no celular. As próximas recebem apenas alterações e exclusões, incluindo atualizações de endereços e coordenadas. O menu **Clientes** e a busca no agendamento usam essa cópia depois do primeiro download.
- **Histórico de carro.** Em **Avisos → Solicitações de carro**, os acontecimentos da mesma situação ficam juntos. Ao abrir o item, é possível acompanhar as etapas e os motivos registrados.

## 21/11/2026 — Web, Monitor e APK 1.10.33

- **Aplicativo Android.** As opções dos diálogos usam botões compactos, inclusive as pendências da conclusão. A versão instalada aparece em Opções. O botão de ditado foi removido.
- **Notificações no celular.** Atalhos acompanham a etapa do atendimento e abrem os fluxos de deslocamento, início, pausa, retomada, finalização e frota. Na Gerência, o sino permite controlar todos os alertas e os gerenciais separadamente, por conta e celular.
- **Seguir sem carro.** O técnico pode continuar sem veículo enquanto aguarda autorização. Após a confirmação do início, a gerência recebe um aviso de ciência e o pedido deixa de aceitar uma autorização tardia.
- **Avisos no Monitor.** Cartões compactos ficam junto ao técnico. O detalhe oferece consulta, autorização, negativa com motivo, contato ou ciência conforme o estado e as permissões. Vários avisos podem ser consultados na mesma lista. Consulta de avisos administrativos e permissões específicas da Frota controlam o acesso.
- **Histórico de solicitações.** Em Avisos, a aba Solicitações de carro fica ao lado de Avisos anteriores. Exibe pedidos pendentes, autorizações, negativas, uso sem internet e início sem carro, com motivo e autor da decisão.
- **Valores e ícones.** A prévia do Monitor mostra o valor do serviço e o total final com extras e descontos. O cifrão identifica cartões com cobrança. Na Agenda diária, o cifrão e o clipe ficam à esquerda do horário de término.
- **Rascunhos de agendamento.** Minimizar pelo botão ou por Escape oculta o formulário e permite continuar na Agenda. Restaurar conserva os dados de cada rascunho.
- **Exclusão definitiva.** A permissão Apagar definitivamente atendimentos e seus registros pode ser atribuída no usuário ou perfil. Contas em somente visualização continuam com alterações bloqueadas.

## 20/11/2026 — Web e Monitor

- **Mapa de atendimentos.** A lista fica à direita do mapa por padrão. Os endereços do dia são buscados em segundo plano, com reaproveitamento dos resultados. A busca aceita variações de grafia e pode exibir um ponto aproximado na rua quando o número não é encontrado. Atendimentos sem localização ficam com um sublinhado vermelho discreto.
- **Navegação no mapa.** Selecionar um atendimento centraliza e destaca seu alfinete e abre a descrição na lista. Os alfinetes mostram cliente, horário e foto do técnico ao passar o mouse. É possível exibir todos os cartões, ajustar o zoom pela roda do mouse, centralizar todos os alfinetes do dia e medir a distância em linha reta entre atendimentos selecionados. As setas mudam o dia, e o tamanho e a disposição do mapa podem ser salvos por usuário.
- **Horários do atendimento.** O início e o fim reais aparecem entre parênteses depois do horário agendado. Quando caem em outros dias, o texto inclui as datas. Na Agenda e no Monitor, a borda de execução fora do horário aparece quando um atendimento concluído começou mais de 15 minutos antes ou depois do previsto.
- **Monitor.** A agenda é consultada a cada cinco segundos. Atualizações sem mudança nos atendimentos reaproveitam a tela já montada, e os efeitos de entrada e mudança de status continuam disponíveis.
- **Estatísticas.** A tela abre com **Regulares** selecionado no filtro **Equipe**.
- **Tema claro e fotos.** O fundo da Agenda Web usa a textura pontilhada do Monitor, com bordas e sombras mais definidas. A galeria de fotos do atendimento aceita zoom pela roda do mouse sobre a imagem.

## 19/11/2026 — Web e Monitor

- **Estatísticas.** Novo menu abaixo de **Relatórios** com indicadores por técnico regular ou extra. Mostra atendimentos concluídos, tempo em execução, disponibilidade, tempo ocioso, intervalos, atrasos, uso de carro e atendimentos dentro ou fora da cidade. Tem períodos mensais, semanais e personalizados, totais e médias de tempo, gráficos de barras, colunas, pizza e linhas, além de exportação dos dados filtrados em PDF. **Indicadores** e **Técnicos** começam com seleção única. A caixa ao lado de cada filtro habilita a multisseleção.
- **Mapa e proximidade.** O menu **Mapa**, abaixo de **Equipe**, mostra os atendimentos com localização conhecida. A Agenda sugere aproveitar a proximidade entre atendimentos de técnicos diferentes quando há um horário compatível. A sugestão identifica os atendimentos, a distância e o técnico sugerido. **Ciente** recolhe a sugestão para a própria conta, e ela continua disponível no sino de notificações.
- **Avisos agrupados.** Quando há vários avisos do mesmo tipo, a barra de **Atendimentos próximos** ou **Solicitações de carro** mostra o total. **Ver avisos** abre uma lista compacta com rolagem. Cada item pode ser aberto e tratado individualmente.
- **Uso de carro em trajetos curtos.** A empresa pode configurar o endereço, as coordenadas e o limite de distância para exigir autorização, com 800 m como valor inicial. A gerência pode autorizar, entrar em contato ou negar com justificativa. As permissões de consulta, ciência e decisão são independentes. Mapa e Estatísticas também têm permissões próprias.
- **Agendamento para o mesmo cliente.** Ao escolher o cliente e a data, o formulário avisa se já houver atendimento aberto naquele dia. Mostra horário, descrição, técnico e autor do agendamento, com acesso ao registro conforme a permissão. Salvar outro atendimento pede confirmação.
- **Cores e novos atendimentos.** Cards recém-agendados recebem um destaque de entrada na Agenda e no Monitor, com um efeito mais breve quando o navegador prefere movimento reduzido. Em **Dia**, **Semana** e **Mês**, o botão à esquerda do **E** alterna entre cores normais e reduzidas, preservando os indicadores de status. As cores normais são o padrão e aparecem com o ícone colorido. A escolha fica salva por usuário.
- **Atendimentos em conjunto.** O fundo colorido some após a conclusão. No contador do Monitor, a conclusão conta para cada participante, e o valor aparece para quem finalizou o atendimento.
- **Serviços e cobrança.** Serviços aceitam um código numérico opcional, com valor inicial zero. Códigos preenchidos aparecem ao lado do serviço no agendamento e na O.S. O cadastro de serviço ficou sem a seleção de equipe. Na cobrança por blocos de 60 minutos, com mínimo de 60 e tolerância de 5, uma execução de até 65 minutos é cobrada como uma hora.
- **Histórico e menu lateral.** Eventos do atendimento exibem rótulos em português, valores legíveis e bordas discretas por tipo de ação. **Ordens de Serviço**, **Relatórios** e **Estatísticas** ficam com ícones distintos.

## 19/11/2026 — APK em validação local

- **Conclusão guiada.** Quando faltar uma informação, a tela oferece atalhos para preencher as pendências. Valores extras podem ser confirmados como não recebidos. Após concluir, o **OK** volta à agenda do aplicativo.
- **Solicitação de carro.** O fluxo permite pedir autorização com justificativa quando o trajeto está dentro do limite. Sem conexão, registra o motivo da falta de internet e a justificativa do uso para enviar na próxima sincronização.

## 17/11/2026 — Web, Monitor e APK 1.10.28 a 1.10.31

- **Pendências de sincronização.** Quem tem permissão de consultar avisos pode abrir a pendência pelo sino da Agenda. A análise mostra o que divergiu e permite receber os dados do celular, manter os dados do servidor e arquivar a pendência, solicitar nova tentativa ou tratar uma evidência faltante, conforme o caso. O andamento da decisão aparece até a confirmação pelo aplicativo.
- **Menu da conta.** Na web, nome, perfil e **Sair** passaram para o menu da foto no canto superior, junto de **Alterar foto** e **Alterar senha**.
- **Fotos de perfil.** Web e APK passaram a padronizar a foto em formato quadrado. O recorte permite ajustar o enquadramento antes de salvar.
- **Fotos no Monitor.** A foto do técnico aparece à direita do nome quando há espaço, com brilho discreto e ampliação ao passar o mouse. Com pouco espaço, o cabeçalho prioriza o nome ou as iniciais.

## 16/11/2026 — APK 1.10.27

- **Botão de atualizar.** Agenda, Avisos, Gerência, Clientes, cadastro de contato, Serviços e valores, Frota, Histórico e Inspeções usam o mesmo controle compacto. O indicador nativo acompanha a consulta. A atualização do histórico da Frota preserva a tela aberta, e a consulta do cadastro preserva os campos já digitados.

## 16/11/2026 — APK 1.10.25 e 1.10.26

- **Cabeçalho da agenda.** O botão de atualizar fica ao lado de **Opções**, com o estado da sincronização sob o título. Atalhos, botões e navegação por data ocupam menos espaço. Os cards aproximam nome e endereço e colocam o ícone de horário do cliente à direita.
- **Fonte ampliada.** O seletor de data ajusta a altura para exibir também o ano quando a data ocupa duas linhas.

## 16/11/2026 — Web e APK 1.10.24

- **Cache e sincronização.** O APK abre atendimentos pelo cache local e busca alterações em segundo plano. A consulta leve de avisos mantém a frequência configurada. Dados de execução, assinaturas e fotos ficam na fila local quando a conexão cai e são enviados após o restabelecimento.
- **Configuração do APK.** Em **Configurações → Aplicativo e conclusão**, o botão **Copiar código de conexão** reúne endereço e chave para importar no celular. O login oferece a opção de lembrar o nome de usuário, e salvar novamente os mesmos dados de conexão preserva a sessão.

## 14/11/2026 — Web e APK 1.10.23

- **APK — Início em dias seguintes.** Com a opção ligada (padrão), o celular bloqueia iniciar deslocamento ou atendimento para amanhã em diante, com a mesma mensagem do web. Na fila offline a operação nem entra; se chegar ao servidor, a sincronização rejeita sem travar outros atendimentos.
- **Monitor — Feriado.** O texto do feriado fica abaixo da data. Se o nome não couber, rola como a faixa de carros livres.

## 12/11/2026 — Permissões, avisos e sincronização

- **Permissões.** A opção **Seguir permissões do perfil** define se valem as permissões do perfil ou as individuais. O modo global **Somente visualização** bloqueia alterações. Permissões de consulta por área permitem, por exemplo, visualizar a agenda e editar apenas clientes. Menus sem acesso autorizado ficam ocultos.
- **Avisos.** A tela passou a oferecer **Todos os avisos**, **Recebidos**, **Enviados**, **Avisos dos atendimentos** e **Avisos anteriores**. Recebidos mostra os avisos destinados ao usuário. Folgas e indisponibilidades ficam em grupos expansíveis por técnico, e avisos que passam do prazo de dois dias ficam em **Avisos anteriores**.
- **Sincronização de atendimentos.** O detalhe do atendimento atualiza a situação da conclusão e das pendências do celular ao consultar novamente o registro.

## 11/11/2026 — Busca e carregamento da agenda web

- A digitação passou a abrir a busca também em **Dia**, **Semana** e **Mês**. Dois toques em **Esc** limpam e fecham a busca. O controle de técnicos extras fica à direita do ícone de prévia.
- **Dia**, **Semana** e **Mês** carregam primeiro os dados necessários para montar a grade e filtrar os atendimentos. A prévia e o detalhe completo são consultados conforme o uso. As setas da interface e do teclado avançam conforme o modo selecionado.

## 10/11/2026 — Monitor e fotos da Frota

- **Monitor.** Com técnicos extras ocultos, atendimentos encerrados de datas anteriores deixam de manter a coluna do técnico extra visível. A troca de data evita exibir por instantes os técnicos do dia anterior. O último acontecimento recente permanece na faixa inferior por cerca de dez minutos e dá lugar ao próximo quando houver novidade.
- **Histórico da Frota.** A ação menciona fotos quando o registro tem imagens. As fotos abrem na própria tela com navegação, rotação, zoom e tela cheia.

## 10/11/2026 — Modo Ano e filtros da agenda web

- **Modo Ano.** Mostra o ano inteiro com traços na cor dos técnicos e o total de atendimentos ao lado de cada mês, como **Setembro (34)**. A grade ajusta as colunas e a altura dos dias à janela. Em telas muito pequenas, é possível rolar até dezembro.
- **Busca no ano.** Digitar na tela abre o campo de pesquisa. É possível buscar pelo nome do cliente ou por texto na descrição do atendimento. A contagem mensal acompanha o filtro, e um círculo destaca cada dia com resultados. Clicar em um mês abre a visão **Mês** com os filtros aplicados, onde os detalhes e as prévias ficam disponíveis. A visão anual carrega apenas os dados resumidos.
- **Filtros da agenda.** Com um filtro ativo, o modo **Ano** recolhe os meses sem resultados, **Mês** e **Semana** recolhem os dias sem resultados, e **Dia** mostra apenas os técnicos com atendimentos correspondentes. Limpar os filtros restaura a grade completa.
- **Busca tolerante à digitação.** A busca da Agenda ignora acentos e pontuação. Digitar **2 tabelionato** encontra **2º Tabelionato**.
- **Atualização automática.** O controle da barra da agenda passou a mostrar a caixa de seleção e a letra **A**, com explicação ao passar o mouse.

## 10/11/2026 — Web e APK 1.10.22

- **Agenda web e Monitor.** Um clipe discreto aparece à direita do horário de término na visão **Dia** e no **Monitor** quando o atendimento tem anexos. O indicador inclui tanto os arquivos do agendamento quanto os adicionados pelo técnico.
- **APK — Galeria do atendimento.** Antes do início, a galeria exibe “Inicie o atendimento antes de adicionar foto.” Os anexos existentes continuam disponíveis para consulta. A opção de adicionar aparece quando a execução e as permissões permitem.

## 10/11/2026 — Web e APK 1.10.21

- **Frota web — Correção de quilometragem.** O botão **KM** ao lado de **Manutenção** permite corrigir a leitura atual, inclusive para um valor menor ou com o veículo em uso. Usa a mesma permissão de **Editar veículo**, exige motivo e registra a correção em auditoria. As leituras das inspeções anteriores são preservadas.
- **Frota web — Organização do card.** O botão **Editar veículo** fica na extremidade direita, separado das demais ações.
- **Agenda web e Monitor — Técnicos extras.** Na visão do dia atual, com **Mostrar técnicos extras** desligado, o técnico extra deixa de aparecer 30 minutos após concluir o último atendimento, se não tiver outro atendimento pendente nem reserva. Ele volta a aparecer ao receber um novo atendimento. Com a opção ligada, continua visível.
- **Agenda web — Prévia de atendimento.** Um botão ao lado das setas de expansão liga ou desliga a prévia ao passar o mouse. A prévia vem ligada por padrão e pode ser fechada pelo **X** ou pela tecla **Esc**.
- **APK — Seleção de fotos em lote.** A galeria permite selecionar e enviar várias imagens de uma vez. A descrição é opcional e pode ser adicionada individualmente após a sincronização.
- **APK — Câmera no checklist da frota.** O retorno da câmera foi ajustado para registrar a imagem com mais consistência. Se a câmera não entregar a foto, o aplicativo avisa e mantém o restante do checklist.

## 06/11/2026 — Navegação web

- O ícone de **Clientes e contratos** voltou a aparecer alinhado com os demais itens do menu, inclusive quando há notificações.
- O controle **Técnicos extras** passou a ocupar só o espaço de um ícone, com descrição ao passar o mouse.

## 05–06/11/2026 — Web e APK 1.10.20

- **Relatórios e cotas.** O menu **Relatórios** reuniu filtros múltiplos, PDF completo ou simplificado, PDF por cliente e CSV. O acesso exige permissão específica, desligada por padrão. Serviços podem ter cotas mensais ou anuais por cliente, com valor de excedente, contadores e indicadores na agenda e no monitor. O serviço sugerido pode ser trocado no agendamento.
- **Agendamento.** Salvar um horário fora do funcionamento cadastrado do cliente pede confirmação.
- **Fotos.** A galeria web ganhou miniaturas por etapa, navegação entre fotos, zoom, rotação e descrição. O APK passou a preparar imagens menores para envio e a mostrar miniaturas das fotos guardadas, com suporte à fila offline.
- **Equipe e Monitor.** A tela **Equipe** passou a usar uma lista compacta com detalhes, atalhos para indisponibilidade e férias, e uma aba do aplicativo. Os cards de reserva no Monitor ficaram mais compactos.
- **Frota.** Avarias passaram a aparecer em lista, com atalhos por veículo. Problemas em aberto aparecem no próximo checklist. Corrigir ou reabrir uma avaria exige permissão própria e fica registrado em auditoria.
- **E-mail da O.S. no APK.** Na conclusão, o técnico pode usar um e-mail só para aquele envio ou atualizar o cadastro, conforme a permissão. O web registra a mudança no histórico do cliente e permite promover um endereço temporário a permanente.
- **APK — Histórico e serviços.** O histórico pessoal passou a mostrar até dez registros, com carregamento por cache. O seletor de tipo de serviço passou a exibir nomes completos e divisores entre os itens.
- **Avisos de folga e férias.** O técnico recebe um aviso com o período e o autor. O **OK** confirma a leitura. A gerência recebe uma notificação quando há resposta escrita.
- **Correção da publicação.** A agenda e o monitor voltaram a responder após o ajuste das permissões dos arquivos da versão no servidor.

## 05/11/2026 — Menu da própria conta

- Na web, a foto no canto superior passou a abrir as opções **Alterar foto** e **Alterar senha**.

## 03/11/2026 — Web e APK 1.10.19

- **Frota.** À meia-noite, o sistema encerra a posse de veículos que ficaram em uso desde o dia anterior. O histórico distingue a liberação automática da devolução pelo técnico e preserva os registros anteriores.

## 03/11/2026 — Web e APK 1.10.18

- **Avisos de atendimento.** Perguntas enviadas pelo técnico dentro de um atendimento aparecem no menu **Avisos** do web e do APK. As respostas continuam na mesma conversa. Aceitar ou solicitar contato fecha o alerta e mantém o histórico, inclusive para perguntas antigas recuperadas. Avisos e complementos escritos offline entram na fila de sincronização.

## 03/11/2026 — Outros ajustes web

- **Edição de atendimentos.** O formulário passou a permitir a edição de atendimentos já iniciados, em deslocamento ou pausados, conforme a permissão. O andamento da execução é preservado.
- **Reagendamento por arraste.** Soltar um card sobre um intervalo livre usa a hora real do intervalo, como **14:35**, e propõe uma duração que cabe naquele espaço. A duração pode ser alterada na confirmação.
- **Usuários e perfis.** O formulário reorganizou as opções de acesso e passou a filtrar usuários pelo perfil de permissões vinculado. Perfis passaram a sugerir grupos, modo somente visualização, função de técnico ou extra, conta ativa e acesso ao Android. Aplicar um perfil preenche esses padrões e permite ajustes individuais. Editar o perfil preserva os usuários existentes.
- **Agenda e Monitor.** O aviso **Agenda liberada** fecha sozinho após dez segundos. O botão **E** fica verde quando as posições seguem a execução e neutro quando seguem o agendamento original.
- **Monitor.** O calendário de disponibilidade considera técnicos regulares e se ajusta à altura da janela. O painel acomoda até cinco técnicos sem rolagem interna e distribui os demais em novas linhas. Trechos livres após a conclusão usam os horários efetivos e ficam visíveis por até uma hora após o término.
- **Senha no Monitor.** O menu de contexto do botão **Sair** passou a oferecer **Alterar senha** para a própria conta.

## 02/11/2026 — Horários livres e documentação

- **Agenda e Monitor.** Horários livres, inclusive trechos restantes após um atendimento, passaram a usar a faixa centralizada **início – Livre – fim**, toda em verde nos temas claro e escuro.
- **Documentação.** Foram preparados o [Tutorial de agendamento](Tutorial-de-agendamento.pdf) e o [Guia técnico para desenvolvedores](Guia-tecnico-para-desenvolvedores.pdf).
