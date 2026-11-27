# Agenda e execução técnica — versão 1.5

## Ordem de implementação

1. Servidor: exclusão lógica de usuários, prioridade opcional, sinalização temporária de agendamento e troca atômica de posições/técnicos.
2. Relatórios: consulta interna direta, links de localização, arquivo ZIP consultável offline, política de entrega por serviço e configuração Gmail SMTP privada.
3. Web: copiar agendamento, troca por arraste, indicação de edição concorrente, prévia ampliada de fotos e configurações administrativas.
4. Android: navegação diária, pendências recolhidas, anexos dentro do atendimento, contatos acionáveis, assinatura exclusivamente ampliada, progresso visível e entrega de relatório.
5. Verificação: testes em bases isoladas, compilação web, testes Android, APK assinado, backup e implantação restrita à agenda.

## Critérios

- Exclusão de usuário preserva autoria, histórico e evidências e revoga acesso.
- Sinalização de edição é informativa, expira automaticamente e não substitui restrições de horário.
- Trocas são transacionais: conflito com terceiro atendimento desfaz toda a operação.
- WhatsApp abre o compartilhamento nativo do relatório externo; envio depende da confirmação no aplicativo de destino.
- Relatórios externos nunca incluem observações internas ou GPS.
- SMTP não expõe a senha no retorno da API, navegador ou aplicativo.
- Exportação offline contém índice, relatórios e imagens, com acesso administrativo e intervalo explícito.

## Operação administrativa

- Copiar um atendimento permite reutilizar apenas o cliente ou também serviço, técnico, duração, solicitação e desconto. Datas, evidências, assinatura e histórico não são duplicados.
- Arrastar sobre outro atendimento oferece troca de posições ou somente dos técnicos. A duração própria é preservada; conflito com um terceiro bloqueia a troca inteira.
- A presença de agendamento é informativa, renovada a cada sete segundos e expira em noventa segundos sem comunicação. Não reserva o horário nem remove a validação transacional ao salvar.
- Usuários excluídos têm acesso revogado e deixam a listagem ativa, mas referências históricas permanecem. Contas com atendimentos abertos exigem transferência prévia; a própria conta e o administrador principal são protegidos.
- Configurações → Integrações contém a conta Gmail e senha de app. O teste verifica TLS e autenticação, sem enviar mensagens. A senha permanece privada e não é retornada ao navegador.
- Prioridade vem desabilitada; habilitação, entrega padrão e seções dos relatórios ficam em Configurações. Serviços podem substituir a política padrão de entrega.
- Configurações contém exportação ZIP por período inclusive, com relatórios internos opcionais. Extrair todo o arquivo e abrir index.html permite consultar relatórios e imagens sem rede; links de mapas exigem internet.

## Validação

- 89 testes Django aprovados, incluindo permissões, preservação histórica, conflitos, política de entrega, exportação, PDF e proteção da configuração SMTP.
- 14 testes web aprovados em navegador headless: agenda, cobrança, janelas, clientes, anexos, configuração móvel, cópia, troca e presença entre usuários.
- Oito testes instrumentados aprovados em Android API 23 e oito em API 35. Incluem assinatura ampliada, temas, fotos, veículos, notificações, conclusão e download de PDF.
- Compilações web e APK release aprovadas; lint Android sem erros. APK 1.5.0, código 9, aproximadamente 1 MB, com certificado original e assinatura compatível com Android 6.
- PDF de duas páginas renderizado e inspecionado visualmente, incluindo logo, foto e assinatura. Relatório operacional também gerado no servidor.
- Migrações 0016 e 0017 aplicadas no servidor; serviços da agenda, fila e banco ativos, sem reinícios por falha. Contagens preservadas na implantação: sete usuários, três clientes e oito atendimentos.
- Domínio HTTPS e endereço interno respondem; bundle público corresponde ao build local. Download autenticado do APK verificado no servidor com tamanho e SHA-256 do manifesto.

## Validações dependentes de configuração ou aparelho

- Recebimento real de e-mail exige conta Gmail, senha de app e destinatários configurados. Os testes automatizados não enviam e-mails reais.
- Envio pelo WhatsApp exige o aplicativo disponível e confirmação do técnico; não foi enviado relatório real durante a validação.
- Câmera física, bateria, GPS e avisos com tela apagada devem ser conferidos nos modelos de celular utilizados. Emulador não substitui essa validação.
