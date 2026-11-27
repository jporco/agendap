<?php
namespace App\Controllers;

use App\Config\Database;
use App\Utility\RequestBody;
use PDO;

/** Read-only ERP service prices. Does not expose the web console's pins or notes. */
class ValoresController
{
    public function getAll(): void
    {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
            http_response_code(204);
            return;
        }
        $body = RequestBody::json();
        $page = $body['page'] ?? 1;
        $limit = $body['limit'] ?? 200;
        if (!is_int($page) || $page < 1 || $page > 10000 || !is_int($limit) || $limit < 1 || $limit > 500) {
            http_response_code(400);
            echo json_encode(['error' => 'Página ou limite inválido.']);
            return;
        }
        $db = Database::getConnection('clientes');
        $rows = $db->query("SELECT CodigoProduto AS Codigo, Descricao, PrecoVenda AS Preco, Observacao
            FROM produtos WHERE TipoItem = '09' AND Ativo IN (1, '1')
            ORDER BY CodigoProduto LIMIT 20001")->fetchAll(PDO::FETCH_ASSOC);
        if (count($rows) > 20000) {
            http_response_code(503);
            echo json_encode(['error' => 'Catálogo excede o limite de consulta.']);
            return;
        }
        $data = [];
        foreach ($rows as $row) {
            $data[] = ['Codigo' => trim((string)$row['Codigo']),
                'Descricao' => self::utf((string)$row['Descricao']),
                'Preco' => $row['Preco'] === null ? null : (string)$row['Preco'],
                'Observacao' => self::utf((string)($row['Observacao'] ?? ''))];
        }
        $revision = hash('sha256', json_encode($data, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));
        $unchanged = isset($body['if_revision']) && is_string($body['if_revision']) && hash_equals($revision, $body['if_revision']);
        echo json_encode(['data' => $unchanged ? [] : array_slice($data, ($page - 1) * $limit, $limit),
            'meta' => ['page' => $page, 'limit' => $limit, 'total' => count($data),
                'pages' => (int)ceil(count($data) / $limit), 'revision' => $revision, 'unchanged' => $unchanged]],
            JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    }

    private static function utf(string $value): string
    {
        return $value !== '' && !mb_check_encoding($value, 'UTF-8')
            ? mb_convert_encoding($value, 'UTF-8', 'ISO-8859-1') : $value;
    }
}
