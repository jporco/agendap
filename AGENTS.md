# Agenda Ponto Com

- Preservar a implementação React/TypeScript, Django e PostgreSQL. Não migrar para hospedagem gerenciada ou substituir o banco sem solicitação.
- Manter autenticação e autorização no servidor; permissões de criação, edição, reagendamento, cancelamento e preço são independentes.
- O aplicativo móvel futuro será Android nativo em APK, nunca WebView/PWA como substituto.
- A API da loja será somente consultada; preservar sobreposições locais de contato por campo.
- Contratos pertencem à empresa/unidade, não ao grupo econômico.
- Não remover restrições PostgreSQL de conflito de técnico/veículo.
- Não permitir alterações de evidências, assinatura e horários após conclusão; manter auditoria.
- Preservar logos fornecidos e cores azul/laranja, tema claro/escuro e fonte Noto Sans.
- Executar testes em banco separado; nunca limpar dados da base operacional para facilitar testes.
- Não publicar, abrir janelas ou alterar serviços externos sem solicitação.
- Antes de mudanças, consultar README e a documentação de arquitetura.
