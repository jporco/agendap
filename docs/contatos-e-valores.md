# Contatos e consulta de valores

## Permissões e dados de clientes

`update_client_contacts` permite atualizar telefone, e-mail, endereço e pessoa de contato. O padrão é habilitado. A consulta no Android também exige `mobile_view_clients`, habilitada por padrão; bloqueios individuais explícitos continuam válidos. Identidade, código, documento e contratos não são editáveis por essa permissão.

`GET/PATCH /api/clients/{id}/contact/` usa versão e alterações por campo. Divergências retornam 409 e preservam o preenchimento. Repetir o mesmo salvamento após perder a resposta não duplica a auditoria. Os ajustes são sobreposições locais e não alteram a loja; novas consultas à origem preservam esses valores. O Android mantém rascunhos criptografados separados por servidor, conta e cliente.

## Catálogo compartilhado

Serviços → Valores gerais consulta uma cópia local da tabela exibida em Valores da P.API. Os serviços cadastrados na agenda permanecem independentes: consultar ou atualizar o catálogo não altera tarifas dos atendimentos.

A integração somente lê produtos ativos de tipo 09, usando `CodigoProduto`, `Descricao`, `PrecoVenda` e `Observacao`. A rota autenticada `POST /api/valores` utiliza a chave já configurada para clientes, páginas limitadas e revisão do conjunto. A implementação da rota consta em `integrations/pontonet`.

`sync_store_prices` consulta a origem fora das requisições dos usuários. O temporizador `pontocomagendalj-price-sync.timer` executa a cada quinze minutos. Uma revisão inalterada evita regravar registros. A troca do catálogo ocorre em transação apenas após receber todas as páginas válidas. Falha, resposta vazia, preços inválidos, códigos duplicados ou revisão diferente entre páginas preservam a última cópia íntegra e sua data de atualização.

`GET /api/price-catalog/` recebe `source=agenda|general`, busca e página. Retorna até trinta itens. Em Valores gerais, a lista sem pesquisa apresenta os favoritos primeiro; durante a pesquisa, todos os resultados seguem a ordem alfabética normal, sem prioridade por favorito. A busca inclui todos os itens e as notas da própria conta. O catálogo geral utiliza índice de busca textual no PostgreSQL. Celulares consultam exclusivamente a agenda; não recebem credenciais da loja.

## Favoritos e notas

Favoritos e notas existem somente em Valores gerais. Serviços da agenda permanece uma consulta simples, sem essas ações. `/api/price-catalog/favorites/` mantém preferências por usuário e item do catálogo geral. A descrição da loja permanece separada da nota pessoal, destacada em amarelo. Retirar um favorito preserva a nota. Alterações concorrentes na nota exigem conferir ou juntar as versões; não sobrescrevem silenciosamente o texto de outro dispositivo da mesma conta.

O Android conserva páginas consultadas e preferências em armazenamento criptografado por conta, reutiliza as linhas da lista e envia alterações pessoais pendentes após reconectar. Favoritar atualiza imediatamente a estrela e a posição local, sem esperar a rede nem esvaziar a lista; retirar o favorito preserva a nota pessoal. Valores exibidos offline indicam que são a última cópia disponível. Busca completa de itens ainda não armazenados exige conexão. Notas e favoritos não são compartilhados entre contas.

## Anexos e execução

O agendamento e a aba comum de anexos adicionam fotos de referência. Fotos de antes, durante e depois são selecionadas na edição explícita ou no encerramento. Os grupos existentes permanecem identificados. Arquivos pendentes de envio impedem concluir o formulário de encerramento; erro mantém a seleção para tentar novamente.

A área de fotos aceita seleção, arraste de arquivos e colagem de imagens. Imagens arrastadas de outro site dependem do arquivo disponibilizado pelo navegador de origem. URLs privadas ou `blob:` de outro aplicativo não são buscadas pelo servidor; nesses casos, copiar a imagem ou selecionar o arquivo salvo mantém o mesmo fluxo.

## Frota e monitor

Cada avaria conserva suas ocorrências e resolução com descrição, responsável e horário. Resolver um problema não elimina o alerta de outro problema pendente no mesmo registro. Ciência e resolução continuam ações distintas.

O detalhe de veículo no monitor consulta o último uso e os problemas sob demanda. Problemas exigem a permissão específica de visualização. A equipe no gerenciamento Android apresenta identidade, perfil e foto; a administração de frota utiliza a mesma área de navegação. Serviços e clientes possuem atalhos próprios na tela inicial.

## Destinatário na conclusão

No APK, envio por e-mail mostra o destinatário efetivo. A permissão de atualizar contatos permite escolher endereço somente para aquela O.S. ou permanente no cliente, mesmo quando a forma de envio por e-mail é fixa. Uma versão de contato desatualizada não sobrescreve o cadastro mais recente: o endereço permanece como destinatário temporário e gera aviso para conferência.

O contador ao lado de Clientes e contratos percorre os clientes com alterações não conferidas. O painel oferece dados e histórico, com endereço anterior, novo, autor e O.S.; endereços temporários podem ser promovidos com validação da versão atual. Marcar conferido não remove o histórico.
