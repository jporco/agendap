# Validação do aplicativo Android

## Versão

Ponto Com Agenda 1.10.4, código 36. Aplicativo nativo com suporte mínimo ao Android 6.0, API 23.

## Consistência das consultas — 1.10.4

- Data centralizada geometricamente, com espaços laterais iguais e reserva bilateral do botão Hoje. Testes verificam as coordenadas e a ausência de texto cortado, tanto com Hoje visível quanto invisível. Telas estreitas ou fonte ampliada preservam a data completa em duas linhas.
- Diretório de clientes: endereço acionável no mapa, escolha individual de número para ligação ou WhatsApp e e-mail acionável. Ações e interpretação dos números são compartilhadas com o atendimento, sem adivinhar DDD. Os testes interceptam as intenções nativas e verificam endereço e número completos, sem efetuar chamadas reais.
- Funcionamento do cliente organizado em seção própria, com dias da semana, períodos, plantão e observação. No atendimento gerencial, somente o relógio junto ao nome abre os horários sob demanda.
- Detalhe gerencial reutiliza as seções, contatos e apresentação da solicitação do atendimento normal. Continua somente leitura, sem receber assinatura, apresentar dados financeiros ausentes ou conceder autorização de execução e sem gravar atendimentos de outros técnicos no SQLite operacional.
- Android 6 emulado com largura de 320 dp e fonte a 130%; Android 15 emulado com largura de 390 dp. Capturas dos dois temas revisadas, incluindo data, contatos, tabela de horários e detalhe do atendimento. As capturas novas verificam que o aplicativo está em primeiro plano, sem diálogos do sistema sobrepostos.
- Nove regressões de interface e quatro de consulta/offline aprovadas em cada Android. Incluem os contatos originais, relógio, cache sem conexão, notificações de outros técnicos sem contaminar a execução, permissões independentes, temas e navegação. Backend: 35 testes de consulta e frota aprovados em base separada.
- Atualização assinada 1.10.3 → 1.10.4 preservou servidor, token, cache criptografado e rascunho com assinatura sintética no Android 15 emulado. Nome, pacote, suporte mínimo e certificado original mantidos.
- APK oficial: sete testes aprovados para as três correções, GPS não bloqueante, checklist e estabilidade da navegação de dias. As três correções também passaram em rodada independente no Android 6.
- Compilação e análise estática debug/release aprovadas sem erros; avisos não bloqueantes permanecem nos relatórios. Rodadas longas que perderam a conexão do instrumento de testes foram repetidas em lotes menores. Validação em emuladores não substitui uso nos celulares físicos.

Referências: [intenções nativas para mapas e telefonia](https://developer.android.com/guide/components/intents-common) e [acessibilidade Android](https://developer.android.com/guide/topics/ui/accessibility/apps).

## Navegação e permissões — 1.10.3

- Tela inicial com ícones independentes de frota, gerência e clientes. Consultar clientes não habilita gerência; consultar a frota não habilita sua administração.
- Data e Hoje voltaram ao padrão de borda, com espaços de 6 dp e altura visual reduzida. A área de toque conserva 48 dp. Controles mantêm a posição quando Hoje aparece ou desaparece.
- Administração nativa da frota separada da operação do técnico, usando as APIs existentes. Edição por versão, validação no servidor, valores em reais com duas casas, fotos privadas sob demanda e proteção contra repetição cega quando uma resposta de gravação não é confirmada.
- Backend: 27 testes de frota e consulta gerencial aprovados, em base de testes separada, sem alterações no esquema nem nas permissões existentes.
- Android 6 e Android 15 emulados: cinco testes nativos de navegação e permissões aprovados em cada plataforma. Incluem cadastro administrativo, edição versionada de veículo, resolução de avaria, manutenção com custo e leitura autenticada de fotos. Verificação adicional do acesso de um supervisor à administração pela gerência aprovada nos dois emuladores.
- Regressões aprovadas: retirada/checklist/fotos, rascunho sem rede e devolução nos dois Androids; navegação de dias sem deslocar botões, estados visuais, checklist de conclusão e GPS não bloqueante. Atualização oficial 1.10.2 → 1.10.3 preservou servidor, token, cache criptografado e rascunho com assinatura de teste.
- Compilação e análise estática sem erros. Os avisos não bloqueantes de internacionalização e compatibilidade permanecem no relatório. Validado em emuladores; não substitui uso em aparelhos físicos.

Referência de interação: [alvos de toque e acessibilidade Android](https://developer.android.com/guide/topics/ui/accessibility/apps).

## Refinamento visual — 1.10.2

- Agenda pessoal e gerência usam texto, borda e faixa lateral para diferenciar agendado (azul), atraso (vermelho), deslocamento (âmbar), atendimento (turquesa), pausa (violeta), conclusão (verde) e cancelamento (neutro). A indicação de atraso não altera o estado persistido.
- Ícones vetoriais, navegação inferior com rótulos, botões sem sombras, ações compactas, mensagens vazias recolhidas e espaçamento consistente. A frota usa os mesmos controles; o combustível adapta cinco opções nativas para uma linha ou grade 3+2, sem inventar seleção inicial.
- Lista gerencial reutiliza itens e textos. Os ensaios de 500 vinculações reutilizadas ficaram entre 28 e 110 ms nos emuladores; não constituem medição de fluidez em aparelho físico. Nenhuma biblioteca, consulta de rede ou animação contínua foi adicionada.
- Quatro testes de gerência/interface aprovados em Android 6 e Android 15 emulados, incluindo isolamento da execução, permissões, cache offline, temas, estados, contraste mínimo 4,5:1 das etiquetas, ausência de rótulos truncados no menu e alvos de toque de pelo menos 48 dp. Android 6 validado com largura de 320 dp e fonte ampliada para 130%.
- Retirada, checklist, combustível, fotos, rascunho offline, reconexão e devolução aprovados nos dois emuladores. A posse continua dependendo da confirmação do servidor.
- APK oficial: seis testes aprovados para gerência/interface e GPS não bloqueante. Atualização assinada 1.10.1 → 1.10.2 preservou token, servidor, atendimento em cache e rascunho com assinatura de teste. Pacote, nome e certificado original mantidos.
- Compilação e análise estática aprovadas, sem erros; os avisos não bloqueantes permanecem registrados. Câmera real, bateria, desempenho e instalação nos celulares físicos precisam de validação em campo.

Referências de implementação: [indicadores de estado do Carbon](https://v10.carbondesignsystem.com/patterns/status-indicator-pattern/) e [renderização Android](https://developer.android.com/topic/performance/rendering/overdraw).

## Frota integrada — 1.10.0

- Backend: 429 testes aprovados, incluindo concorrência de retirada, preservação dos usos anteriores, permissões, fotos privadas, trabalho offline e encerramento independente da posse do carro.
- Web: 16 testes aprovados para frota, ícones, notificações, temas, tela estreita e regressões de clientes, grupos, histórico e valores adicionais.
- Android 6 e Android 15 emulados: retirada com checklist e fotos, persistência de rascunho, desconexão, reconexão, devolução e abertura da frota pela notificação aprovados na variante isolada.
- Android 15 emulado: instalação da versão oficial 1.10.0 por cima da 1.9.14 oficial, com certificado original, nome e pacote preservados. Token armazenado, cache criptografado e rascunho com assinatura de teste permaneceram disponíveis após a atualização.
- A variante de testes usa identidade separada; a distribuição oficial continua sendo Ponto Com Agenda, pacote `br.com.pontocom.agenda`.
- Análise estática da versão release aprovada. Câmera, bateria, rede móvel e instalação nos aparelhos físicos permanecem sujeitos à validação em campo.

## Execução por equipes e períodos offline

- Backend: 362 testes aprovados. Incluem O.S. individuais independentes, encerramento conjunto idempotente, proteção de assinatura/financeiro, autorização por integrante, conflito de edição por campo/checklist, cache de atendimento ativo fora da janela e edição de reservas.
- Navegador headless: reserva editada nos temas claro/escuro preserva autor/criação; agenda identifica os modos; ícone único de endereço consulta automaticamente e não importa respostas ausentes, ambíguas ou de versão divergente; lateral usa somente o controle superior. Corrigida corrida de inicialização do acervo que podia retornar à página 1 após clicar rapidamente na próxima página.
- Android 15: três testes de colaboração aprovados, incluindo início individual sem iniciar a outra O.S., preenchimento conjunto entre dois autores, conflito de texto, anexos dos dois técnicos, assinatura e conclusão para todos. Três toques reais avançaram três dias mesmo com armazenamento bloqueado artificialmente; controles não foram recriados.
- Offline prolongado: testes do servidor simulam autorizações de 3, 7, 35 e 61 dias. Registros de 3 dias preservam os horários originais; sessão vencida exige novo login, mas permite reenviar autorização válida de 35 dias. Acima de 60 dias exige revisão administrativa e preserva a pendência. Alteração financeira ocorrida durante a desconexão não é sobrescrita.
- Android 6 e Android 15: fila, foto e assinatura sobreviveram a reinícios do processo e falhas de conexão; sessão inválida e novo login da mesma conta não descartaram os dados. Reconexão enviou conclusão e anexo sem duplicar. Testes usam servidor de QA indisponível, não a produção. Nove regressões de agendamento, avisos e GPS passaram em cada plataforma.
- Corrigida a ordem da fila: declarações leves de fotos e recebimentos precedem o encerramento, inclusive quando fotos são opcionais. Bytes continuam no trabalhador separado; GPS é processado por último. Não se autoriza anexar novas evidências arbitrárias após conclusão.
- Análise estática e APK assinado com o certificado original aprovados. Testes acelerados de datas não equivalem a manter um aparelho físico dias sem conexão; bateria, armazenamento, fabricante, câmera e rede móvel continuam sujeitos à validação em campo.
- A rodada web final passou 34 testes, incluindo auditoria, notificações antigas, correção de concluídos, plantão, avisos/monitor, PDF histórico, comparação de endereços, reservas e lateral. O checklist móvel combina a resposta de cada pergunta separadamente, inclusive ao continuar digitando durante uma requisição.

## Limites offline

Somente atendimentos já baixados ficam disponíveis sem rede; a consulta incremental baixa normalmente ontem, hoje e amanhã, além de pendências antigas e execuções ativas. Novos agendamentos, escolha individual/conjunta e etapas conjuntas exigem conexão. Fotos ainda não enviadas por outro integrante desconectado não são visíveis à equipe. Não desinstalar nem limpar dados para atualizar ou resolver conflitos. GPS antigo pode ser descartado como telemetria, sem bloquear a execução nem apagar registros de serviço.

## Histórico 1.9.12: recibos, avisos e agendamento móvel

- Backend: suíte completa com 345 testes aprovada; 26 testes focados repetidos após a última validação de entrada, incluindo recibos explícitos, autorização original de avisos offline, respostas idempotentes, CSRF do monitor e exclusão dos novos vínculos.
- Web: quatro testes do fluxo de avisos aprovados nos temas claro/escuro e monitor, incluindo permissão desabilitada por padrão, aceite, solicitação de contato, revogação e histórico de recebimento. Dezesseis regressões de auditoria, notificações, edição de concluídos, plantão, acervo antigo e sessão do monitor aprovadas. Os testes de plantão foram ajustados para não exigir expediente no domingo.
- Android 15 em emulador: dez testes aprovados para duração personalizada, tarifa/desconto, apresentação dos serviços, navegação de dias sem espera de rede, criptografia/isolamento dos avisos, notificação de atraso, envio real ao servidor de QA, preservação na atualização e regressão de GPS independente.
- Atualização em emulador: notificação real abriu Atualizar agora/Depois, baixou APK de QA com o mesmo certificado, verificou integridade e abriu a confirmação do Android. Instalação confirmada no emulador, com sessão e aviso criptografado preservados. O teste usa a versão de depuração anterior e um APK de QA mais novo em `androidTest/assets/candidate-update.apk`; esse arquivo não integra o APK de produção.
- A execução exploratória de `UiDetailsTest` não foi aprovada: uma asserção de histórico visível falhou e o teste de fotos dependia da fixture ausente `qa-photo-job`. Esses resultados não foram contabilizados como aprovação da interface completa. O trecho de apresentação do histórico permanece inalterado nesta versão.
- APK de produção compilado com a chave original. Desempenho, sensores, consumo de bateria e notificações com tela apagada nos aparelhos físicos continuam pendentes de validação operacional.

## Sincronização de dados e anexos

- Backend: 156 testes aprovados; 13 testes específicos de mídia diferida/reconciliação repetidos após o ajuste de mensagens.
- Web: diagnóstico de rejeição e fotos pendentes aprovados nos temas claro/escuro em navegador headless.
- Android 6 e Android 15: migração aditiva do SQLite, fila antiga de fotos sem hash, conclusão recebida antes dos bytes, envio adulterado rejeitado, retentativa sem duplicação e navegação sem alertas de rede aprovados; quatro testes por plataforma.
- Fotos são declaradas por UUID/tamanho/SHA-256 e enviadas depois por trabalhador independente. O atendimento mostra arquivos pendentes; envio de relatórios aguarda todos os anexos.
- Alteração de preferência de entrega não bloqueia toda a fila. Regras atuais de assinatura, fotos, localização e checklist permanecem obrigatórias.
- Pendências 400/403/409 são consultáveis no detalhe do atendimento web, com motivo, técnico e horários, sem guardar credenciais ou imagens no diagnóstico.
- Notificação sem atendimento ativo indica coleta de localização pausada, não GPS desligado. Sensores físicos permanecem sujeitos à validação em campo.

## Sincronização silenciosa

- Backend: 124 testes aprovados, incluindo manifesto incremental, replay idempotente, proteção financeira, tipos de contrato, endereços GPS e limpeza com backup.
- Web: configuração global de contratos, associação local, ocultação em modo API e manutenção dos fluxos de e-mail, horários comerciais, histórico GPS e correção de atendimento concluído aprovadas em navegador headless.
- Android 6 e Android 15: fila enviada automaticamente em segundo plano, navegação sem diálogos de conexão e atualização silenciosa de instruções aprovadas em emuladores.
- Android 6 e Android 15: apenas o botão laranja Atualizar agenda para sincronização manual; ícone adicional ausente, status da conexão preservado.
- Queda real do servidor de QA, reinício do processo móvel e resposta perdida no envio exercitados sem duplicar fotos ou conclusão.
- APK assinado com o certificado original; análise estática e compilação aprovadas. Validação em aparelho físico permanece pendente.

## Resultados históricos

| Verificação | Resultado |
| --- | --- |
| Backend: autenticação, permissões, horários, cobrança por hora, pausas, descontos, numeração, relatórios, veículos, GPS, atualização e fotos | 70 testes aprovados |
| Navegador headless: agenda, arraste, confirmação estreita, horários extras, configurações, clientes e fotos | 11 testes aprovados em etapas isoladas |
| Diálogos centrais e altura conforme conteúdo; telas de 1440, 1366 e 390 pixels | Aprovado; sem rolagem horizontal e sem rolagens internas por coluna |
| Detalhe do atendimento e aba Valores | Aprovado em QA e no servidor operacional; formulário e detalhe centralizados |
| Notificações limitadas a 48 horas, sem apagar histórico | Aprovado em teste do servidor |
| Seleção de carros sem indicação prévia, carro ocupado com responsável, solicitação e entrega | Aprovado nos emuladores Android 6 e Android 15 |
| Permissão global e individual de seleção de veículos | Aprovada na API e configuração global na web; habilitada por padrão |
| Liberação de veículo com GPS recente e histórico no relatório encerrado | Aprovada; versão antiga, GPS ausente/antigo e execução simultânea rejeitados |
| Assinatura em tela cheia horizontal: cancelar, aceitar e restaurar orientação | Aprovado em Android 6 e Android 15 |
| Borda azul de atendimento atual e borda vermelha de atraso | Aprovado em Android 6 e Android 15 |
| Cliente selecionado: busca recolhida, endereço abaixo e ícone para trocar | Aprovado em Android 6 e Android 15 |
| Envio independente de relatório interno e omissão de seções | Aprovado com backend de e-mail em memória; sem envio externo |
| Configurações Android na interface web: salvar e recarregar | Aprovado em teste automatizado |
| Compilação da interface web | Aprovada |
| Agenda compacta: atualização automática, arraste exato, confirmação, personalização e modo monitor | Aprovado em navegador headless |
| Agenda em tela pequena e empilhamento conforme quantidade de técnicos/largura | Aprovado em navegador headless |
| Fluxo nativo em emulador Android 6 e Android 15 | Aprovado |
| Rascunho de conclusão: textos, documento e assinatura ao retornar | Aprovado em Android 6 e Android 15 |
| Início automático da conexão após login/reabertura | Aprovado nos testes nativos |
| Nova atribuição com aplicativo em segundo plano, Android 6 | Notificação recebida |
| Atualização 1.1.2 → 1.2.0 pelo instalador Android 6 | Aprovada após confirmação |
| Configuração e sessão após atualização | Preservadas |
| Download adulterado | Rejeitado por verificação de integridade |
| Cobranças pendentes e repetição de inclusão de valores | Validadas no servidor, sem duplicação |
| Avisos acumulados | Agrupados; consulta paginada sem pular registros |
| Erro de preenchimento e sessão revogada | Conexão permanece online para erro de validação; rascunho descartado ao revogar a sessão |
| Assinatura do APK de distribuição | Validada |
| Análise estática Android | Sem erros; há avisos não bloqueantes |
| Seletores e avisos com OK: temas claro/escuro e formulário rolado | Aprovados em Android 6 e Android 15 |
| Endereço visível na seleção local do Android e nos resultados local/API da web | Aprovado |
| Data e horário com cores distintas; abertura autenticada de fotos no aplicativo | Aprovada em Android 6 e Android 15 |
| Veículo identificado por nome/placa ao passar o mouse; ícone de anexo abre fotos | Aprovado em navegador headless |
| Consulta real à API da loja após implantação | 20 resultados com endereço principal completo |
| APK publicado no servidor | Versão 1.3.0; assinatura original preservada e SHA-256 idêntico ao artefato validado |

Onze testes de navegador cobrem agenda, arraste, adaptação à largura, configurações Android, clientes, endereços e fotos. As etapas de integração são isoladas para respeitar o limite real de autenticação. A contagem de anexos nas listagens é pré-carregada em lote; arquivos continuam sujeitos à autenticação e à visibilidade do atendimento.

Os testes nativos usam banco de QA isolado. O fluxo exercitado inclui autenticação, criação de atendimento, veículo, deslocamento, pausa, retomada, início, foto, assinatura e conclusão. Localização e imagens de teste não comprovam comportamento de sensores físicos.

## Execução individual offline — 1.9.14

Emuladores Android 6 e Android 15, com servidor QA desligado durante o trabalho: escolha individual, início, recebimento de valor extra, foto e assinatura preservados na fila. Novo processo e reconexão confirmam a O.S. própria do técnico adicional, com foto, recebimento e conclusão sem duplicação. Nenhuma etapa depende de GPS.

Android 15: técnico original já em execução individual, disputa com escolha conjunta preservada como conflito, troca de identificador com formulário aberto e disponibilidade conjunta após contato autenticado da equipe. Diálogo mantém a opção individual habilitada e a conjunta desabilitada quando offline ou sem contato recente do colega.

Testes do servidor verificam autorização antiga, autoria, repetição da escolha com a mesma autorização, separação dos recebimentos, mudanças comerciais, veículo/recebimento alterado após separação e conflito com execução conjunta. Não substituem testes de bateria, rede e sensores em aparelhos físicos.

Falha simulada na primeira gravação do estado de sincronização reproduziu o bloqueio permanente do trabalhador. A inicialização protegida por `try/finally` libera o bloqueio após a mesma falha, mantendo a fila. Testes controlados interrompem a recuperação automática apenas no emulador e a restauram ao concluir; o Android 15 pode reenviar `BOOT_COMPLETED` ao reabrir um aplicativo após forçar parada.

Referências: [ciclo de vida de JobService](https://developer.android.com/reference/android/app/job/JobService) e [estado de aplicativos parados no Android 15](https://developer.android.com/about/versions/15/behavior-changes-all#stopped-state).

## Validação pendente no aparelho

- Câmera frontal/traseira, orientação e envio das fotos.
- Precisão e tempo de aquisição do GPS em campo.
- Assinatura desenhada com o dedo e legibilidade do relatório.
- Avisos com tela apagada, economia de bateria e VPN móvel.
- Consumo de bateria e memória durante uma jornada.
- Instalação e atualização em modelos físicos utilizados pela equipe.
- Entrega real de e-mails após configuração do SMTP.

## Condições operacionais

O acesso móvel depende de habilitação nas configurações, chave própria do aplicativo e contas técnicas com senha. A consulta de novidades usa serviço de primeiro plano e intervalo configurável; não é push instantâneo. Após reiniciar ou atualizar, o aplicativo deve ser aberto para reconectar automaticamente. Disponibilidade operacional é controlada no web. Presença e última consulta indicam comunicação observada, não leitura de notificações.

Etapas, fotos, localização e conclusão de atendimentos previamente sincronizados podem ser registradas offline e enviadas posteriormente pela fila criptografada. Novos agendamentos e alterações de cadastro/valores/veículos ainda exigem validação online. Em acesso externo, usar HTTPS com certificado válido. A chave privada de assinatura deve permanecer em backup privado para permitir futuras atualizações sem reinstalação.

## Galeria de atendimento 1.10.17

A entrada Fotos do atendimento reúne Início, Durante, Depois e Todas em uma tela com uma única lista reaproveitável. Referências do agendamento são exibidas abaixo das instruções e também agrupadas na galeria; a classificação independe da descrição da foto. O formulário de conclusão mantém seu rascunho ao entrar e voltar das fotos.

Miniaturas são geradas no servidor em até 240 px sem alterar a evidência original. O aplicativo limita o cache em memória a 4 MiB e o cache criptografado em disco a 64 imagens; duas tarefas carregam as miniaturas. A foto completa é obtida ao abrir, com zoom e rotação. Miniaturas já guardadas e evidências locais continuam consultáveis sem rede; imagens completas remotas ainda não obtidas exigem conexão.

Referência: [Android: carregar bitmaps em tamanho adequado](https://developer.android.com/topic/performance/graphics/load-bitmap).
