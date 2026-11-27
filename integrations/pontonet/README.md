# Catálogo de valores da P.API

Consulta somente leitura dos serviços ativos do ERP: `produtos.TipoItem = 09`, código `CodigoProduto`, descrição `Descricao`, preço `PrecoVenda` e observação `Observacao`. Não exporta preferências, anotações ou credenciais do console.

A rota `POST /api/valores` utiliza a autenticação `chavekey` existente. O corpo aceita `page` (1–10000), `limit` (1–500) e `if_revision` opcional. A resposta contém `data` e `meta` com total, página, limite, revisão SHA-256 e indicador `unchanged`. A revisão corresponde ao catálogo completo; mudanças entre páginas invalidam a atualização parcial da agenda. `OPTIONS` retorna 204 sem dados.

O controlador é `App\Controllers\ValoresController`. O roteador da P.API despacha o recurso `valores`, sem parâmetro adicional, para `getAll()`. A consulta não executa INSERT, UPDATE ou DELETE no ERP. A agenda conserva um snapshot validado, atualizado em segundo plano, e responde às consultas web/Android com paginação própria. Favoritos e notas pertencem ao usuário da agenda.
