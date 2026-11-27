# Relatórios e serviços com cota

## Acesso e filtros

Relatórios aparece abaixo de Frota somente com a permissão Gerar relatórios e exportar PDF / CSV. A permissão começa desabilitada, inclusive para administradores. A página centraliza PDF completo, PDF simplificado, PDF por cliente e CSV; Ordens de Serviço conserva as consultas operacionais.

Os filtros incluem período, situação e seleção múltipla de serviços, técnicos, carros e clientes. Todos é diferente de uma seleção vazia. É possível marcar todos, desmarcar todos, excluir itens e desfazer exclusões. Prévia e arquivos usam a mesma seleção. O PDF simplificado mostra identificação, cliente, solicitação, realização e recebedor, sem imagens; o completo conserva as regras de visibilidade e evidências da O.S. Limites excedidos geram erro explícito, sem truncar silenciosamente resultados.

## Cotas independentes

O serviço por quantidade define limite, mês ou ano civil e preço de cada atendimento excedente. Clientes e contratos → Serviços com cota gerencia os vínculos e apresenta contadores por cliente e serviço. Um cliente pode ter vários serviços com cotas independentes. Seu serviço padrão continua sendo apenas uma sugestão substituível no agendamento.

Agendados reservam posições previstas. Cancelados e excluídos deixam de contar. Somente concluídos consomem a cota para cobrança; o encerramento serializa o cálculo no servidor e congela o valor na O.S. Cadastros ou cancelamentos posteriores não recalculam documentos já concluídos. Escolher um serviço normal não consome cota. Para um cliente sem vínculo, o serviço utiliza seu valor fixo cadastrado.

O indicador fica verde antes do limite, amarelo no limite e vermelho acima dele. A prévia do agendamento informa a posição prevista; os relatórios distinguem realizados, agendados, saldo, excedentes previstos e realizados e valor efetivamente cobrado. Os resumos referem-se ao recorte selecionado e separam cliente, serviço e período; valores extras não entram no total de excedentes.

## Implementação

As regras puras ficam em `core/quantity_rules.py`; consultas, autorização e vínculos em `core/quota.py` e `core/quota_views.py`. `ClientServiceQuota` preserva vínculos desativados. Índice por cliente, serviço e início e restrições da política ficam no PostgreSQL. `core/billing.py` e o snapshot financeiro conservam o cálculo de conclusão. Agenda, monitor e detalhe consomem o mesmo campo `quota` da API.

O módulo `core/reports_module` separa filtros, projeção, geração e autorização. O frontend de Relatórios é carregado sob demanda. PDF e CSV são privados; o CSV neutraliza fórmulas e a geração usa arquivos temporários limitados. Anexos ainda pendentes impedem PDF completo incompleto, mas não impedem o resumo simplificado.
