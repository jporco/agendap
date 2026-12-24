<p align="center"><img src="docs/portfolio/banner.svg" alt="Agenda Ponto Com"></p>

# Agenda Ponto Com

Sistema de gestão operacional desenvolvido para apoiar equipes de atendimento técnico: planejamento, execução, documentação e acompanhamento em uma única plataforma.

**Tecnologias:** Django REST Framework · React · TypeScript · PostgreSQL · Android

## Visão geral

- Agenda compartilhada, ordens de serviço e reservas de técnicos e veículos.
- Execução colaborativa, evidências fotográficas, assinaturas e relatórios.
- Aplicativo Android com fila criptografada offline e sincronização de etapas.
- Permissões granulares, auditoria e integração de cadastros somente para consulta.

## Demonstração

![Agenda Ponto Com — demonstração](docs/portfolio/demonstracao.png)

*Ilustração da interface elaborada para documentação com informações inteiramente fictícias. Não é uma captura do ambiente em produção.*

## Documentação técnica

Sistema de gestão de atendimentos técnicos com agenda compartilhada, controle de acesso, tabela de serviços, veículos e evidências de execução.

Contatos editáveis por permissão, consulta local de valores da loja e favoritos/notas por conta: [regras e integração](docs/contatos-e-valores.md).

## Tecnologia

- React e TypeScript para a interface; Vite para desenvolvimento e compilação.
- Django 5.2 LTS e Django REST Framework para a aplicação e API.
- PostgreSQL 17 para persistência e restrições de conflito de horários.
- Arquivos privados para anexos e assinaturas; acesso condicionado à autenticação.

## Funcionalidades implementadas

- Agenda diária por técnico, semanal e mensal; busca, filtros, criação, edição, arrastar para outro dia/horário/técnico, reagendamento e cancelamento auditado.
- Reservas editáveis e execução individual/conjunta: O.S. independentes ou formulário, fotos e encerramento compartilhados com proteção contra conflitos. [Regras e conectividade](docs/execucao-colaborativa.md).
- Bloqueio de sobreposição para técnico e veículo, inclusive sob concorrência no banco. Intervalos adjacentes são permitidos.
- Clientes e empresas/unidades independentes, classificados por grupos de contratos; o agendamento usa o preço único cadastrado no tipo de serviço, sem fluxo de contrato ou cobertura.
- Consulta somente leitura à API de clientes do Ponto Net, com busca remota no agendamento e em clientes, importação seletiva, sincronização periódica dos clientes vinculados e comparação dos contatos. Alterações locais são preservadas e identificadas; é possível conferir, vincular por CPF/CNPJ exato e restaurar campos da origem.
- Usuários, especialidades e permissões individuais por ação. Técnicos criam os próprios atendimentos, executam os próprios serviços e adicionam evidências. Edição, reagendamento, cancelamento e alteração de preço dependem de autorização.
- Frota integrada com responsabilidade por veículo, checklist diário ou por troca de técnico, fotos privadas, solicitações, avarias, manutenções e permissões independentes. A seleção antiga de carro por atendimento permanece enquanto o módulo estiver desabilitado. [Regras da frota](docs/frota.md).
- Deslocamento, início e conclusão com horário da execução e registro de recebimento no servidor, localização configurável, relato técnico, nome/documento do recebedor e assinatura conforme política.
- Fotos antes/depois e adicionais JPEG/PNG/WebP com autor, horário, controle de acesso e preservação após conclusão. Anexos antigos continuam acessíveis; novos documentos não são aceitos.
- Relatórios do cliente e internos em HTML imprimível, logo configurável, fila de e-mail, exportação CSV, indicadores e auditoria.
- PDF consolidado de O.S. por cliente/unidade e mês ou intervalo inclusivo: índice paginado, marcadores e ordens completas na versão do cliente, sem dados internos. Mantém fotos, assinaturas e regras de visibilidade existentes; evidências pendentes e alterações concorrentes impedem documentos incompletos.
- Acervo histórico Auvo em aba própria nas Ordens de Serviço: filtros por data, cliente, técnico e status, busca no texto integral, abertura e download por O.S. e consulta do lote original. Originais preservados e acesso privado pelas permissões de consulta de O.S. e de Sistema antigo, esta última desabilitada por padrão.
- Cópia de agendamento, troca transacional de posições/técnicos por arraste e sinalização temporária de outro usuário agendando o mesmo horário.
- Exclusão lógica de usuários com revogação de acesso e preservação histórica; prioridade opcional desabilitada por padrão.
- Exportação de relatórios por período em ZIP consultável offline e compartilhamento do relatório externo em PDF pelo Android.
- Temas claro/escuro, formulários responsivos e atualização automática da agenda enquanto aberta.
- Execução Android offline com fila criptografada persistente, sincronização silenciosa de etapas/assinatura antes dos arquivos de fotos, pendências consultáveis no atendimento web e proteção contra duplicação e conflitos por versão.
- Confirmação de recebimento no aplicativo no histórico, avisos dos técnicos com resposta identificada e permissão dedicada desabilitada por padrão, inclusive para administradores; balões de aviso no web e monitor.
- Horários de funcionamento e plantão por cliente; abas de configuração com envio interno independente e fotos obrigatórias/opcionais.
- Histórico operacional de GPS limitado às últimas 72 horas, com filtros, links de mapa e exportação imprimível; evidências das etapas permanecem no atendimento.

## Inicialização

Requisitos: Python 3.13 ou superior, Node.js 22.12 ou superior e Docker Compose. As versões exatas das bibliotecas constam nos arquivos de lock.

```sh
python -m venv .venv
.venv/bin/pip install -r requirements.lock
.venv/bin/python scripts/init_local.py
docker compose up -d --wait db
.venv/bin/python manage.py migrate
.venv/bin/python manage.py seed_demo
npm --prefix frontend ci
npm --prefix frontend run build
.venv/bin/python scripts/run_local.py
```

Acesso compilado: `http://127.0.0.1:8018`. Credencial inicial de demonstração: `admin` / `admin`. A criação dessa credencial é permitida apenas em modo de desenvolvimento e nunca substitui usuários existentes. O login com essa senha é bloqueado fora do ambiente de desenvolvimento.

O conjunto demonstrativo inclui clientes, quatro técnicos, dois carros e uma semana de atendimentos fictícios. Os técnicos demonstrativos não possuem senha utilizável; uma senha pode ser definida em Usuários e permissões. Não existe rotina de limpeza automática da base.

Para desenvolvimento com atualização imediata da interface:

```sh
.venv/bin/python manage.py runserver 127.0.0.1:8018
npm --prefix frontend run dev
```

Interface de desenvolvimento: `http://127.0.0.1:5178`. O banco e a aplicação permanecem vinculados à interface de loopback.

## Aplicativo Android

APK nativo para Android 6.0 ou superior, com login individual, servidor/chave configuráveis, fotos, assinatura, veículos, checklist, pausa/retomada, localização durante execução e avisos por consulta periódica. Regras de encerramento e intervalos ficam em Configurações. O acesso móvel inicia desabilitado até o administrador definir a chave e habilitá-lo.

O aplicativo detecta versões publicadas e oferece atualização assinada com confirmação do Android. Código, instruções de instalação, limitações e processo de geração/publicação: [Android](android/README.md). APK principal: `PontoCom-Agenda.apk`.

## Envio de relatórios

Identidade, destinatários, seções dos relatórios e política de entrega são configurados na interface. A entrega ao cliente pode ser e-mail automático, escolha do técnico ou nenhum envio, com exceções por tipo de serviço. Em Configurações → Integrações, a conta Gmail utiliza senha de app com verificação em duas etapas. A senha fica em arquivo privado com permissão 0600, nunca é retornada pela API e deve ser incluída somente em backups privados. Credenciais SMTP anteriores por variáveis de ambiente continuam compatíveis. Sem SMTP, relatórios ficam pendentes e nunca são marcados como enviados.

```sh
.venv/bin/python manage.py run_outbox
```

O processo consulta a fila a cada 30 segundos. Cada mensagem tem destinatário individual, relatório HTML com logo e assinatura incorporados, fotos e anexos. O cliente recebe a versão externa; o gerente e os destinatários internos recebem a versão interna quando habilitada. A versão externa nunca inclui GPS ou observações internas. O WhatsApp usa compartilhamento nativo de PDF pelo Android, com confirmação no aplicativo de destino. Há até cinco tentativas por mensagem. Uma interrupção entre a aceitação pelo SMTP e a confirmação no banco pode exigir reconciliação para evitar duplicidade; SMTP não oferece garantia universal de entrega exatamente uma vez.

## Clientes da loja

A integração consulta a loja com `POST`, header `chavekey` e timeout 12s. Em **Configurações → Clientes da loja** informe a URL base e a chave; a chave fica em arquivo privado do backend e nunca é devolvida completa pela API (apenas indicação mascarada). Se a tela estiver vazia, `STORE_API_BASE_URL` e `STORE_API_KEY` do ambiente do servidor continuam como fallback. Alterações na agenda **não** são enviadas ao Ponto Net. O backend guarda somente identificação e contato necessários à agenda, sem copiar informações bancárias, financeiras ou histórico de ordens de serviço da loja.

No agendamento, busque primeiro entre os clientes locais; se não encontrar, use **Buscar na loja** e selecione o cadastro correto. Em **Configurações → Clientes da loja**, é possível selecionar cadastros encontrados ou confirmar a importação de todos. A importação total roda em lotes de até 20 páginas por execução, mantém o progresso e não começa sozinha. Depois de vinculados, os clientes são atualizados periodicamente. Os contatos editados localmente permanecem como sobreposição, com indicador de divergência em relação à última consulta. Verde indica campos equivalentes, vermelho divergência local e cinza ausência de vínculo; a conferência de um cadastro local usa CPF/CNPJ exato e solicita escolha manual quando houver mais de uma correspondência.

O código comercial do cliente é copiado do campo `Codigo` da loja, preservando zeros à esquerda; não é o `Id` técnico da API nem o número do atendimento. Pode ser editado somente na agenda; o código original permanece disponível para comparação, e sincronizações preservam o código local. Informar novamente o código original faz o campo acompanhar a origem nas próximas sincronizações.

Novos cadastros são importados da loja ou duplicados de um cliente existente. Duplicar cria uma unidade independente, com contatos, horários e etiquetas copiados, sem transferir atendimentos, contratos financeiros ou evidências. A referência da loja é preservada sem duplicar seu vínculo único. A nova unidade começa com a verificação da API desativada; o editor permite reativá-la. Desativar a verificação impede consultas individuais, atualização automática do cadastro e alertas de divergência daquele cliente, sem afetar os demais. O uso explícito da API para comparar e atualizar campos continua sendo somente leitura na loja.

As categorias `prestacao`, `impressoras`, `computadores` e `equipamentos` são registradas como informação da API, não definem preço nem alteram o atendimento. O valor é sempre o preço do tipo de serviço; cadastre serviços cobertos por mensalidade com valor zero e serviços avulsos com o respectivo valor. O campo histórico de preço para contrato permanece somente para compatibilidade e não é usado no agendamento. Cadastros locais antigos não são mesclados automaticamente na importação total; confira e vincule-os antes, para evitar duplicidades.

Em Clientes e contratos → Grupos de contratos é possível criar, renomear, remover e restaurar etiquetas personalizadas. No cliente, a aba Contratos permite marcar grupos personalizados e substituir localmente as categorias da API, inclusive por nenhuma. Desmarcar a substituição volta a seguir as categorias da loja. Combinar contratos na lista aplica a interseção dos grupos selecionados, inclusive nas ações em lote. O modo global de contratos locais permanece disponível; classificações antigas não são ativadas silenciosamente no modo API.

Em Usuários e permissões → Grupos, as equipes podem ter vários integrantes e cada usuário pode participar de vários grupos. Alterar grupos não altera perfis, permissões, sessões ou a classificação técnica legada. Remover desativa o grupo e preserva vínculos para restauração; revisões evitam sobrescrever alterações concorrentes de integrantes.

O histórico registra os valores anteriores e novos das alterações, incluindo duração prevista, início e término. Configurações → Empresa e agenda apresenta volume total/usado/livre, espaço dos arquivos do projeto e tamanho lógico do banco. A medição é administrativa, limitada e armazenada em cache; diretórios são percorridos em segundo plano, sem seguir links simbólicos. Arquivos e banco podem se sobrepor e não são somados como consumo físico total.

Comandos dos processos agendados no servidor:

```sh
systemctl status pontocomagendalj-client-sync.timer pontocomagendalj-client-import.timer
```

## Testes

```sh
.venv/bin/python manage.py test core --noinput
npm --prefix frontend run build
```

Testes de interface utilizam uma base dedicada e navegador Chromium headless. A suíte cobre agenda, temas, responsividade, formulários, navegação, permissões de técnico, envio de fotos e conclusão assinada. O executável do navegador pode ser indicado por `PLAYWRIGHT_EXECUTABLE_PATH`; na ausência dele, é utilizado o Chromium instalado pelo Playwright.

```sh
docker compose exec -T db createdb -U agenda agenda_e2e
DB_NAME=agenda_e2e .venv/bin/python manage.py migrate
DB_NAME=agenda_e2e .venv/bin/python manage.py seed_demo
DB_NAME=agenda_e2e MEDIA_ROOT=.runtime/e2e-media .venv/bin/python manage.py runserver 127.0.0.1:8020 --noreload
npm --prefix frontend run test:e2e
```

## Backup

```sh
.venv/bin/python scripts/backup.py
```

O procedimento cria um dump consistente do PostgreSQL e um arquivo de evidências/logos, com acesso restrito. O banco utiliza volume persistente do Docker. A restauração deve ser validada em uma base distinta antes de qualquer substituição da base operacional. O arquivo de segredos deve ser protegido e copiado separadamente por um mecanismo seguro.

## Integrações e etapas posteriores

1. Android: aplicativo nativo Java/Views distribuído como APK, com consulta periódica privada e localização durante o atendimento. Validar notificações, bateria, câmera e GPS nos aparelhos físicos da equipe.
2. SMTP: configurar servidor e credenciais, executar o processador e validar recebimento real.
3. Servidor: acesso público pelo domínio HTTPS, com processo supervisionado e PostgreSQL isolado. Manter as credenciais de produção e a rotina de backup antes de uso com dados reais.

## Operação no servidor interno

A aplicação é publicada em `https://agenda.cominformatica.com` por um proxy HTTPS. O serviço interno continua atendendo em `http://10.1.1.6:8019` e `http://100.109.225.93:8019`; esses endereços não devem ser expostos para a internet. O serviço `pontocomagendalj.service` depende de `pontocomagendalj-db.service`, que inicia o banco PostgreSQL e espera sua verificação de saúde. O contêiner do banco possui política de reinício automática e expõe sua porta somente em loopback. Os arquivos e o volume do banco são exclusivos deste projeto.

A base deste servidor foi preparada inicialmente sem cadastros demonstrativos, com administrador, configurações da empresa e técnicos Diogo, Elias e Tec. Impressoras. Clientes são importados da loja; serviços e veículos são administrados na agenda. Cada conta técnica precisa de senha individual definida na administração antes do acesso.

```sh
systemctl status pontocomagendalj.service pontocomagendalj-db.service
docker compose ps
```

### Implantação

```sh
scripts/deploy_server.sh --plano
scripts/deploy_server.sh --confirmar
```

O script faz backup, build do frontend, `rsync` (sem `.env`, `media`, banco nem `.venv`), migrate e em seguida `systemctl reload` do gunicorn (`ExecReload` envia HUP ao processo mestre; workers reciclados sem derrubar a porta). Se o reload não estiver disponível ou falhar, cai em `systemctl restart`. Use restart manual só quando mudar bind, usuário, EnvironmentFile ou o próprio ExecStart/ExecReload.

GPS web depende da autorização do dispositivo e da página ativa. Ausência ou desatualização da posição é mostrada explicitamente. Coordenadas não são prova absoluta de presença física, e capturas de assinatura não equivalem automaticamente a uma assinatura digital certificada. Validação em dispositivos Android reais será necessária na etapa móvel.

O acesso público da agenda usa HTTPS/TLS. A API interna da loja permanece em HTTP na rede privada e não deve ser exposta. Trocar credenciais de demonstração e restringir o acesso por rede e permissões continuam obrigatórios antes de uso operacional com dados reais.

Não inclui emissão fiscal, cobrança bancária ou estoque de produtos.

## Referências técnicas

- [Auvo: ordem de serviço digital](https://www.auvo.com/ordem-servico-digital)
- [Django: restrições de exclusão no PostgreSQL](https://docs.djangoproject.com/en/5.2/ref/contrib/postgres/constraints/)
- [Django REST Framework: autenticação](https://www.django-rest-framework.org/api-guide/authentication/)
- [MDN: localização e permissões](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation/watchPosition)
- [Firebase: recebimento de notificações Android](https://firebase.google.com/docs/cloud-messaging/android/receive-messages)
- [Android: permissões e serviço de localização](https://developer.android.com/develop/sensors-and-location/location/permissions)
