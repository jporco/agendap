# Gestão de permissões, agenda e registros da frota

## Avarias e ocorrências

A avaria representa um problema em acompanhamento por veículo e item do checklist. Cada inspeção que volta a apontá-lo adiciona uma ocorrência independente, com autor, horário original, observações, rótulo do item naquele momento e vínculo às fotos. Renomear um item não altera o texto das inspeções anteriores.

A listagem permite pesquisar por veículo, item e observação, filtrar a situação e consultar o último relato e seu histórico paginado. Abrir uma ocorrência mantém aba, busca, filtro e página da lista. Visualizar evidências não resolve o problema. Marcar um item como normal em um checklist posterior também não encerra uma avaria sem confirmação da manutenção.

Registros do celular conservam o horário de registro e recebimento, inclusive quando a conciliação de posse divergir da situação atual do servidor. Reenvios não duplicam ocorrências. Uma constatação posterior à resolução inicia outro acompanhamento; um relato atrasado ocorrido antes da resolução permanece no caso correspondente. A migração associa evidências históricas existentes sem reescrever avarias originais nem gerar notificações antigas retroativamente.

## Agenda semanal e mensal

Os cards compactos apresentam hora, indicador de estado proporcional ao texto e nome do cliente, sem seu código. Reservas usam a cor do técnico no horário. O domingo continua compacto e os detalhes completos permanecem acessíveis ao abrir ou visualizar a prévia do item.

A prévia de “+N atendimentos” apresenta todos os itens do dia em ordem de horário, incluindo reservas, com altura limitada e rolagem. Clicar no controle expande ou recolhe o próprio dia, sem navegar para o modo Dia. O controle adicional da barra expande ou recolhe todos os dias do mês. Essas escolhas ficam no armazenamento opcional do navegador, separadas por conta; bloqueio desse armazenamento não impede o uso da agenda.

## Perfis de permissões

Perfis são modelos versionados, independentes dos grupos organizacionais. Selecionar um perfil copia suas permissões para o usuário, permitindo ajustes individuais antes de salvar. Alterar ou remover um perfil não modifica silenciosamente contas existentes, senhas, sessões ou permissões já copiadas. Remoção retira o perfil da seleção; os vínculos são preservados e o perfil pode ser restaurado.

O modelo Técnico inicial contém as opções operacionais da conta de referência, incluindo operação da frota, execução e criação de atendimentos próprios, fotos/anexos, consulta de clientes, galeria e sincronização. Não libera editar preços e descontos nem gerenciar a equipe. Configurações individuais existentes permanecem preservadas.

## Execução simultânea

“Permitir mais de um deslocamento em andamento” e “Permitir mais de um atendimento iniciado ao mesmo tempo” são permissões independentes, inicialmente habilitadas. Os limites consideram a fase correspondente, inclusive tarefas pausadas nessa fase. Retomar uma tarefa já iniciada não cria nova execução e continua possível após uma mudança de permissão, evitando impedir o encerramento de trabalho já registrado.

As regras são verificadas no Android offline e no servidor. Cada atendimento mantém seus horários, sequência, evidências e encerramento. Concluir um atendimento não encerra os demais. Restrições de horários planejados de técnicos e carros não são relaxadas.

O mesmo responsável pode vincular seu carro a vários atendimentos simultâneos. A exclusividade entre responsáveis diferentes permanece protegida no PostgreSQL e na responsabilidade da frota. O responsável do uso é conferido contra o técnico do atendimento no banco. Devolver o carro continua exigindo a liberação de todos os vínculos ativos. A compatibilidade de gravação dos processos antigos é mantida durante a atualização do serviço.

## Fotos de perfil

O envio aceita JPEG, PNG e WebP de até 1 MB, validado no navegador e servidor. O conteúdo é decodificado e normalizado; metadados e originais não são distribuídos. São armazenadas uma imagem de até 512 pixels e uma miniatura de 96 pixels, com endereços privados versionados e cache individual. Fotos ausentes ou indisponíveis mantêm as iniciais.

Listas e equipe em campo carregam apenas miniaturas. A imagem maior é solicitada ao passar o cursor ou focar o avatar. A troca de foto verifica a revisão para não sobrescrever uma edição concorrente. Permissões e autenticação são verificadas pelo servidor.

## Referências técnicas

- [OWASP: segurança no envio de arquivos](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html)
- [W3C: diálogos e navegação acessível](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)
- [Android: arquitetura offline-first](https://developer.android.com/topic/architecture/data-layer/offline-first)
- [Django: transações](https://docs.djangoproject.com/en/5.2/topics/db/transactions/)
- [Django: restrições de exclusão no PostgreSQL](https://docs.djangoproject.com/en/5.2/ref/contrib/postgres/constraints/)
