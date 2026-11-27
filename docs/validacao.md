# Validação funcional

## Cards, exclusão definitiva e horários compartilhados

134 testes do servidor e oito testes de interface aprovados em bases isoladas. A regressão direcionada de exclusão, API móvel e anexos também passou, com 23 testes.

- Nome/código e endereço dos cards limitados a 20 caracteres visíveis, com reticências e texto completo no tooltip e no detalhe; temas claro e escuro conferidos.
- Exclusão definitiva restrita a administradores, com número de confirmação e controle de versão; cancelamento comum continua preservando o histórico.
- Remoção de atendimentos em todos os estados, relatórios, anexos ativos e ocultos, valores extras, localizações, notificações, filas e vínculos de veículos.
- Preservação de clientes, usuários, catálogo, numeração e arquivos compartilhados; rollback conserva as evidências, e falhas de armazenamento são retomadas pela fila de limpeza.
- Manifesto móvel informa exclusões e bloqueia a restauração por operações offline anteriores.
- Horários configurados uma vez para múltiplos dias, com atalhos de segunda a sexta e todos os dias, intervalos de almoço, plantão e sábado independente.
- Programações existentes são reagrupadas sem alterar seus períodos; seleção de dias não duplica horários, e dias sem períodos ficam fechados.

## Servidor

27 testes automatizados executados em base PostgreSQL temporária:

- Autenticação, CSRF obrigatório e senha armazenada por hash.
- Bloqueio de acesso anônimo e de elevação de privilégios.
- Restrições de técnico e veículo, intervalos adjacentes e cancelamento com liberação de horário.
- Concorrência diretamente no banco e quatro requisições simultâneas pela API, com apenas uma reserva aceita.
- Permissões independentes de criação, edição, reagendamento, cancelamento e preço.
- Restrição de visualização aos próprios atendimentos e impossibilidade de executar pelo outro técnico.
- Escolha de veículo sem permissão geral de edição e rejeição de veículo já reservado.
- Controle de versão para alterações concorrentes.
- Contratos independentes entre empresas de um grupo.
- Atualização de campos da origem sem perder sobreposições locais e restauração seletiva.
- Sequência de execução, assinatura não vazia, recebedor alternativo e conclusão validada.
- Uma única execução ativa por técnico.
- Validação de coordenadas, anexos privados e formatos aceitos.
- Proteção contra conteúdo HTML executável no relatório e exclusão de observações internas na versão do cliente.
- Fila de e-mails pendente sem SMTP, sem falsa confirmação de envio.

## Interface

Quatro testes de navegador Chromium headless aprovados em base isolada: navegação, agenda diária/semanal/mensal, temas claro/escuro, largura de 390 px sem transbordamento global, criação/edição/cancelamento, arraste para outro horário e técnico com preservação da duração, restrições do técnico, anexos antes/depois e conclusão por assinatura desenhada.

Compilação TypeScript/Vite aprovada. Auditoria npm não identificou vulnerabilidades conhecidas nas dependências instaladas no momento da verificação. Isso não substitui uma auditoria da aplicação.

## Backup

Dump PostgreSQL restaurado com sucesso em uma base separada: 40 atendimentos, seis clientes e cinco usuários no snapshot demonstrativo. A base de origem não foi substituída. Arquivo de evidências/logos gerado com acesso restrito.

## Pendências externas

- SMTP real e confirmação de recebimento dos e-mails.
- Consulta real à API da loja.
- Aplicativo APK, notificações e GPS em Android real.
- Domínio, HTTPS e validação de implantação no servidor.

O diagnóstico de implantação no modo de desenvolvimento alerta sobre HTTP/cookies sem Secure/HSTS. O serviço está vinculado a loopback. O modo de produção ativa HTTPS, cookies Secure e HSTS, mas exige configuração e verificação no destino real. Os avisos de HSTS para subdomínios e preload permanecem intencionalmente até a definição e validação do domínio.
