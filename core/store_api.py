"""Read-only Pontonet customer API. No browser ever receives the upstream key."""

import json
import logging
import re
import socket
import urllib.error
import urllib.request
from urllib.parse import quote

from .services import sync_client
from .store_config import TIMEOUT, configured, credentials  # noqa: F401 — configured re-exported

logger = logging.getLogger(__name__)
CONTRACT_TYPES = ("prestacao", "impressoras", "computadores", "equipamentos")
MAX_RESPONSE_BYTES = 5 * 1024 * 1024


class StoreAPIError(Exception):
    pass


UNAVAILABLE = "API indisponível no momento. Tente novamente mais tarde."


class NoRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        return None


def _cause(error):
    if isinstance(error, TimeoutError) or isinstance(
        getattr(error, "reason", None), (TimeoutError, socket.timeout)
    ):
        return f"Timeout após {TIMEOUT}s na API da loja."
    if isinstance(error, urllib.error.HTTPError):
        return f"API da loja HTTP {error.code}."
    if isinstance(error, urllib.error.URLError):
        reason = error.reason
        if isinstance(reason, ConnectionRefusedError):
            return "Conexão recusada pela API da loja."
        if isinstance(reason, socket.gaierror):
            return "Host da API da loja não resolve."
        name = type(reason).__name__ if reason is not None else type(error).__name__
        return f"Rede na API da loja: {name}."
    if isinstance(error, json.JSONDecodeError):
        return "Resposta da API da loja não é JSON."
    return UNAVAILABLE


def post(path, payload):
    if not configured():
        logger.warning("API sem configuração.")
        raise StoreAPIError("API da loja desativada ou sem URL/chave.")
    base, key = credentials()
    request = urllib.request.Request(
        base + path,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "chavekey": key,
        },
        method="POST",
    )
    try:
        with urllib.request.build_opener(NoRedirects()).open(
            request, timeout=TIMEOUT
        ) as response:
            body = response.read(MAX_RESPONSE_BYTES + 1)
            if len(body) > MAX_RESPONSE_BYTES:
                raise StoreAPIError("Resposta da API da loja excede o limite.")
            result = json.loads(body)
    except StoreAPIError:
        raise
    except (urllib.error.URLError, TimeoutError, socket.timeout, json.JSONDecodeError) as error:
        logger.warning("Falha de consulta à API: %s", type(error).__name__)
        raise StoreAPIError(_cause(error)) from error
    if not isinstance(result, (dict, list)):
        raise StoreAPIError("Formato inesperado da API da loja.")
    if isinstance(result, dict) and "error" in result:
        detail = result.get("error")
        if isinstance(detail, str) and 0 < len(detail) <= 120 and detail.isprintable():
            raise StoreAPIError(f"API da loja: {detail}")
        raise StoreAPIError("API da loja rejeitou a consulta.")
    return result


def _page(path, payload):
    response = post(path, payload)
    if not isinstance(response, dict) or not isinstance(response.get("data"), list):
        raise StoreAPIError("Paginação inválida na API da loja.")
    meta = response.get("meta", {})
    if not isinstance(meta, dict) or not isinstance(meta.get("total"), int):
        raise StoreAPIError("Meta inválida na API da loja.")
    return response["data"], meta


def search_clients(query, page=1):
    if not isinstance(query, str) or not 2 <= len(query.strip()) <= 120:
        raise ValueError("Informe ao menos dois caracteres para buscar na loja.")
    if type(page) is not int or not 1 <= page <= 1000:
        raise ValueError("Página de busca inválida.")
    records, meta = _page(
        "/api/clientes/search", {"q": query.strip(), "page": page, "limit": 20}
    )
    return records, meta


def list_clients(page):
    if type(page) is not int or page < 1:
        raise ValueError("Página de importação inválida.")
    return _page("/api/clientes", {"page": page, "limit": 50})


def customer_detail(external_id):
    if (
        not isinstance(external_id, str)
        or not external_id.isascii()
        or not external_id.isdecimal()
        or not 0 < int(external_id) < 2**63
    ):
        raise ValueError("Identificador de cliente inválido.")
    record = post("/api/clientes/" + quote(external_id, safe=""), {})
    if not isinstance(record, dict) or str(record.get("Id")) != external_id:
        raise StoreAPIError(
            "Detalhe do cliente não corresponde ao identificador solicitado."
        )
    return record


def contract_memberships():
    """The upstream search exposes categories, not contract dates or terms."""
    members = {kind: set() for kind in CONTRACT_TYPES}
    for kind in CONTRACT_TYPES:
        page = 1
        while True:
            records, meta = _page(
                "/api/clientes/search",
                {"tipos": [kind], "page": page, "limit": 50},
            )
            members[kind].update(
                str(record["Id"])
                for record in records
                if isinstance(record, dict) and isinstance(record.get("Id"), int)
            )
            pages = meta.get("pages")
            if type(pages) is not int or not 0 <= pages <= 1000:
                raise StoreAPIError("Paginação de contratos da loja inválida.")
            if page >= pages:
                break
            page += 1
    return members


def _text(record, key):
    value = record.get(key)
    return str(value).strip() if value is not None else ""


def contact_address(record):
    address = ", ".join(
        part
        for part in (
            _text(record, "Endereco"),
            _text(record, "Numero"),
            _text(record, "Complemento"),
        )
        if part
    )
    locality = ", ".join(
        part
        for part in (
            _text(record, "Bairro"),
            _text(record, "Municipio"),
            _text(record, "UF"),
        )
        if part
    )
    return " · ".join(
        part for part in (address, locality, _text(record, "CEP")) if part
    )


def map_contact(record):
    result = {
        "name": _text(record, "Nome")
        or _text(record, "NomeFantasia")
        or _text(record, "Codigo"),
        "document": _text(record, "CPF"),
        "email": _text(record, "E_mail"),
        "phone": _text(record, "Telefone"),
        "address": contact_address(record),
        "contact": _text(record, "Contato"),
    }
    if not result["name"] or any(len(value) > 500 for value in result.values()):
        raise StoreAPIError("Cadastro da loja incompleto ou maior que o limite aceito.")
    return result


def import_record(record, memberships):
    if not isinstance(record, dict) or not isinstance(record.get("Id"), int):
        raise StoreAPIError("Cliente da loja sem identificador válido.")
    external_id = str(record["Id"])
    if not 0 < record["Id"] < 2**63:
        raise StoreAPIError("Identificador de cliente fora do limite aceito.")
    types = [kind for kind in CONTRACT_TYPES if external_id in memberships[kind]]
    active = _text(record, "Ativo").lower() not in {"0", "false", "n"}
    return sync_client(
        external_id,
        map_contact(record),
        code=customer_code(record),
        external_types=types,
        active=active,
    )


def customer_code(record):
    code = _text(record, "Codigo")
    if len(code) > 100:
        raise StoreAPIError("Código do cliente da loja excede o limite aceito.")
    return code


def import_customer(external_id, memberships=None):
    from .models import Client
    disabled = Client.objects.filter(external_id=external_id, api_check_enabled=False).first()
    if disabled and not Client.objects.filter(api_reference_id=external_id, api_check_enabled=True, deleted_at__isnull=True).exists():
        return disabled
    record = customer_detail(external_id)
    memberships = memberships if memberships is not None else contract_memberships()
    return import_record(record, memberships)


def document_digits(value):
    return re.sub(r"\D", "", value or "")


def matching_customers(document):
    digits = document_digits(document)
    if len(digits) not in (11, 14):
        return []
    formatted = (
        f"{digits[:3]}.{digits[3:6]}.{digits[6:9]}-{digits[9:]}"
        if len(digits) == 11
        else f"{digits[:2]}.{digits[2:5]}.{digits[5:8]}/{digits[8:12]}-{digits[12:]}"
    )
    matches = {}
    for query in dict.fromkeys([document.strip(), formatted, digits]):
        if not query:
            continue
        records, meta = search_clients(query)
        for record in records:
            if (
                isinstance(record, dict)
                and document_digits(_text(record, "CPF")) == digits
                and isinstance(record.get("Id"), int)
            ):
                matches[str(record["Id"])] = record
        if matches:
            break
        if meta.get("pages", 0) > 1:
            # An imprecise search is not proof that there is no match.
            raise StoreAPIError(
                "Busca de documento retornou resultados demais. Use Buscar na API."
            )
    return list(matches.values())
