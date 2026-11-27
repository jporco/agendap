# Agenda, rascunhos e bloqueio temporário

## Grade e reservas

A grade diária conserva os intervalos longos quando outro atendimento é acrescentado. Intervalos conectados compartilham o bloco correspondente; sobreposições reais recebem um contorno roxo com gradiente animado. Horários adjacentes não são tratados como sobreposição. O indicador é visual e não remove as restrições de agendamento do PostgreSQL.

Atendimentos concluídos são posicionados pelo início real e pela conclusão quando ambos são consistentes. O planejamento e as evidências não são regravados. Registros sem um intervalo real válido conservam o planejamento como referência. A prévia mantém os dados completos.

Reservas não repetem o cabeçalho do horário em células compactas e aparecem uma única vez em intervalos contínuos. No monitor, exibem início, indicação de reserva, término, técnico, registro e minutos decorridos em vermelho. A prévia contém descrição, autor e data/hora e usa os dados já carregados.

## Preenchimentos simultâneos

Cada formulário possui identidade e estado próprios. A lista de rascunhos minimizados permite retomar qualquer preenchimento e mantém descrição, seleção, valores e fotos ainda não enviadas. Editar novamente o mesmo atendimento restaura seu formulário existente. Fechar explicitamente descarta somente aquele rascunho.

A sinalização de edição é independente do conteúdo: é retirada ao minimizar ou ocultar a aba e deixa de ser renovada após dois minutos sem interação. A edição volta a sinalizar quando retomada. O servidor limita a presença a 90 segundos desde a última renovação; a interface também remove presenças expiradas durante uma falha de comunicação. Operações de presença do mesmo rascunho são ordenadas para evitar que uma liberação atrasada apague a renovação mais recente.

Rascunhos permanecem na memória desta janela durante a expiração da sessão e reaparecem minimizados após autenticar a mesma conta. Recarregar ou fechar a janela encerra essa memória. Sair explicitamente ou entrar com outra conta descarta os preenchimentos anteriores e impede sua exposição entre usuários.

## Consulta de clientes

A busca na API abre uma janela própria sobre o agendamento, preservando o preenchimento. A comparação usa a largura disponível, com ações separadas e visíveis. Apenas o conteúdo principal precisa rolar em telas menores. Cancelar a consulta não importa nem altera o cliente. A API da loja continua sendo somente consultada; importar ou atualizar afeta exclusivamente o cadastro da agenda.

## Sessão web

O acesso comum tem duração absoluta de 12 horas a partir do login. Consultas automáticas não prolongam o prazo. Expiração, remoção da sessão e revogação de acesso retornam à tela de login. O prazo conhecido é acompanhado mesmo sem atualização da agenda e a sessão é conferida ao retomar uma aba ou janela. Falha de rede ou falta de uma permissão específica não é interpretada como logout.

O modo monitor conserva sua autenticação dedicada persistente e as regras anteriores de revogação. A duração comum da agenda não substitui a sessão própria desse modo.

## Bloqueio da agenda

`manage_agenda_lock` é uma permissão independente, inicialmente desabilitada em todos os perfis, inclusive superusuários. Quem a possui pode ativar ou liberar o bloqueio e fica dispensado apenas dessa restrição; suas outras permissões e validações permanecem exigidas. A opção pode ser habilitada na própria conta por quem já tem autorização para gerenciar usuários.

Escolher de 1 a 7 dias bloqueia datas consecutivas, contando hoje como o primeiro dia. Um dia abrange todo o dia de hoje; dois dias abrangem hoje e amanhã. O período é calculado no fuso da operação e termina automaticamente à meia-noite após o último dia. A liberação manual pode antecipar o término.

Durante o bloqueio, usuários sem a permissão continuam consultando os atendimentos, mas não podem criar, editar, cancelar, mover, trocar, corrigir, alterar valores ou evidências pelo web nas datas abrangidas. Entrar no período ou retirar um atendimento dele por reagendamento também é impedido. Reservas e conversão de reservas respeitam o mesmo limite. Outras datas permanecem disponíveis.

A execução do técnico no APK, incluindo etapas e evidências offline, continua permitida. Criar ou editar o planejamento pelo APK também respeita o bloqueio. A verificação ocorre no servidor; telas abertas antes da ativação não podem contorná-la. Ativação, liberação e alterações de agenda são serializadas pelo mesmo bloqueio transacional de configuração, e revisões impedem sobrescrever uma decisão concorrente.

Ativação e liberação são auditadas. A interface apresenta confirmação do sistema com gradiente suave, aviso vermelho persistente enquanto ativo e confirmação de liberação. A animação respeita a preferência por movimento reduzido.

## Foto própria

O avatar do canto superior direito oferece a alteração da própria foto para qualquer usuário autenticado. O limite permanece em 1 MiB para JPEG, PNG ou WebP, com validação do conteúdo e armazenamento somente de derivados normalizados. A revisão evita sobrescrever uma foto alterada simultaneamente. Esse acesso não permite editar outro usuário, perfil, senha ou permissão.

## Referências

- [Django: sessões e expiração](https://docs.djangoproject.com/en/5.2/topics/http/sessions/)
- [W3C: diálogos modais acessíveis](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)
- [MDN: visibilidade da página](https://developer.mozilla.org/en-US/docs/Web/API/Page_Visibility_API)

## Conferência da execução e histórico

Cards concluídos com início ou término real mais de 10 minutos antes ou depois do previsto recebem contorno rosa/roxo suave na agenda e no monitor. O contorno independe de sobreposição; o período previsto e as evidências de execução permanecem intactos. A prévia permite comparar previsto e real. Alertas amarelos de sincronização permanecem independentes.

O rodapé do monitor apresenta os últimos 24 acontecimentos recebidos nas últimas 48 horas, respeitando a visibilidade dos atendimentos. A consulta é somente leitura e não marca notificações como lidas. Presenças de agendamento válidas substituem temporariamente a faixa por texto parado com prévia de cliente, responsável e intervalo. A faixa pode ser pausada e respeita movimento reduzido.

A duração escolhida permanece ao trocar serviço ou cliente, inclusive quando o cliente sugere outro serviço. O horário pode ser digitado ou escolhido no relógio: anel externo de 24 horas, anel interno de minutos, setas para precisão de um minuto e confirmação explícita. Cancelar ou pressionar Escape descarta somente a escolha do relógio.

A aba Histórico reúne eventos, auditoria e confirmações de recebimento em sequência cronológica. Evento e auditoria da mesma ação são combinados uma única vez por autor, tipo e proximidade temporal; ações distintas permanecem separadas. Sincronizações tardias mantêm o horário original e o de recebimento. Fotografias adicionadas, corrigidas ou removidas constam para quem já tem permissão de auditoria. A aba Atendimento apresenta instruções, execução e observações sem repetir o histórico.

Referências de interação: [seleção por relógio e digitação](https://developer.android.com/develop/ui/compose/components/time-pickers), [Popover API](https://developer.mozilla.org/en-US/docs/Web/API/Popover_API), [comportamento de diálogos](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) e [preferência de movimento reduzido](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-reduced-motion).

## Posições e navegação

O botão R guarda a escolha em cookie separado por usuário. Ligado, mantém as posições originalmente agendadas; desligado, usa os horários reais da conclusão quando válidos. A tolerância de dez minutos é independente por extremidade: diferenças de até dez minutos mantêm o previsto. Somente o horário com diferença maior recebe sublinhado. Nenhum dado original é regravado.

Os dois contadores da Agenda abrangem todas as datas visíveis para a conta: agendados ainda não iniciados e iniciados em aberto, incluindo deslocamento e pausa. Cada botão percorre seus próprios dias, em ordem, e desaparece quando o total é zero.

## Somente visualização

A opção da conta é desabilitada por padrão. Quando habilitada, preserva as permissões cadastradas, mas impede alterações no servidor, inclusive para administradores. Consultas, sessão e encerramento do acesso continuam disponíveis. No monitor, horários podem ser consultados sem abrir formulários de reserva.

## Calendário do monitor

O calendário consulta a disponibilidade do mês em um único pedido. Dias verdes têm horários livres na grade da equipe; dias vermelhos não têm. Expediente, plantões, reservas, folgas e ocupações são considerados, respeitando o acesso aos técnicos extras. Falhas de conexão deixam a disponibilidade sem confirmação, sem indicar vagas inexistentes. Selecionar um dia vermelho continua permitido para consulta.

Referências: [W3C: calendário acessível em diálogo](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/examples/datepicker-dialog/), [OWASP: autorização em cada operação](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html).
