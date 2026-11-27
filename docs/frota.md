# Frota integrada

## Operação

O módulo utiliza os mesmos usuários e veículos da agenda. A responsabilidade pelo carro é independente da ordem de serviço: concluir um atendimento encerra apenas seu vínculo de utilização, sem devolver o veículo. Atendimentos em conjunto registram separadamente os carros dos participantes.

A retirada exige combustível; quilometragem digitada é obrigatória quando há checklist obrigatório. Frota → Checklist possui três regras independentes, inicialmente desabilitadas: (1) primeiro uso do veículo no dia; (2) troca de responsável, quando outra pessoa usou o carro; (3) passar o carro para outro (solicitar, entregar ou passar). As regras 2 e 3 exigem foto e quilometragem na retirada de quem assume. O mesmo técnico, sem outra pessoa no meio, não repete. Só devolver o carro não pede checklist. Quando exigida, a inspeção inclui checklist e fotos da frente, traseira, laterais e painel. O celular pode registrar essas operações sem conexão; nesse caso, a situação local é provisória até a conciliação automática.

Ao iniciar deslocamento ou atendimento direto no Android, a escolha permite continuar sem carro, utilizar o carro já retirado ou abrir a retirada/inspeção necessária. A conclusão retorna à confirmação da mesma etapa, sem reiniciar a execução individual/conjunta. A inspeção feita previamente no painel da frota é reconhecida. Um veículo informado como ocupado permite solicitar a entrega ou registrar um uso que já ocorreu, com preservação das divergências; solicitar não transfere a posse.

Solicitar um carro não transfere sua responsabilidade. O responsável confirma ciência e devolve o veículo; o solicitante realiza sua própria retirada. Uma pessoa não pode manter dois carros, e um carro não pode ter dois responsáveis simultâneos. Revisões de registro, transações e restrições no banco protegem operações concorrentes.

## Liberação na virada do dia

Usos ainda abertos são encerrados automaticamente à meia-noite no horário de Brasília. O carro volta à disponibilidade quando estiver ativo e fora de manutenção. O histórico identifica a liberação pelo sistema e a ausência de devolução registrada pelo técnico, sem criar checklist ou inventar quilometragem e combustível finais. A auditoria conserva o horário do encerramento e o momento em que a rotina o processou.

A rotina recupera execuções perdidas durante indisponibilidade do servidor; consultas da frota também conferem usos vencidos. Solicitações daquele uso são encerradas, e os vínculos de utilização do carro são liberados sem finalizar nem alterar a O.S. Registros offline antigos permanecem no histórico de conciliação, sem reabrir uma posse vencida ou retirar o carro do responsável atual. Um novo uso no dia seguinte segue as regras normais do checklist.

## Permissões

| Permissão | Acesso |
| --- | --- |
| `fleet_view` | Consultar veículos e responsáveis; consultar o próprio histórico |
| `fleet_use` | Retirar, inspecionar, devolver, solicitar carro e relatar avarias |
| `fleet_vehicles` | Cadastrar e editar veículos |
| `fleet_maintenance` | Registrar e acompanhar manutenções |
| `fleet_view_issues` | Consultar problemas e evidências da equipe e confirmar ciência na própria conta |
| `fleet_resolve_issues` | Alterar situação e resolver avarias, com permissão de visualizar problemas e descrição da resolução |
| `fleet_force_return` | Liberar carro em uso para a garagem sem devolução do técnico; opt-in explícito, inclusive para administradores |
| `fleet_reports` | Consultar históricos e fotos da equipe; exportar a página filtrada em CSV |
| `fleet_costs` | Consultar e registrar custos de manutenção |
| `fleet_manage` | Habilitar a operação, configurar regras e itens do checklist e consultar a conciliação da equipe |

As permissões são verificadas na API, inclusive para fotos e custos. Perfis administrativos e gerenciais recebem acesso de gestão por padrão; técnicos recebem consulta e operação. Ajustes individuais permanecem disponíveis em Usuários e permissões. Resolver problemas e liberar carro para a garagem são exceções: começam desabilitadas em todos os perfis, inclusive superusuários; exigem concessão individual explícita. A liberação administrativa encerra a posse aberta sem inventar quilometragem, combustível ou checklist, preserva o histórico, cancela solicitações daquele uso e registra quem liberou.

## Problemas e visualização

Relatos de problema geram evidências independentes da avaria aberta. Repetir uma constatação em outra inspeção gera um novo alerta, sem duplicar a ordem de manutenção. O menu Frota mostra a quantidade aguardando ciência da conta, para pessoas com consulta da frota e permissão de visualizar problemas. A visão inicial apresenta os problemas e abre o registro de origem, inclusive fotos e observações reais. Buscar a lista não confirma leitura: a confirmação exige o botão Ciente ou a resolução explícita de um problema vinculado ao alerta, somente na conta atual. Os demais problemas continuam pendentes. Cada usuário tem seu próprio recebimento; visualizar não resolve nem apaga a avaria. Registros offline divergentes também mantêm o alerta e as fotos, sem inventar posse exclusiva.

O histórico da equipe no Android apresenta cada inspeção em uma seção identificada, com autor, horário, quilometragem, combustível e respostas. Observações vazias não aparecem. Fotos complementares não usam o rótulo de campo opcional como conteúdo; as imagens podem ser ampliadas com gesto de pinça e toque duplo.

## Conectividade e evidências

A edição de veículos permite apagar o cadastro da seleção mediante `fleet_vehicles` e `fleet_manage`, confirmação explícita e versão atual. A remoção é lógica: conserva a placa, fotos, checklists, usos e atendimentos históricos. Veículos em uso ou vinculados a atendimentos abertos precisam ser liberados antes. Registros offline atrasados continuam aceitos como evidência, sem reativar o veículo removido.

No Android, o cabeçalho mostra o carro atual ao lado da identificação do técnico, em áreas proporcionais de até duas linhas para manter os atalhos alinhados. Retiradas ainda não confirmadas aparecem como offline; a devolução e a conciliação atualizam essa identificação sem reconstruir a agenda.

O Android preserva rascunhos, fotos e registros em armazenamento privado criptografado, separado por servidor e conta. Consultas anteriores e registros de retirada, inspeção e devolução ficam disponíveis sem conexão. Os atendimentos continuam utilizando sua fila offline independente, sem depender de GPS. Sem uma consulta inicial armazenada não é possível identificar veículos ainda desconhecidos pelo aparelho.

Cada registro tem identificador único, horário original, conteúdo imutável e comprovante de recebimento no servidor. A fila reenvia automaticamente com intervalo progressivo, sem bloquear atendimentos ou avisos. As fotos só são removidas do aparelho após confirmação de recebimento e conciliação no servidor; respostas perdidas não duplicam registros nem imagens.

Uma divergência não exige liberação manual: o servidor conserva o relato do celular e a situação encontrada na base, aplicando alterações compatíveis e finalizando as incompatíveis como conciliadas com divergência. Não força a retirada de outro responsável, não reduz o hodômetro, não muda horários ou versões de atendimentos concluídos. Quando uma retirada chega antes da devolução anterior, esta devolução dispara a reavaliação automática da retirada e de seus registros dependentes. Ajustes de ordem temporal ficam registrados separadamente do horário original. A aba Registros do celular apresenta essas evidências e a decisão automática. Solicitações de troca e alterações administrativas continuam dependendo de comunicação com o servidor.

Na aba Checklist, a gestão pode adicionar, renomear ou remover itens Normal/Problema. Revisões impedem que duas edições administrativas se sobrescrevam. Formulários já abertos e inspeções históricas preservam seus próprios itens e rótulos.

Uma tentativa cuja resposta se perdeu reutiliza o mesmo identificador e conteúdo, sem duplicar a operação. Fotos enviadas antes da confirmação são vinculadas somente após validar responsável, veículo e inspeção. Não há descarte automático de evidências pendentes.

As fotos são privadas e normalizadas para JPEG com dimensão máxima de 1920 pixels. Histórico, avarias e manutenções possuem paginação de 50 registros. A exportação CSV corresponde à página filtrada, não a todos os registros.

Em Avarias e alertas, a data de registro abre somente o detalhe da inspeção que originou a avaria, com checklist, observações e fotos, sem trocar de aba nem alterar filtros, página ou lista. Fechar a inspeção mantém a consulta de avarias exatamente como estava. O vínculo usa o identificador da inspeção original, nunca uma busca aproximada por veículo ou data. Relatos manuais sem inspeção associada não oferecem esse atalho. A consulta não resolve a avaria nem altera o registro; fotos continuam privadas. A gestão autorizada pode consultar a evidência vinculada ao problema, inclusive em registros antigos, sem ganhar acesso às demais inspeções de outros técnicos.

## Compatibilidade e implantação

No Android, o carro da tela inicial abre exclusivamente a operação do técnico. O painel administrativo é separado, acessível pela gerência somente com permissões administrativas da frota, sem concessão automática por poder consultar a agenda. Cadastro/edição, disponibilidade, avarias, manutenções, custos e histórico da equipe respeitam suas permissões existentes. Inspeções detalhadas e fotos carregam mediante solicitação; imagens são reduzidas para a prévia e não são buscadas em lote. Alterações administrativas exigem conexão, confirmação do servidor e versão do registro quando prevista pela API. Não há troca forçada de responsável nem conclusão de checklist em nome de outro usuário.

A migração é aditiva e a operação integrada começa desabilitada em bases existentes. Enquanto desabilitada, a seleção antiga de carro por atendimento permanece funcionando. Ao habilitar, o atendimento utiliza a responsabilidade registrada na frota e o seletor antigo deixa de ser usado. É necessário devolver os veículos antes de desabilitar a operação.

Carros vinculados a atendimentos iniciados no fluxo anterior continuam identificados como ocupados até encerrar o uso existente. A implantação não fabrica retiradas, quilometragens ou checklists para converter esses registros.

O ambiente de avaliação usa base independente, e-mail em memória e arquivos separados. A importação inicial copia somente cadastros autorizados, sem senhas, sessões ou dados fictícios do sistema anterior. A conta administrativa de avaliação e a chave mobile são exclusivas desse ambiente.

O APK de avaliação possui identificador e nome próprios, instala ao lado do aplicativo oficial e não instala suas atualizações de produção. Sua conexão fica restrita às portas de avaliação. A distribuição oficial não é substituída pela compilação local.

## Leitura do painel e ciência de problemas

Quando a inspeção é obrigatória, a quilometragem começa vazia e exige leitura explícita do painel. A mesma leitura anterior é válida, mas não é preenchida automaticamente. Sem checklist obrigatório, a leitura é opcional: sua ausência fica registrada como não informada, sem substituir a última medição do veículo nem inventar zero. A regra se aplica online e à fila offline; devoluções não exigem repetir um checklist de entrada.

Abrir ou fechar o registro de um problema não confirma ciência. Ciente marca apenas a conta atual e preserva o acompanhamento da avaria. Resolver exige permissão independente, versão atual e explicação; confirma ciência do alerta de origem nessa conta, mantendo outros problemas do registro pendentes. Uma nova ocorrência gera outro alerta. Resolver problemas exige concessão explícita de fleet_resolve_issues, inicialmente desligada para todos; supervisão e manutenção não concedem essa autorização.

O detalhe do alerta oferece uma única ação Resolver problema. Ela apresenta os problemas do registro e suas evidências no mesmo painel, sem mudar filtros ou aba. Cada problema tem resolução independente, descrição obrigatória e identificação de quem registrou e resolveu, com horários. Fotos históricas pertencem à inspeção de origem; o sistema não presume uma correspondência entre cada imagem e cada avaria.

Rascunhos ainda não registrados revalidam a obrigatoriedade ao abrir, receber regras atualizadas e confirmar. Alterar a regra não descarta quilometragem, respostas, fotos ou observações já digitadas; o formulário passa a exigir as etapas faltantes. Uma retirada posterior ao checklist diário já concluído permanece opcional quando a regra de troca está desligada, e a tela explica o último checklist disponível. Registros já persistidos offline conservam a regra assinada recebida anteriormente.

Novos usos preservam `previous_km`, e novas inspeções preservam `previous_odometer`, antes de atualizar a leitura do veículo. Histórico identifica leitura anterior, leitura registrada na retirada e leitura na devolução. Valores históricos ausentes são apresentados como não registrados, sem deduzir leituras pelo estado atual do carro. A leitura opcional vazia não substitui a última leitura por zero; leituras menores são conferidas no aplicativo e servidor. Registros divergentes offline preservam o relato e o estado observado separadamente.

Meu histórico de veículos no Android apresenta somente os usos da própria conta, em linhas visuais separadas com retirada, devolução e leituras. Inspeções e fotos abrem na mesma navegação; observações vazias não são exibidas. Cada página consultada fica no cache privado da conta para leitura sem conexão; fotos enviadas são carregadas sob demanda autenticada. Paginação mantém o carregamento limitado a 50 usos por consulta.

## Consulta e correção de problemas

Avarias e alertas usa linhas compactas com abertura dos detalhes, relatos, inspeções e fotos. Um problema aberto acompanha os próximos checklists até ser resolvido; confirmar itens normais não encerra silenciosamente uma avaria existente. A gravidade antiga é preservada no banco, sem controle na interface.

Resolver exige a permissão de resolução e uma descrição do reparo. Corrigir observações, corrigir uma resolução ou reabrir um problema exige a permissão específica de edição, desabilitada por padrão, e um motivo auditado. As inspeções e fotos originais não são sobrescritas pelas correções.

O histórico pessoal do APK consulta os dez usos mais recentes e mostra o cache antes da atualização. Histórico da equipe, auditoria e consultas web permanecem disponíveis.
