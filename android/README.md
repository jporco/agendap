# Ponto Com Agenda — Android

Aplicativo nativo Java/Android Views, Android 6.0 ou superior (API 23), sem WebView e sem bibliotecas de interface externas. APK universal, inclusive ARM de 32 bits. A fonte Noto Sans acompanha o aplicativo com sua licença.

Na versão 1.10.43, correção urgente da reabertura falsa: a conclusão otimista no celular não apaga mais a fila antes do envio; conflito 403/409 igual não é reenviado em loop; o servidor continua prevalecendo quando já está concluído/cancelado; lotes curtos aliviam aparelhos fracos. Só limpa telemetria GPS sobrada depois do encerramento confirmado.

Na versão 1.10.42, operações claramente de outro responsável ou de atendimento já encerrado podem sair sozinhas da fila; limpar `sync_blocked` a cada ciclo foi revertido em 1.10.43 por gerar tempestade de reenvio.

Na versão 1.10.41, se o servidor já concluiu ou cancelou o atendimento, a fila “Enviando registros…” do celular arquiva sozinha o rascunho local (sem depender da administração) e passa a refletir o estado do servidor.

Na versão 1.10.40, o seletor de endereço do agendamento deixa o Spinner truncado: prévia em até duas linhas com rolagem horizontal no dedo e lista completa no diálogo. Endereços na consulta e na lista de clientes da gerência também cabem em duas linhas. O catálogo local de clientes é ressincronizado para trazer `service_addresses`.

Na versão 1.10.39, o agendamento no celular seleciona o endereço quando o cliente tem mais de um; a consulta/edição de cliente lista os locais com mapa. Sem internet, o agendamento usa o catálogo e a agenda em cache, entra numa fila própria e, em conflito de horário na sincronização, preserva o rascunho com mensagem clara. Notificações de alteração passam a indicar horário, técnico, serviço ou endereço quando a informação estiver disponível.

Na versão 1.10.13, inspeções obrigatórias exigem quilometragem digitada, sem preencher automaticamente o último valor. Operações sem inspeção obrigatória aceitam leitura ausente e preservam a medição anterior, inclusive offline. A consulta e a resolução de problemas da frota seguem permissões independentes.

Desde a versão 1.10.12, a engrenagem permite alterar a própria foto com câmera ou seletor do Android, prévia, remoção e confirmação. A imagem é reduzida antes do envio (até 1 MB), e a mesma foto aparece no web. Falha de rede ou revisão concorrente preserva a seleção sem afirmar que foi salva. O login exige marcação de técnico/técnico extra ou acesso à gerência; técnicos entram nos próprios atendimentos, e contas somente gerenciais abrem a gerência.

Desde a versão 1.10.11, deslocamentos e atendimentos simultâneos respeitam duas permissões individuais, inicialmente habilitadas, tanto online quanto na fila offline. Cada tarefa mantém sua sequência, horários e evidências. Pausas contam na fase correspondente; retomar trabalho existente não fica bloqueado por uma mudança posterior de limite. A atualização preserva dados criptografados e a assinatura original do aplicativo. Regras de posse de carro entre responsáveis diferentes continuam protegidas pelo servidor.

## Primeiro acesso

1. No web, em Configurações → Aplicativo Android, gerar uma chave, copiá-la, habilitar o acesso e salvar. Trocar a chave encerra as sessões anteriores.
2. Em Usuários e permissões, cada conta precisa estar ativa e marcada como técnico, com senha própria e as permissões desejadas.
3. Instalar o APK. Na engrenagem da tela de login, configurar o endereço completo da agenda e a chave. Endereço recomendado, dentro ou fora da empresa: `https://agenda.cominformatica.com`. Os endereços internos `http://10.1.1.6:8019` e `http://100.109.225.93:8019` permanecem apenas para manutenção e uso controlado na rede/VPN.
4. Entrar com a conta individual. A conexão em segundo plano começa automaticamente; permitir notificações e localização. A disponibilidade operacional é definida pelo administrador em Usuários e permissões.

HTTP é aceito somente para IPs privados/VPN. Um DDNS público deve usar HTTPS com certificado válido. A chave do aplicativo não é a chave da API da loja. O aplicativo não grava a senha; chave, sessão e cache usam AES-GCM com chave no Android Keystore, sem backup automático.

## Operação

- Gerência de consulta ao lado do nome: agenda diária da equipe com filtro de técnico, reservas/ausências, equipe em campo e serviços, pela permissão `view_team`. Frota mantém suas permissões independentes. Lista nativa paginada, consultas em segundo plano e sem baixar fotos ou relatórios completos. Notificações de outro técnico abrem a consulta gerencial, nunca sua fila offline de execução.
- Clientes no aplicativo exigem `mobile_view_clients`, desabilitada por padrão inclusive para administradores. A consulta permite nome/código, endereço, telefone e horários/plantão/observação, sem edição e sem consultar a API da loja. Não concede agenda da equipe nem administração de clientes. Snapshots da última consulta ficam criptografados por conta, limitados a 24 horas e identificados como consulta anterior, sem afirmar situação em tempo real; acesso negado pelo servidor remove a consulta local correspondente.
- Combustível da frota usa cinco opções nativas com tanque preenchido e seleção única. A abertura do formulário não presume um nível; rascunhos e tentativas já enviadas mantêm seus valores e bloqueios.

Agendamentos com vários técnicos oferecem Iniciar sozinho ou Iniciar em conjunto antes do primeiro início/deslocamento. Sozinho separa uma O.S. por técnico, com assinatura, conclusão e cobrança próprias. A partir de 1.9.14, também permite iniciar sozinho sem conexão após baixar o agendamento atualizado; a escolha e os registros ficam na fila criptografada e são associados à O.S. individual ao reconectar. Em conjunto mantém uma O.S. com texto, checklist, assinatura, anexos e conclusão compartilhados. Escolha e etapas conjuntas exigem conexão; a escolha fica desabilitada quando outro integrante não tem comunicação recente com o servidor. Presença tem uma janela de detecção, não identifica instantaneamente a queda de rede. Rascunhos são preservados e conflitos exigem revisão explícita. [Regras de consistência](../docs/execucao-colaborativa.md).

- A identificação exibida nas telas e no compartilhamento é a mesma da agenda e dos relatórios, com zeros à esquerda e letras opcionais. IDs técnicos são mantidos somente nas chamadas da API e na fila local.
- Senha de login oculta inicialmente, com ícone de olho lateral para mostrar/ocultar sem apagar o texto; a senha não é salva pelo aplicativo.
- Engrenagem compacta no cabeçalho; navegação por dia com anterior, próximo, calendário e Hoje. Atendimentos e encerramentos pertencem estritamente ao dia selecionado; pendências antigas ficam em seção recolhida separada. O acesso aos anexos fica dentro do card correspondente.
- Telefones oferecem ligação ou WhatsApp; e-mail abre o aplicativo de correio e endereço oferece abertura no mapa. São ações confirmadas pelo técnico.
- Telefones múltiplos são interpretados separadamente com libphonenumber, sem modificar o cadastro de origem. Cada número tem sua própria linha e ações; formatos repetidos do mesmo número são deduplicados. Sem DDD, somente ligação é oferecida, sem inventar DDD para WhatsApp. Campos vazios ou inválidos não geram atalhos. Ramais não são concatenados ao número do WhatsApp.
- Assinatura somente em tela cheia, sem superfície de desenho na página de conclusão. A confirmação de coleta aparece abaixo do botão; cancelar preserva a assinatura anterior.
- CPF/RG/CNPJ do recebedor é opcional quando desobrigado em Configurações → Aplicativo e conclusão, independente da assinatura. Documento preenchido é validado mesmo quando opcional. A versão 1.9.4 usa a política baixada também offline; sem a informação em cache antigo, atualizar a agenda antes de concluir sem documento.
- Entrega do relatório definida no web, globalmente ou por serviço: e-mail automático, escolha do técnico ou não enviar. Na escolha, WhatsApp abre o compartilhamento nativo de um PDF externo, com fotos e assinatura conforme as seções habilitadas. O envio final depende da confirmação no aplicativo de destino; não há automação do WhatsApp pessoal.
- Detalhes compactos separados em agenda, cliente/local, serviço, solicitação, execução, fotos, valores e histórico; títulos contrastantes e solicitação com borda leve, sem bibliotecas adicionais.
- Troca de tipo de serviço em atendimentos próprios abertos, com confirmação e aplicação automática da tarifa do cadastro. Permissão própria habilitada por padrão e configurável em Usuários e permissões; não libera alteração livre de preços nem reagendamento.
- Prévia da foto antes do envio com Manter, Tirar outra ou Cancelar. Manter abre a descrição opcional; fotos antes/depois podem ser enviadas sem concluir o atendimento e sem perder o rascunho da conclusão. A descrição substitui o nome do arquivo, com Foto 1, Foto 2 etc. como alternativa. Cada técnico pode editar a descrição e retirar suas próprias fotos enquanto o atendimento estiver aberto, conforme permissão. Administração pode gerenciar fotos de outros autores; evidências encerradas permanecem preservadas.
- Assinatura ampliada em tela cheia e horizontal, com Cancelar, Limpar e Aceitar; cancelamento preserva a assinatura anterior.
- Borda azul no atendimento atual/em execução; vermelha no agendamento atrasado. Lista de clientes com divisórias; seleção recolhe a busca e mostra nome/endereço abaixo, com ícone para trocar.
- Buscas de clientes locais e da loja usam linhas com código/nome em destaque, endereço separado, espaçamento vertical e divisórias contrastantes nos dois temas. O teclado é recolhido ao abrir a lista; linhas longas crescem sem cortar os dados, e resultados extensos usam uma única rolagem nativa com reciclagem de linhas.
- Desconto do serviço em reais ou porcentagem, no agendamento ou atendimento, conforme permissão e limite definidos no web. Serviços por hora mostram tarifa, subtotal, desconto, total estimado e minutos faturados; pausas não são cobradas.
- Temas claro/escuro também nos seletores, calendários e janelas nativas. Erros e validações exigem confirmação em uma janela com OK, independentemente da rolagem.
- Busca local e da loja com código, nome e endereço completo do cliente. Data, horário, endereço e status têm diferenciação visual na lista de atendimentos.
- Ícone de anexos nos atendimentos com evidências; fotos são abertas em tela cheia por conexão autenticada, com zoom por dois dedos, toque duplo e arraste. A resolução decodificada é limitada para reduzir memória. PDFs permanecem disponíveis pela agenda web.
- O botão Hoje fica à esquerda da seta de próximo dia; seu espaço é reservado mesmo quando oculto, mantendo as setas na mesma posição.
- Preferências de entrega do cliente prevalecem sobre serviço e empresa. WhatsApp abre o compartilhamento do PDF após concluir e exige confirmação do destinatário no aplicativo de destino.
- Consulta dos próprios atendimentos por dia, com horários no fuso America/Sao_Paulo, status e pendências. Concluídos/cancelados são consultados somente ao abrir a seção de histórico.
- Tela inicial com agenda, atualização, novo atendimento e engrenagem; indicador de conexão online/offline.
- Relógio à esquerda do nome na lista e nos detalhes dos atendimentos e na seleção do cliente: verde aberto, amarelo plantão, vermelho fechado. Abre diálogo compacto com dias, períodos e botão Fechar, usando os horários já sincronizados mesmo offline.
- Seleção dos horários do expediente da agenda, no mesmo intervalo do dia no sistema web. Horário livre mostra só a hora; horário ocupado mostra o atendimento ou a reserva. Personalizado continua no final, para um horário fora do expediente. Conclusão antecipada libera o restante do intervalo previsto.
- Novo atendimento: busca local ou importação da API da loja, serviço e preço do catálogo, data/hora, duração e solicitação. Criação depende da permissão do técnico.
- Edição, reagendamento e cancelamento aparecem apenas quando autorizados; o servidor também valida as permissões.
- Deslocamento com seleção de veículo, início, pausa, retomada e conclusão. Carros ocupados exibem o técnico responsável; a seleção de um carro ocupado permite solicitar entrega, sem iniciar ou reservar uso simultâneo. O responsável recebe aviso e um card com borda violeta, técnico solicitante, cliente e horário. A liberação exige confirmação e localização conforme a política; preserva o uso no histórico e não encerra o atendimento. O solicitante deve conferir a disponibilidade novamente antes de iniciar. A seleção pode ser desabilitada globalmente ou por usuário, sendo habilitada por padrão.
- Fotos antes/depois usam somente a câmera por padrão. Importar imagens da galeria exige a permissão individual `gallery_photos`. As imagens são reduzidas para diminuir tráfego e memória. Uma foto pendente da câmera pode ser reenviada ao reabrir o atendimento. O envio só é confirmado após resposta do servidor. Versões antigas sem declaração de origem precisam atualizar para enviar fotos.
- O microfone nos campos de conclusão permite ditar, revisar e inserir texto com o reconhecedor nativo Android. Sem API paga da Agenda; disponibilidade e necessidade de internet dependem do serviço de voz instalado. Não escuta em segundo plano.
- Correções textuais de relatórios concluídos e desfazer início incorreto têm permissões independentes, desabilitadas por padrão para técnicos. Exigem motivo e preservam evidências e histórico. Editar instruções durante deslocamento ou atendimento notifica o responsável.
- Conclusão com relato, observações internas, recebedor/documento, checklist e assinatura desenhada. Regras de foto/checklist/assinatura são configuradas no web e impostas pelo servidor.
- Checklist em uma área única com borda, altura automática, perguntas completas e opções Sim/Não visíveis com alvos grandes. Perguntas numeradas e sinalização de obrigatoriedade; nenhuma resposta é selecionada automaticamente. Rascunhos anteriores conservam Sim/Não e itens sem resposta.
- Rascunho criptografado da conclusão preserva textos, checklist e assinatura ao voltar ou adicionar fotos. A confirmação de conclusão continua dependendo do servidor.
- Valores adicionais com descrição, valor e confirmação de recebimento. Adicionar, editar e confirmar recebimento são permissões independentes. Cobranças pendentes impedem a conclusão; cobranças confirmadas e atendimentos encerrados não podem ser alterados.
- A localização é solicitada nas transições e periodicamente durante um atendimento ativo, inclusive pausa. Fora de atendimento ativo não há coleta periódica. São registrados posição, precisão estimada e horário da amostra; GPS não garante posição exata.
- Relatórios entram na fila ao concluir, quando habilitados. Sem SMTP configurado permanecem pendentes; nunca são apresentados como enviados.

## Avisos e limitações de execução

Na versão 1.10.10 (código 42), o cabeçalho identifica o carro atual junto ao nome do usuário, com adaptação para telas estreitas e projeção de retiradas/devoluções offline. A consulta inicial da frota alimenta essa identificação mesmo antes de abrir o painel. A atualização preserva o pacote, nome, assinatura e dados criptografados anteriores.

Na versão 1.10.9, a confirmação de conciliação da frota já contém a situação canônica dos carros. O celular salva essa situação antes de retirar o registro da fila, inclusive quando perde conexão imediatamente após a confirmação. O histórico compacto não duplica o cadastro da frota em cada entrada. Mudanças de responsável com horários iguais após conciliação continuam reconhecidas pelas regras de checklist.

Na versão 1.10.8, iniciar deslocamento ou atendimento direto integra a seleção de carro à frota e retorna à etapa original após a retirada/inspeção. As regras de checklist diário e de troca de responsável são independentes e começam desabilitadas. A fila da frota continua independente da execução; uma escolha explícita sem carro não é substituída automaticamente por um vínculo posterior. O carro escolhido é apresentado no registro local durante o envio; evidências recebidas depois complementam o histórico sem reescrever versões e horários da execução.

Datas operacionais usam o horário de São Paulo sem o horário de verão abolido em 2019, inclusive em aparelhos antigos com base de fuso desatualizada. A compatibilidade afeta a apresentação e os limites de dia da agenda, não altera relógio, GPS ou instantes armazenados.

Notificações de atendimentos identificam O.S., cliente, horário e técnico, com o autor da alteração quando diferente do responsável. Iniciar, pausar ou concluir o próprio atendimento não gera autoaviso redundante. Destinatários pessoais, respostas, participantes e permissões gerenciais são preservados; notificações gerais continuam dependendo da opção de gerência, inicialmente desligada. O histórico da frota usa seções e o mesmo visualizador nativo ampliável de fotos.

Na versão 1.10.5, um snapshot atualizado sem operações de negócio pendentes inicia uma nova referência local, sem manter a cauda de uma execução já confirmada. O servidor também aceita tickets assinados mais novos que recibos antigos, preservando a sequência, os horários originais, a idempotência e os conflitos reais. GPS não bloqueia etapas, troca de serviço ou desfazer início. Fotos novas ficam disponíveis depois de iniciar o atendimento, inclusive durante pausa posterior; fotos e filas anteriores não são apagadas.

O canal interno consulta o servidor a cada 30 segundos por padrão, ajustável entre 15 e 300 segundos. Usa um serviço de primeiro plano iniciado automaticamente após login/reabertura, com notificação persistente. Não depende de Firebase nem de navegador. Não é FCM/push instantâneo: rede, VPN, Doze e restrições do fabricante podem atrasar os avisos. Após reiniciar, atualizar ou forçar parada, abrir novamente o aplicativo. A administração controla a disponibilidade operacional; o técnico não possui um botão para mudá-la, mas o Android mantém seus próprios controles de interrupção de aplicativos.

O web exibe presença estimada, última consulta do aplicativo, início da conexão observada e última consulta em segundo plano. Esses indicadores confirmam comunicação com o servidor, não garantem que uma notificação tenha sido vista.

Avisos de agendamentos são agrupados em uma notificação atualizável, evitando acumular dezenas de avisos e atingir o limite de notificações do Android. A lista completa continua disponível na agenda.

Na versão 1.9.12, tocar no aviso de atualização abre a escolha Atualizar agora/Depois; o download é conferido por tamanho, SHA-256, pacote, versão e certificado antes da confirmação de instalação do Android. Avisos de atraso identificam cliente e horário, abrem o atendimento correspondente e oferecem iniciar deslocamento, iniciar atendimento ou enviar aviso à administração. Uma ocorrência de atraso é avisada uma vez por atendimento/horário na conta atual.

Avisos à administração são persistidos criptografados antes do envio, com UUID idempotente e horário original. Possuem canal independente da execução, fotos e GPS; falhas de rede mantêm a mensagem para nova tentativa sem bloquear atendimentos. A tela Meus avisos permite conferir envio e respostas. Aceitar/Entrar em contato registra usuário e horário da resposta, com identificação do cliente e agendamento na notificação do técnico. No web e monitor, somente usuários com a permissão explícita Receber e responder avisos dos técnicos recebem esses avisos; ela começa desabilitada inclusive para administradores.

O histórico web distingue recebimento do aviso de agendamento e download do atendimento no aplicativo. O recibo só é criado após confirmação explícita do celular; consulta ao servidor e notificação exibida não comprovam leitura humana. Registros já presentes no cache ao atualizar o APK recebem confirmação sem inventar horário ou demora de recebimento antigos. A confirmação não altera a versão nem a sequência de execução do atendimento.

As setas de dia atualizam a tela pelo cache antes da consulta em segundo plano, descartando respostas de dias já abandonados. O cache evita descriptografar todos os atendimentos a cada toque. No agendamento, duração aceita os mesmos períodos predefinidos do web ou HH:MM personalizado, e o total estimado acompanha tarifa fixa/horária, duração e desconto permitido. O valor final continua validado pelo servidor.

Sem internet por vários dias, a fila e os rascunhos dos atendimentos previamente baixados permanecem criptografados entre reinícios. A sessão do servidor dura 30 dias: ao reconectar com sessão vencida, entrar novamente na mesma conta preserva a fila. A autorização offline de cada atendimento dura 60 dias; depois disso exige revisão administrativa, sem descartar as evidências. Alterações conflitantes feitas no web não são sobrescritas. Instalar atualização por cima; não limpar dados nem desinstalar.

O cache criptografado contém ontem, hoje, amanhã e pendências abertas. Etapas, fotos, localização e conclusão são persistidas primeiro no celular, com UUID e sequência por atendimento; o envio confirmado é distinto do registro local. A reconexão retoma automaticamente a fila em segundo plano, com tentativas espaçadas e sem janelas de erro de rede. O ícone Sincronizar agenda à esquerda do indicador é o único controle de sincronização manual; o indicador mostra o estado da conexão e permite conferir conflitos reais. Um manifesto de versões baixa somente registros alterados e remove do cache os registros que saíram do período, preservando trabalho pendente.

Instruções novas são atualizadas silenciosamente sem substituir a execução local. Uma janela aparece apenas se o aplicativo souber que a tarefa mudou e não conseguir obter a atualização. Conflitos reais de valor, horário, responsável ou regras continuam preservados para revisão; um atendimento em conflito não bloqueia os demais. A edição de cadastros, valores, veículos e novos agendamentos ainda depende de conexão e validação no servidor.

O protocolo 3 declara cada foto por UUID, horário, tamanho e SHA-256 antes de enviar seus bytes. Etapas e conclusão usam uma fila leve; os arquivos têm um trabalhador independente, envio binário e retentativas espaçadas. Uma foto lenta não bloqueia os demais registros. O atendimento concluído mostra quantas fotos aguardam envio, no celular e no web; relatórios por e-mail e compartilhamento final aguardam todos os anexos. A fila criptografada existente é migrada sem descarte. O original só é removido do celular após confirmação do servidor.

Mudanças de configuração não rejeitam automaticamente toda a fila: cada operação é validada com as regras atuais. Rejeições de validação/conflito ficam em Agenda → atendimento → Pendências de sincronização do celular, com técnico e horários; são resolvidas após o recebimento confirmado. Falhas de conexão não geram alertas repetidos. A notificação persistente distingue coleta periódica habilitada de coleta pausada por ausência de atendimento em execução; coleta pausada não significa GPS desligado.

Na versão 1.9.3, decisões feitas no web são recebidas na consulta de alterações. A permissão `resolve_mobile_sync` permite analisar, corrigir campos limitados e autorizar uma nova tentativa, ou manter o servidor e arquivar a fila local. Arquivamento preserva o retrato do atendimento, as operações e as fotos criptografadas; não as apresenta como enviadas. O recibo é confirmado somente após a transação local e é repetível após perda de conexão. Dados arquivados saem da fila ativa, não bloqueiam outro atendimento e não são enviados nos relatórios. Instalar a atualização por cima mantém a fila existente; não reinstalar ou limpar dados para resolver conflitos.

Endereços do GPS são resolvidos no servidor, sem atrasar o celular, usando cache de 72 horas e uma consulta externa a cada 30 segundos no máximo. O provedor Photon é configurável por GEOCODER_URL (valor vazio desabilita). Apenas coordenadas são consultadas, sem identificação de técnico/cliente. Disponibilidade e cobertura não são garantidas; o mapa continua disponível pelas coordenadas originais.

## Compilação e novas versões

Ferramentas ficam isoladas na pasta de runtime do projeto; não exigem Android Studio aberto nem alteram o Java do sistema. Linux x86_64: Bash, curl, unzip, tar, OpenSSL, Python 3 e conexão para a primeira preparação.

```sh
./scripts/setup_android.sh
./scripts/build_android.sh release
```

`android/version.properties` contém `versionCode` e `versionName`. Para cada publicação nova, aumentar o código inteiro e atualizar o nome (por exemplo: código 2, nome 1.0.1). A versão do código é a referência usada pelo Android, não a ordem alfabética do nome.

```sh
./scripts/publish_android.sh
```

O publicador compila, valida a assinatura e envia somente o APK/manifesto ao servidor já configurado, sem reiniciar outros serviços. Mudanças no backend/web exigem seu processo de implantação separado. `AGENDA_DEPLOY_HOST` pode substituir o destino SSH padrão. A verificação exige a chave SSH já autorizada.

O APK principal é `PontoCom-Agenda.apk`; versões numeradas ficam em `android/releases`. O manifesto `latest.json` contém código, nome, tamanho e SHA-256. Endpoints de atualização exigem sessão autenticada. O celular verifica SHA-256, pacote, código de versão e o mesmo certificado de assinatura antes de abrir o instalador do Android. A instalação depende da confirmação da pessoa e da permissão de instalar por esta fonte; não é silenciosa.

**Preservar um backup privado da pasta de assinatura do runtime, com o arquivo release.jks e a senha.** A perda da chave impede atualizar as instalações existentes com a mesma identidade. Nunca publicar essa pasta, colocá-la no APK ou copiá-la para a pasta pública do servidor. Não desinstalar o aplicativo para atualizar: instalar a nova versão por cima preserva servidor, chave e sessão.

## Estrutura

- `app/src/main/java/.../MainActivity.java`: telas e fluxos nativos.
- `Api.java`, `Vault.java`: rede, restrição de HTTP e armazenamento seguro.
- `DispatchService.java`, `Gps.java`: avisos e localização limitada ao serviço.
- `SignatureView.java`, `PhotoProvider.java`: assinatura e compartilhamento temporário de fotos com a câmera.
- `AppUpdates.java`, `InstallResultReceiver.java`: download, verificação e instalação assistida por sessão do instalador Android.
- `app/src/androidTest`: integração em emulador com banco exclusivo de QA.

## Testes

### Apresentação e notificações — 1.10.7

Agendar e Avisos usam a mesma altura de 52 dp e larguras equivalentes. A caixa de mensagens agrupa respostas por conversa, com identificação de remetente/destinatário e situação junto ao conteúdo, nos dois temas. A interface carrega conversas e mensagens anteriores em lotes, sem múltiplas rolagens internas.

O sino na Gerência controla os alertas gerais de agenda e frota, desligados por padrão e separados por conta/servidor neste aparelho. A preferência não concede permissões, não altera o web e não silencia os atendimentos próprios, solicitações pessoais de carro, mensagens direcionadas ou atualização do aplicativo. O servidor filtra a entrega e avança o cursor dos avisos silenciados; o aplicativo mantém um canal Android separado para a gerência.

`Notification107Test` verifica dimensões reais dos botões, conversas nos temas claro/escuro, leitura offline restrita à conversa, sino, isolamento de conta e notificações efetivamente apresentadas pelo Android. A suíte também verifica que alertas gerenciais não produzem recibos de entrega de atendimentos de outros técnicos.

### Avisos e fotos da frota — 1.10.6

O contador vermelho do botão Avisos diminui ao abrir a mensagem, não ao abrir a lista. A leitura offline é persistida na conta atual e confirmada na reconexão. A sincronização reconcilia cancelamentos, exclusões, fechamento administrativo e perda de acesso sem inventar confirmação de leitura.

Gerentes de avisos podem selecionar destinatários individuais; técnicos sem essa permissão enviam à administração ou respondem ao remetente. Administração e seleção individual são alternativas, validadas também no servidor.

Fotos capturadas no checklist da frota abrem em tela cheia com pinça, toque duplo e arraste. A prévia usa o arquivo privado local, com decodificação limitada, sem exigir rede nem modificar o original ou o rascunho do checklist.

`Notice106Test` cobre contador, abertura offline, cancelamento/exclusão e ampliação de foto com preservação do rascunho. `ReleaseUpgradeTest` verifica atualização por cima da versão anterior, preservando estado privado criptografado.

```sh
./scripts/build_android.sh debug
./scripts/build_android.sh check
.venv/bin/python manage.py test core --noinput
```

Testes nativos usam o banco exclusivo `agenda_android_qa` e o servidor de QA na porta 8021, nunca a base operacional. O comando `seed_android_qa` recusa outro banco. Emuladores API 23 e 35 cobrem compatibilidade de plataforma; bateria, câmera, GPS físico e avisos com tela apagada precisam de validação nos aparelhos utilizados.

Referências: [distribuição fora da loja](https://developer.android.com/distribute/marketing-tools/alternative-distribution), [serviços de primeiro plano](https://developer.android.com/develop/background-work/services/fgs/service-types), [verificação de desenvolvedor Android](https://developer.android.com/developer-verification/guides). Em aparelhos certificados recentes, a distribuição externa pode exigir etapas adicionais de verificação do desenvolvedor ou instalação avançada; as políticas do Android não são contornadas pelo aplicativo.

## Execução conjunta e fotos — 1.10.14

A escolha conjunta e suas etapas funcionam pela fila offline com autorização assinada previamente recebida. Outro celular sem contato não bloqueia a equipe. A primeira conclusão confirmada prevalece; trabalho antigo superado permanece em arquivo criptografado local. Encerrar minha participação registra horário e observação sem encerrar a O.S. dos demais ou duplicar cobrança.

As ações de foto seguem a execução: antes após iniciar, referências junto às instruções, durante/depois antes de finalizar. Cada etapa aceita múltiplas fotos; descrição não muda categoria. Serviços podem exigir antes e depois. Declarações e arquivos têm envio independente. O visualizador permite ampliar e girar a visualização sem modificar a evidência.

## Contatos e catálogo de valores

A consulta de valores, as notas pessoais, os contatos locais e as regras de anexos estão descritos em [contatos e valores](../docs/contatos-e-valores.md). O catálogo compartilhado é sincronizado no servidor; o Android usa paginação e armazenamento por conta. A equipe apresenta nome, perfil e foto, e a frota administrativa permanece na mesma tela de gerenciamento.
