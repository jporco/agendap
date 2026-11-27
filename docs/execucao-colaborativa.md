# Execução individual e em conjunto

## Regras de negócio

A escolha aparece antes do primeiro deslocamento ou início em agendamentos com vários técnicos. Registros históricos recebem `execution_mode=legacy`, sem reabertura ou alteração de evidências.

- Individual: uma O.S. por técnico, com numeração, assinatura, conclusão, horários e cobrança próprios. Planejamento, tarifa/desconto e extras previstos são copiados; recebimentos já registrados, assinatura e execução não são duplicados. O veículo original fica apenas na O.S. do responsável original. A confirmação informa as cobranças independentes.
- Em conjunto: uma O.S., uma cobrança e um encerramento para a equipe. Qualquer integrante autorizado pode iniciar etapas e concluir. Fotos preservam autor e horário individuais. A O.S. identifica toda a equipe.
- Não há conversão automática após a escolha, recombinação ou separação de evidências iniciadas. Agenda e monitor identificam Conjunto/Individual. O gradiente conjunto difere do agendamento ainda sem modo definido.

## Consistência e conectividade

A escolha exige permissão de execução, pertencimento à equipe e integrantes ativos. A presença dos outros celulares é informativa: ausência de contato não impede começar em conjunto. O APK 1.10.14 pode escolher e executar em conjunto sem conexão após receber uma autorização assinada desse agendamento. A escolha entra antes das etapas na fila criptografada; reconexão preserva UUIDs, horários originais, fotos e rascunhos.

Individual conserva uma O.S. por técnico. O servidor serializa escolhas sob transação, sem retirar as restrições PostgreSQL. Uma escolha individual já confirmada mantém sua separação. Quando a equipe já confirmou execução conjunta, um estado anterior de outro aparelho não divide nem reabre a O.S.: o servidor devolve a situação canônica e o celular arquiva a fila superada e seu rascunho de forma criptografada, sem apagar fotos. Alterações comerciais ou de integrantes continuam protegidas por revisão e autorização.

Etapas conjuntas repetidas são recebidas sem repetir o evento ou retroceder o estado. A primeira conclusão confirmada permanece definitiva. Fotos de uma execução conjunta conhecida, capturadas antes da conclusão, podem chegar depois; declarações e bytes têm confirmações independentes. Os relatórios finais aguardam os arquivos declarados. Um celular sem contato não torna suas fotos desconhecidas disponíveis aos demais: elas aparecem após envio.

Cada integrante pode encerrar apenas sua participação, com horário e observação. Os demais continuam na mesma O.S. e cobrança. A saída pode ser registrada offline e chegar após a conclusão, preservando os horários de registro e recebimento. O integrante deixa de aparecer em execução, de enviar GPS do atendimento e de ocupar seus limites de tarefas simultâneas; a responsabilidade pelo carro não é transferida. Se todos saírem simultaneamente sem conexão, um integrante ainda pode concluir o registro da equipe.

O formulário compartilha alterações online por comparação de campos e respostas. Edições concorrentes do mesmo campo preservam o rascunho e oferecem resolução explícita enquanto conectado. Sem rede, o preenchimento fica salvo localmente e a conclusão pode entrar na fila. Na reconexão, textos independentes são combinados; divergências conservam também a versão anterior no recibo. Assinatura e documento não são exibidos em auditoria de campos. O estado encerrado não é sobrescrito por outra conclusão atrasada.

## Finalidade das fotos

Agendamento/referência, antes, durante e depois são categorias explícitas; texto da descrição não muda sua finalidade. Múltiplas fotos e capturas intercaladas permanecem na categoria selecionada. Evidências anteriores sem categoria de execução conhecida continuam como anexos anteriores, sem classificação presumida.

O serviço pode seguir o mínimo global ou exigir pelo menos uma foto de antes e uma de depois. A autorização assinada conserva a regra recebida para uma visita offline; ativar a exigência posteriormente não obriga recriar uma foto anterior ao serviço. O mínimo global continua validado. A conclusão considera arquivos recebidos e declarações persistidas, distinguindo pendências de envio. O visualizador Android amplia e gira apenas a visualização, sem alterar a evidência armazenada.

## Navegação e controles

As setas Android conservam os botões e alteram imediatamente o dia. Leitura/descriptografia local e contagem de pendências ocorrem fora da thread de interface; gerações descartam respostas de dias abandonados, sem descartar toques. Falha de rede não bloqueia navegação.

Reservas permitem editar técnico, data, início, duração e motivo, com a mesma permissão dedicada. Autor e criação permanecem; versão/auditoria registram edição. Reservas usadas/liberadas, sobreposições e ausências continuam protegidas. O editor substitui o detalhe em uma única janela.

Endereço usa um ícone no cartão: verde equivalente, vermelho divergente, amarelo sem confirmação. Consulta automática com debounce/cancelamento evita respostas de outro cliente. Comparação confere identidade/versão. Importar endereço exige confirmação e não altera outros campos; falha da API não impede agendar. A lateral mantém apenas o controle da barra superior.

## Referências

- [Android: arquitetura offline-first](https://developer.android.com/topic/architecture/data-layer/offline-first): leitura local, trabalho assíncrono e conflitos explícitos. Persistência local e confirmação do servidor são estados distintos.
- [Django 5.2: select_for_update](https://docs.djangoproject.com/en/5.2/ref/models/querysets/#select-for-update): transações e bloqueios. Consultas com relações opcionais usam `of=("self",)` para não bloquear o lado anulável de outer joins.
- [Android: monitorar conectividade](https://developer.android.com/develop/connectivity/network-ops/reading-network-state): estado de rede não substitui a confirmação da requisição ao servidor, inclusive em redes locais e VPNs.
