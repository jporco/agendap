import {ClientCoordinates,CoordinateStatus} from "./clientCoordinates";
import { AvatarCrop } from "./avatarCrop";
import { searchText as foldSearch } from "./searchText";
import { UserAccountSettings } from "./userAccountSettings";
import { ClientOverview } from "./clientOverview";
import { ServiceQuotas } from "./serviceQuotas";
import { profileAssignment } from "./profileDefaults";
import "./userSettings.css";
import { ClientContactEditor } from "./clientContacts";
import {
  ClientExtraAddresses,
  draftFromClient,
  payloadFromDraft,
} from "./clientExtraAddresses";
import { PermissionGroups, PermissionSearch, matchingPermissions } from "./permissionSearch";
import { ReportSections } from "./reportSettings";
import { ServiceChecklist } from "./serviceChecklist";
import { archiveLabel, type ArchiveMeta } from "./legacyArchiveMeta";
import {
  ActivitySummary,
  actionLabel,
} from "./auditHistory";
import { companyHours } from "./schedule";
import { ContractTypesManager } from "./contractTypes";
import { BusinessHoursBadge, BusinessHoursEditor } from "./businessHours";
import { MailConfiguration, OfflineExport } from "./operations";
import {
  lazy,
  Suspense,
  useEffect,
  useState,
  useRef,
  type FormEvent,
} from "react";
import {
  Plus,
  Search,
  PenLine,
  Building2,
  Link2,
  AlertTriangle,
  RotateCcw,
  Car,
  BriefcaseBusiness,
  Mail,
  ShieldCheck,
  CheckCircle2,
  Settings2,
  Users,
  Plug,
  Smartphone,
  Trash2,
  Copy,
} from "lucide-react";
import type { Client, Service, Vehicle, User, Boot, Company } from "./types";
import { api, send, money, dateKey, dateTime, specialties } from "./api";
import {
  apiContractKinds,
  contractFilterOptions,
  contractLabel,
} from "./clientContractFilter";
import { blankUserFilter, filterUsers, profileOptions } from "./userFilters";
import { UserListFilters } from "./userListFilters";
import { UserGroups, type UserGroup } from "./userGroups";
import {
  PermissionProfiles,
  type PermissionProfile,
} from "./permissionProfiles";
import { StorageStatus } from "./storageStatus";
import {
  Avatar,
  Panel,
  Field,
  Submit,
  ErrorBox,
  Empty,
  Badge,
  PasswordInput,
} from "./components";
import { PageHeading } from "./App";
import { ClientMatchBadge, ExternalClientSearch } from "./externalClients";
import {
  AdminPasswordConfirm,
  LocalClientCreate,
} from "./localClientCreate";
import { StoreComparison, type ClientPreview } from "./clientComparison";
import { ServicePicker } from "./servicePicker";
const LegacyArchive = lazy(() =>
  import("./legacyArchive").then((module) => ({
    default: module.LegacyArchive,
  })),
);

export function ClientsPage({
  clients,
  services,
  canEdit,
  canUpdateContacts,
  canContracts,
  canViewCoordinates=false,
  canEditCoordinates=false,
  onChange,
}: {
  clients: Client[];
  services: Service[];
  canEdit: boolean;
  canUpdateContacts: boolean;
  canContracts: boolean;
  canViewCoordinates?: boolean;
  canEditCoordinates?: boolean;
  onChange: (m?: string) => Promise<void>;
}) {
  const [coordinates,setCoordinates]=useState("");
  const [coordinateRevision,setCoordinateRevision]=useState(0);
  useEffect(()=>{const timer=setInterval(()=>{if(!document.hidden)setCoordinateRevision(n=>n+1);},30000);return()=>clearInterval(timer);},[]);
  const [query, setQuery] = useState(""),
    [edit, setEdit] = useState<Client | undefined>(undefined);
  const [list, setList] = useState<Client[]>(clients);
  const [viewingClient, setViewingClient] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [showStore, setShowStore] = useState(false);
  const [createLocal, setCreateLocal] = useState(false);
  const [storeActive, setStoreActive] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const [status, setStatus] = useState(canEdit ? "all" : "active");
  const [contract, setContract] = useState("");
  const [extraContracts, setExtraContracts] = useState<string[]>([]);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [quotasOpen, setQuotasOpen] = useState(false);
  const [copyBusy, setCopyBusy] = useState(false);
  const copyRequest = useRef<{ id: number; request_id: string } | null>(null);
  const [kinds, setKinds] = useState<string[]>([]);
  const [uncontracted, setUncontracted] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [selected, setSelected] = useState<number[]>([]);
  const [selectAll, setSelectAll] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<{
    count: number;
    token: string;
    operation: string;
  } | null>(null);
  const [confirmError, setConfirmError] = useState("");
  const count = selectAll ? total - selected.length : selected.length;
  function clearSelection() {
    setSelected([]);
    setSelectAll(false);
  }
  async function prepareBulk(operation: string, id?: number) {
    setBulkBusy(true);
    setLookupError("");
    try {
      const result = await send<{ count: number; token: string }>(
        "/api/clients/bulk/",
        {
          operation,
          status,
          coordinates,
          q: query,
          contract,
          contracts: [
            ...new Set([contract, ...extraContracts].filter(Boolean)),
          ],
          all: id ? false : selectAll,
          ids: id ? [id] : selectAll ? [] : selected,
          excluded: !id && selectAll ? selected : [],
        },
      );
      setConfirmError("");
      setConfirmation({ ...result, operation });
    } catch (failure) {
      setLookupError((failure as Error).message);
    } finally {
      setBulkBusy(false);
    }
  }
  useEffect(() => {
    let active = true;
    api<{ configured?: boolean }>("/api/store-clients/status/")
      .then((state) => {
        if (active) setStoreActive(!!state.configured);
      })
      .catch(() => {
        if (active) setStoreActive(false);
      });
    return () => {
      active = false;
    };
  }, [clients]);
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const found = await send<{
          results: Client[];
          total: number;
          pages: number;
          contract_kinds?: string[];
          uncontracted?: boolean;
        }>("/api/clients/search/", {
          q: query,
          coordinates,
          page,
          status,
          contract,
          contracts: [
            ...new Set([contract, ...extraContracts].filter(Boolean)),
          ],
        });
        if (!cancelled) {
          setKinds(found.contract_kinds ?? []);
          setUncontracted(!!found.uncontracted);
          setList(found.results);
          setTotal(found.total);
          setPages(found.pages);
          setLookupError("");
        }
      } catch (failure) {
        if (!cancelled) setLookupError((failure as Error).message);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, page, clients, status, contract, extraContracts, groupsOpen, coordinates, coordinateRevision]);
  const contractOptions = contractFilterOptions(kinds, uncontracted);
  if (
    contract &&
    !contractOptions.some((option) => option.value === contract)
  ) {
    contractOptions.unshift({
      value: contract,
      label: contract === "none" ? "Sem contrato" : contractLabel(contract),
    });
  }
  return (
    <>
      <PageHeading
        eyebrow="RELACIONAMENTO"
        title="Clientes e contratos"
        text={
          storeActive
            ? "Cadastre na loja e importe os clientes necessários para a agenda."
            : "Cadastre clientes locais na agenda. API da loja desativada ou não configurada."
        }
      >
        {canEdit && (
          <div className="heading-actions">
            {storeActive ? (
              <button
                className="button primary"
                onClick={() => {
                  setCreateLocal(false);
                  setShowStore(!showStore);
                }}
              >
                <Search size={17} /> Buscar na API
              </button>
            ) : (
              <button
                className="button primary"
                onClick={() => {
                  setShowStore(false);
                  setCreateLocal(true);
                }}
              >
                <Plus size={17} /> Adicionar cliente
              </button>
            )}
          </div>
        )}
      </PageHeading>
      <ErrorBox message={lookupError} />
      {canContracts && (
        <div className="page-tabs">
          <button
            type="button"
            className={!groupsOpen && !quotasOpen ? "active" : ""}
            onClick={() => { setGroupsOpen(false); setQuotasOpen(false); }}
          >
            Clientes
          </button>
          <button
            type="button"
            className={groupsOpen && !quotasOpen ? "active" : ""}
            onClick={() => { setGroupsOpen(true); setQuotasOpen(false); }}
          >
            Grupos de contratos
          </button>
          <button type="button" className={quotasOpen ? "active" : ""} onClick={() => { setQuotasOpen(true); setGroupsOpen(false); }}>Serviços com cota</button>
        </div>
      )}
      {quotasOpen ? <ServiceQuotas clients={clients} editable={canContracts} onChange={onChange} /> : groupsOpen ? (
        <ContractTypesManager
          apiMode={clients[0]?.contract_source !== "local"}
        />
      ) : (
        <>
          {showStore && storeActive && (
            <ExternalClientSearch
              onImported={async (imported) => {
                await onChange("Cliente importado da loja.");
                setEdit(imported);
              }}
            />
          )}
          {createLocal && !storeActive && (
            <LocalClientCreate
              onClose={() => setCreateLocal(false)}
              onCreated={async (created) => {
                setCreateLocal(false);
                await onChange("Cliente local criado.");
                setEdit(created);
              }}
            />
          )}
          <section className="table-surface">
            <div className="table-toolbar client-list-toolbar">
              <div className="search-input">
                <Search size={17} />
                <input
                  placeholder="Buscar empresa ou documento…"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPage(1);
                    clearSelection();
                  }}
                />
              </div>
              {canViewCoordinates&&<select aria-label="Coordenadas dos endereços" value={coordinates} onChange={e=>{setCoordinates(e.target.value);setPage(1);clearSelection();}}><option value="">Todos os endereços</option><option value="with">Com coordenadas</option><option value="without">Sem coordenadas ou incompletos</option></select>}
              <span className="client-count" aria-label={`${total} clientes`}>
                {total}
              </span>
              <select
                aria-label="Tipo de contrato"
                value={contract}
                onChange={(event) => {
                  setContract(event.target.value);
                  if (event.target.value === "none" || !event.target.value)
                    setExtraContracts([]);
                  setPage(1);
                  clearSelection();
                }}
              >
                <option value="">Todos</option>
                {contractOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <details className="contract-multi-filter">
                <summary>
                  Combinar contratos
                  {extraContracts.length ? ` (${extraContracts.length})` : ""}
                </summary>
                <fieldset className="contract-tag-options">
                  <legend>Cliente deve ter todos os contratos marcados</legend>
                  {contractOptions
                    .filter(
                      (option) =>
                        option.value !== "none" && option.value !== contract,
                    )
                    .map((option) => (
                      <label className="checkbox-line" key={option.value}>
                        <input
                          type="checkbox"
                          checked={extraContracts.includes(option.value)}
                          onChange={(e) => {
                            setExtraContracts((current) =>
                              e.target.checked
                                ? [...current, option.value]
                                : current.filter(
                                    (value) => value !== option.value,
                                  ),
                            );
                            if (contract === "none") setContract("");
                            setPage(1);
                            clearSelection();
                          }}
                        />
                        {option.label}
                      </label>
                    ))}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      setExtraContracts([]);
                      setContract("");
                      setPage(1);
                      clearSelection();
                    }}
                  >
                    Limpar contratos
                  </button>
                </fieldset>
              </details>
              {canEdit && (
                <>
                  <select
                    aria-label="Estado dos clientes"
                    value={status}
                    onChange={(event) => {
                      setStatus(event.target.value);
                      setPage(1);
                      clearSelection();
                    }}
                  >
                    <option value="all">Ativos e inativos</option>
                    <option value="active">Ativos</option>
                    <option value="inactive">Inativos</option>
                    <option value="deleted">Excluídos</option>
                  </select>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Gerenciar clientes"
                    aria-expanded={toolsOpen}
                    onClick={() => setToolsOpen(!toolsOpen)}
                  >
                    <Settings2 size={18} />
                  </button>
                </>
              )}
              {(query ||
                coordinates ||
                contract ||
                extraContracts.length > 0 ||
                status !== (canEdit ? "all" : "active")) && (
                <button
                  type="button"
                  className="button secondary compact"
                  onClick={() => {
                    setQuery("");
                    setCoordinates("");
                    setContract("");
                    setExtraContracts([]);
                    setStatus(canEdit ? "all" : "active");
                    setPage(1);
                    clearSelection();
                  }}
                >
                  Limpar
                </button>
              )}
            </div>
            {canEdit && toolsOpen && (
              <div className="client-bulk-toolbar">
                <button
                  type="button"
                  className="button secondary compact"
                  disabled={!total || bulkBusy}
                  onClick={() => {
                    setSelectAll(true);
                    setSelected([]);
                  }}
                >
                  Selecionar todos os {total} resultados
                </button>
                <button
                  type="button"
                  className="button secondary compact"
                  onClick={clearSelection}
                >
                  Desmarcar todos
                </button>
                <span>{count} selecionados</span>
                {status === "deleted" ? (
                  <button
                    type="button"
                    className="button secondary compact"
                    disabled={!count || bulkBusy}
                    onClick={() => prepareBulk("restore")}
                  >
                    Restaurar selecionados
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="button secondary compact"
                      disabled={!count || bulkBusy}
                      onClick={() => prepareBulk("deactivate")}
                    >
                      Desativar selecionados
                    </button>
                    <button
                      type="button"
                      className="button secondary compact"
                      disabled={!count || bulkBusy}
                      onClick={() => prepareBulk("activate")}
                    >
                      Ativar selecionados
                    </button>
                    <button
                      type="button"
                      className="button secondary compact danger"
                      disabled={!count || bulkBusy}
                      onClick={() => prepareBulk("delete")}
                    >
                      <Trash2 size={15} />
                      Excluir selecionados
                    </button>
                  </>
                )}
              </div>
            )}
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    {canEdit && toolsOpen && <th>Selecionar</th>}
                    <th>Cliente / unidade</th>
                    {canViewCoordinates&&<th>Localização</th>}
                    <th>Contato</th>
                    <th>Contratos</th>
                    <th>Origem</th>
                    <th>Estado</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((c) => (
                    <tr key={c.id}>
                      {canEdit && toolsOpen && (
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Selecionar ${c.data.name}`}
                            checked={
                              selectAll
                                ? !selected.includes(c.id)
                                : selected.includes(c.id)
                            }
                            onChange={(event) => {
                              setSelected((current) =>
                                (
                                  selectAll
                                    ? !event.target.checked
                                    : event.target.checked
                                )
                                  ? [...current, c.id]
                                  : current.filter((id) => id !== c.id),
                              );
                            }}
                          />
                        </td>
                      )}
                      <td>
                        <div className="cell-person">
                          <span className="client-icon">
                            <Building2 size={18} />
                          </span>
                          <div>
                            <div className="client-name-line">
                              <BusinessHoursBadge
                                enabled={c.business_hours_enabled}
                                hours={c.business_hours}
                                onCallDays={c.business_on_call_days}
                                note={c.business_hours_note}
                              />
                              <button type="button" className="client-name-button" onClick={() => setViewingClient(c.id)}>{c.data.name}</button>
                            </div>
                            <small>
                              {c.data.address || "Endereço não informado"}
                              {(c.service_addresses?.length || 0) > 1
                                ? ` · +${(c.service_addresses?.length || 1) - 1} endereço${
                                    (c.service_addresses?.length || 0) > 2 ? "s" : ""
                                  }`
                                : ""}
                            </small>
                            <small>
                              {c.code ? `Cód. ${c.code} · ` : "Sem código · "}
                              {c.data.document || "Cadastro individual"}
                            </small>
                          </div>
                        </div>
                      </td>
                      {canViewCoordinates&&<td><CoordinateStatus rows={c.coordinates}/></td>}
                      <td>
                        {c.data.contact || "—"}
                        <small>
                          {c.data.phone ||
                            c.data.email ||
                            "Contato não informado"}
                        </small>
                      </td>
                      <td>
                        <div className="tags">
                          {(c.contract_types ?? c.external_types)?.map(
                            (kind) => (
                              <span
                                className={`tag ${kind === "prestacao" ? "blue" : "orange"}`}
                                key={kind}
                              >
                                {contractLabel(kind)}
                              </span>
                            ),
                          )}
                          {!c.contract_types?.length && (
                            <span className="muted">Sem contrato</span>
                          )}
                        </div>
                      </td>
                      <td>
                        <ClientMatchBadge client={c} />{" "}
                        {c.api_check_enabled === false ? (
                          <span className="muted">
                            Verificação da API desativada
                          </span>
                        ) : Object.keys(c.differences).length ? (
                          <span
                            className="difference-label"
                            title="Dados editados localmente diferem da API"
                          >
                            <AlertTriangle size={14} />
                            Divergência local
                          </span>
                        ) : c.external_id || c.api_reference_id ? (
                          <span className="tag">
                            <Link2 size={13} />
                            API da loja
                          </span>
                        ) : (
                          <span className="muted">Local</span>
                        )}
                      </td>
                      <td>
                        <span className={`tag ${c.active ? "green" : ""}`}>
                          {c.deleted_at
                            ? "Excluído"
                            : c.active
                              ? "Ativo"
                              : "Inativo"}
                        </span>
                      </td>
                      <td>
                        {c.deleted_at ? (
                          <button
                            type="button"
                            className="button secondary compact"
                            disabled={bulkBusy}
                            onClick={() => prepareBulk("restore", c.id)}
                          >
                            Restaurar
                          </button>
                        ) : (
                          <>
                            <button
                              className="icon-button"
                              aria-label={`Abrir ${c.data.name}`}
                              onClick={() => setEdit(c)}
                            >
                              <PenLine size={16} />
                            </button>
                            {canEdit && (
                              <button
                                type="button"
                                className="icon-button"
                                aria-label={`Duplicar ${c.data.name}`}
                                title="Duplicar cliente"
                                disabled={copyBusy}
                                onClick={async () => {
                                  setCopyBusy(true);
                                  setLookupError("");
                                  try {
                                    if (copyRequest.current?.id !== c.id)
                                      copyRequest.current = {
                                        id: c.id,
                                        request_id: crypto.randomUUID(),
                                      };
                                    const copied = await send<Client>(
                                      `/api/clients/${c.id}/duplicate/`,
                                      {
                                        version: c.version,
                                        request_id:
                                          copyRequest.current.request_id,
                                      },
                                    );
                                    copyRequest.current = null;
                                    setEdit(copied);
                                    await onChange(
                                      "Cliente duplicado. Edite os dados da nova unidade.",
                                    );
                                  } catch (e) {
                                    setLookupError((e as Error).message);
                                  } finally {
                                    setCopyBusy(false);
                                  }
                                }}
                              >
                                <Copy size={16} />
                              </button>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                className="icon-button danger"
                                aria-label={`Excluir ${c.data.name}`}
                                disabled={bulkBusy}
                                onClick={() => prepareBulk("delete", c.id)}
                              >
                                <Trash2 size={16} />
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!list.length && (
              <p className="client-filter-empty">
                Nenhum cliente com esses filtros.
              </p>
            )}
            {pages > 1 && (
              <div className="store-pagination">
                <button
                  type="button"
                  className="button secondary compact"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                >
                  Anterior
                </button>
                <span>
                  Página {page} de {pages}
                </span>
                <button
                  type="button"
                  className="button secondary compact"
                  disabled={page >= pages}
                  onClick={() => setPage(page + 1)}
                >
                  Próxima
                </button>
              </div>
            )}
          </section>
          {viewingClient !== null && <ClientOverview key={viewingClient} clientId={viewingClient} onClose={() => setViewingClient(null)} onChanged={() => { void onChange(); }} />}
          {edit && !canEdit && canUpdateContacts ? (
            <ClientContactEditor
              item={edit}
              onClose={() => setEdit(undefined)}
              onSaved={async () => {
                setEdit(undefined);
                await onChange("Contatos atualizados.");
                const result = await send<{ results: Client[] }>(
                  "/api/clients/search/",
                  { q: query, page, status },
                );
                setList(result.results);
              }}
            />
          ) : (
            edit && (
              <ClientForm
                item={edit}
                services={services}
                canEdit={canEdit}
                canUpdateContacts={canUpdateContacts}
                canContracts={canContracts}
                canViewCoordinates={canViewCoordinates}
                canEditCoordinates={canEditCoordinates}
                onClose={() => {setEdit(undefined);setCoordinateRevision(n=>n+1);}}
                onSaved={async (updated) => {
                  if (updated)
                    setList((current) =>
                      current.map((client) =>
                        client.id === updated.id ? updated : client,
                      ),
                    );
                  setEdit(undefined);
                  await onChange("Cadastro atualizado.");
                }}
              />
            )
          )}
        </>
      )}
      {confirmation && (
        <Panel
          title="Confirmar ação em clientes"
          onClose={() => !bulkBusy && setConfirmation(null)}
        >
          <div className="panel-body">
            <p>
              {
                (
                  {
                    delete: "Excluir",
                    deactivate: "Desativar",
                    activate: "Ativar",
                    restore: "Restaurar",
                  } as Record<string, string>
                )[confirmation.operation]
              }{" "}
              {confirmation.count} cliente(s)?
            </p>
            <p className="muted">
              {confirmation.operation === "delete"
                ? "Serão retirados da agenda e poderão ser restaurados no filtro Excluídos. Atendimentos e ordens de serviço antigas serão preservados. Nenhum dado será apagado na loja."
                : confirmation.operation === "restore"
                  ? "Voltarão à lista como inativos. Ative-os quando desejar liberar novos agendamentos."
                  : "Atendimentos anteriores serão mantidos. Clientes inativos não podem receber novos agendamentos."}
            </p>
            <ErrorBox message={confirmError} />
            <div className="comparison-actions">
              <button
                type="button"
                className="button secondary"
                disabled={bulkBusy}
                onClick={() => setConfirmation(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="button primary"
                disabled={bulkBusy}
                onClick={async () => {
                  setBulkBusy(true);
                  setConfirmError("");
                  try {
                    await send("/api/clients/bulk/", {
                      token: confirmation.token,
                    });
                    setConfirmation(null);
                    clearSelection();
                    setPage(1);
                    await onChange("Clientes atualizados.");
                  } catch (failure) {
                    setConfirmError((failure as Error).message);
                  } finally {
                    setBulkBusy(false);
                  }
                }}
              >
                {bulkBusy ? "Processando…" : "Confirmar"}
              </button>
            </div>
          </div>
        </Panel>
      )}
    </>
  );
}
function ClientForm({
  item,
  services,
  canEdit,
  canUpdateContacts,
  canContracts,
  canViewCoordinates=false,
  canEditCoordinates=false,
  onClose,
  onSaved,
}: {
  item: Client;
  services: Service[];
  canEdit: boolean;
  canUpdateContacts: boolean;
  canContracts: boolean;
  canViewCoordinates?: boolean;
  canEditCoordinates?: boolean;
  onClose: () => void;
  onSaved: (updated?: Client) => void;
}) {
  const [data, setData] = useState({
      name: item?.data.name || "",
      document: item?.data.document || "",
      email: item?.data.email || "",
      phone: item?.data.phone || "",
      address: item?.data.address || "",
      contact: item?.data.contact || "",
    }),
    [code, setCode] = useState(item.code || ""),
    [apiCheck, setApiCheck] = useState(item.api_check_enabled !== false),
    [apiLocalTypes, setApiLocalTypes] = useState<number[]>(
      item.api_local_contract_types || [],
    ),
    [contractTypes, setContractTypes] = useState<number[]>(
      item.local_contract_types || [],
    ),
    [apiContractTypes, setApiContractTypes] = useState<string[] | null>(
      item.api_contract_types_override ?? null,
    ),
    [delivery, setDelivery] = useState(item.client_delivery || "default"),
    [hoursEnabled, setHoursEnabled] = useState(
      item.business_hours_enabled || false,
    ),
    [businessHours, setBusinessHours] = useState(item.business_hours || {}),
    [onCallDays, setOnCallDays] = useState(item.business_on_call_days || []),
    [hoursNote, setHoursNote] = useState(item.business_hours_note || ""),
    [active, setActive] = useState(item?.active ?? true),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [tab, setTab] = useState("contact"),
    [restores, setRestores] = useState<string[]>([]);
  const [contractOptions, setContractOptions] = useState<
    { id: number; name: string; available_in_api?: boolean }[]
  >([]);
  const [defaultService, setDefaultService] = useState(
    item.default_service || 0,
  );
  const [useDefaultService, setUseDefaultService] = useState(
    !!item.default_service,
  );
  const [extraAddresses, setExtraAddresses] = useState(() =>
    draftFromClient(item.extra_addresses),
  );
  useEffect(() => {
    api<{ id: number; name: string; available_in_api?: boolean }[]>(
      "/api/contract-types/",
    )
      .then(setContractOptions)
      .catch((e) => setError(e.message));
  }, [item.contract_source]);
  const [comparison, setComparison] = useState<ClientPreview | null>(null);
  const [matchBusy, setMatchBusy] = useState(false);
  const labels: Record<string, string> = {
    name: "Nome da empresa / unidade",
    document: "CPF / CNPJ",
    email: "E-mail para ordens de serviço",
    phone: "Telefone",
    address: "Endereço completo",
    contact: "Pessoa de contato",
  };
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (useDefaultService && !defaultService)
        throw new Error("Selecione o serviço padrão deste cliente.");
      const local: Record<string, string> = { ...item.local_data };
      for (const [k, v] of Object.entries(data)) {
        if (v !== (item.data as any)[k]) local[k] = v;
      }
      for (const k of restores) delete local[k];
      const updated = await send<Client>(
        `/api/clients/${item.id}/`,
        {
          local_data: local,
          extra_addresses: payloadFromDraft(extraAddresses),
          active,
          api_check_enabled: apiCheck,
          code: code.trim(),
          ...(item.contract_source !== "local"
            ? { api_local_contract_types: apiLocalTypes }
            : {}),
          ...(item.contract_source === "local"
            ? { local_contract_types: contractTypes }
            : JSON.stringify(apiContractTypes) !==
                JSON.stringify(item.api_contract_types_override ?? null)
              ? { api_contract_types_override: apiContractTypes }
              : {}),
          client_delivery: delivery,
          default_service: useDefaultService ? defaultService : null,
          business_hours_enabled: hoursEnabled,
          business_hours: businessHours,
          business_on_call_days: onCallDays,
          business_hours_note: hoursNote,
          version: item.version,
        },
        "PATCH",
      );
      onSaved(updated);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel
      title={item.data.name}
      subtitle="Cada empresa ou unidade tem seus próprios contratos."
      onClose={onClose}
      wide
    >
      {item && (
        <div className="detail-tabs panel-tabs">
          <button
            className={tab === "contact" ? "active" : ""}
            onClick={() => setTab("contact")}
          >
            Contato e origem
          </button>
          <button
            className={tab === "contracts" ? "active" : ""}
            onClick={() => setTab("contracts")}
          >
            Contratos (
            {item.contract_source === "local"
              ? contractTypes.length
              : (apiContractTypes ?? item.external_types).length +
                apiLocalTypes.length}
            )
          </button>
        </div>
      )}
      <div className="panel-body">
        <ErrorBox message={error} />
        {item && tab === "contact" && !comparison && (
          <div className="client-match-panel">
            <ClientMatchBadge client={item} />
            <span>
              {!apiCheck
                ? "Verificação da API desativada para este cliente."
                : item.external_id || item.api_reference_id
                  ? "Vinculado ao Ponto Net; comparação baseada na última consulta."
                  : "Ainda não vinculado à loja."}
            </span>
            {canEdit && (
              <button
                type="button"
                className="button secondary compact"
                disabled={matchBusy || !apiCheck}
                onClick={async () => {
                  if (
                    Object.entries(data).some(
                      ([key, value]) =>
                        value !== ((item.data as any)[key] || ""),
                    ) ||
                    active !== item.active ||
                    code !== item.code ||
                    apiCheck !== (item.api_check_enabled !== false) ||
                    JSON.stringify(apiLocalTypes) !==
                      JSON.stringify(item.api_local_contract_types || []) ||
                    delivery !== (item.client_delivery || "default") ||
                    JSON.stringify(contractTypes) !==
                      JSON.stringify(item.local_contract_types || []) ||
                    JSON.stringify(apiContractTypes) !==
                      JSON.stringify(
                        item.api_contract_types_override ?? null,
                      ) ||
                    restores.length
                  ) {
                    setError(
                      "Salve as alterações do cadastro antes de conferir com a API.",
                    );
                    return;
                  }
                  setMatchBusy(true);
                  setError("");
                  try {
                    setComparison(
                      await send<ClientPreview>("/api/store-clients/preview/", {
                        client_id: item.id,
                      }),
                    );
                  } catch (failure) {
                    setError((failure as Error).message);
                  } finally {
                    setMatchBusy(false);
                  }
                }}
              >
                Conferir agora
              </button>
            )}
          </div>
        )}
        {comparison ? (
          <StoreComparison
            preview={comparison}
            onClose={() => setComparison(null)}
            onUpdated={() => onSaved()}
          />
        ) : tab === "contact" ? (
          <form onSubmit={save}>
            <div className="form-grid">
              <Field
                label="Código do cliente"
                hint={
                  (item.external_id || item.api_reference_id) && apiCheck
                    ? `Código original na API: ${item.source_code || "Não informado"}. A alteração vale somente nesta agenda.`
                    : "Cadastro local antigo: código opcional."
                }
              >
                <input
                  aria-label="Código do cliente"
                  value={code}
                  maxLength={100}
                  disabled={!canEdit}
                  onChange={(event) => setCode(event.target.value)}
                />
              </Field>
              {Object.entries(labels).map(([key, label]) => (
                <div key={key} className={`field ${key === "name" || key === "address" ? "full" : ""}`}>
                  <span><label htmlFor={`client-field-${key}`}>{label}</label></span>
                  <div className={key==="address" ? "client-address-line" : undefined}>
                  <input id={`client-field-${key}`}
                    type={key === "email" ? "email" : "text"}
                    required={key === "name"}
                    disabled={
                      !canEdit ||
                      (["phone", "email", "address", "contact"].includes(key) &&
                        !canUpdateContacts)
                    }
                    value={(data as any)[key]}
                    onChange={(e) => {
                      setData({ ...data, [key]: e.target.value });
                      setRestores(restores.filter((k) => k !== key));
                    }}
                  />
                  {key==="address"&&canViewCoordinates&&!!data.address.trim()&&<ClientCoordinates client={item.id} id="primary" address={data.address} enabled={canEditCoordinates} onSaved={()=>{item.data={...item.data,address:data.address};}}/>}
                  </div>
                  {item?.differences[key] && !restores.includes(key) && (
                    <span className="source-diff">
                      <AlertTriangle size={13} />
                      Na API: {item.differences[key].source || "(vazio)"}
                      {canEdit && (
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => {
                            setData({
                              ...data,
                              [key]: (item.source_data as any)[key] || "",
                            });
                            setRestores([...restores, key]);
                          }}
                        >
                          <RotateCcw size={12} />
                          Usar API
                        </button>
                      )}
                    </span>
                  )}
                </div>
              ))}
              <ClientExtraAddresses
                rows={extraAddresses}
                location={canViewCoordinates ? row => row.address.trim() ? <ClientCoordinates client={item.id} id={row.id||""} address={row.address} enabled={canEditCoordinates} onSaved={()=>{
                  const extras=item.service_addresses?.map(a=>a.id===row.id?{...a,address:row.address}:a);
                  if(extras) item.service_addresses=extras;
                }}/> : null : undefined}
                disabled={
                  !canEdit || !canUpdateContacts
                }
                onChange={setExtraAddresses}
              />
              <Field
                label="Ordem de Serviço ao concluir o atendimento"
                full
                hint="Esta escolha tem prioridade sobre o serviço e o padrão do sistema. Não altera ordens de serviço já concluídas."
              >
                <select
                  disabled={!canEdit}
                  value={delivery}
                  onChange={(e) => setDelivery(e.target.value)}
                >
                  <option value="default">
                    Usar padrão do serviço / sistema
                  </option>
                  <option value="email">Enviar e-mail automaticamente</option>
                  <option value="whatsapp">
                    Compartilhar por WhatsApp no aplicativo
                  </option>
                  <option value="ask">Perguntar ao técnico ao concluir</option>
                  <option value="none">Não enviar</option>
                </select>
                {delivery === "email" && (
                  <small>
                    Destino: {data.email || "cadastre um e-mail acima"}. O envio
                    depende do SMTP configurado.
                  </small>
                )}
                {delivery === "whatsapp" && (
                  <small>
                    Ao concluir no Android, abre o compartilhamento do PDF. O
                    técnico confirma o destinatário e o envio no WhatsApp.
                  </small>
                )}
              </Field>
              <div className="field full">
                <label className="checkbox-line">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={useDefaultService}
                    onChange={(event) =>
                      setUseDefaultService(event.target.checked)
                    }
                  />
                  Definir serviço cobrado padrão
                </label>
                {useDefaultService && (
                  <Field
                    label="Serviço padrão deste cliente"
                    hint="Selecionado automaticamente em novos agendamentos. Pode ser alterado ao agendar."
                  >
                    <ServicePicker
                      value={defaultService}
                      onChange={setDefaultService}
                      disabled={!canEdit}
                      label="Serviço padrão deste cliente"
                      services={services.filter(service => service.billing_mode !== "quantity" || service.quota_clients?.includes(item.id))}
                    />
                  </Field>
                )}
              </div>
            </div>
            <label className="checkbox-line">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
              />
              Cliente ativo
            </label>
            <fieldset className="hours-fieldset" disabled={!canEdit}>
              <BusinessHoursEditor
                enabled={hoursEnabled}
                hours={businessHours}
                onCallDays={onCallDays}
                onCallDaysChange={setOnCallDays}
                note={hoursNote}
                onNoteChange={setHoursNote}
                onChange={(enabled, hours) => {
                  setHoursEnabled(enabled);
                  setBusinessHours(hours);
                }}
              />
            </fieldset>
            <label className="checkbox-line">
              <input
                type="checkbox"
                disabled={!canEdit}
                checked={!apiCheck}
                onChange={(e) => setApiCheck(!e.target.checked)}
              />
              Desabilitar verificação na API para este cliente
            </label>
            {!apiCheck && (
              <p className="muted">
                Consultas automáticas e alertas de divergência ficam
                desativados. Os demais clientes não são afetados.
              </p>
            )}
            {(item.external_id || item.api_reference_id) && (
              <div className="notice">
                <Link2 size={16} />
                <div>
                  Referência na loja:{" "}
                  {item.external_id || item.api_reference_id}
                  {item.api_reference_id && " · Unidade independente"}
                  <p>
                    Última consulta:{" "}
                    {item.last_synced_at
                      ? dateTime(item.last_synced_at)
                      : "Ainda não sincronizado"}
                    . Alterações locais são preservadas por campo.
                  </p>
                </div>
              </div>
            )}
            <div className="form-footer">
              <button
                type="button"
                className="button secondary"
                onClick={onClose}
              >
                Fechar
              </button>
              {canEdit && <Submit busy={busy} />}
            </div>
          </form>
        ) : (
          <form onSubmit={save}>
            <h3>Contratos deste cliente</h3>
            {item.contract_source !== "local" ? (
              <div className="client-contract-tags">
                <p className="muted">
                  Etiquetas para organizar e filtrar este cliente. Não alteram
                  preços nem cobranças.
                </p>
                <label className="checkbox-line">
                  <input
                    type="checkbox"
                    checked={apiContractTypes !== null}
                    disabled={!canEdit}
                    onChange={(e) =>
                      setApiContractTypes(
                        e.target.checked ? [...item.external_types] : null,
                      )
                    }
                  />
                  Definir contratos somente nesta agenda
                </label>
                <p className="muted">
                  {item.external_id
                    ? `Na API: ${item.external_types.map(contractLabel).join(", ") || "Sem contrato"}.`
                    : "Cliente sem vínculo com a API. A seleção manual vale somente para esta unidade."}{" "}
                  {apiContractTypes === null
                    ? "Seguindo a API."
                    : "Seleção local preservada nas sincronizações."}
                </p>
                <fieldset
                  disabled={!canEdit || apiContractTypes === null}
                  className="contract-tag-options"
                >
                  <legend>Etiquetas de contrato</legend>
                  {apiContractKinds.map((kind) => (
                    <label className="checkbox-line" key={kind}>
                      <input
                        type="checkbox"
                        checked={(
                          apiContractTypes ?? item.external_types
                        ).includes(kind)}
                        onChange={(e) =>
                          setApiContractTypes((current) =>
                            e.target.checked
                              ? [...(current ?? item.external_types), kind]
                              : (current ?? item.external_types).filter(
                                  (value) => value !== kind,
                                ),
                          )
                        }
                      />
                      {contractLabel(kind)}
                    </label>
                  ))}
                </fieldset>
                <fieldset className="contract-tag-options" disabled={!canEdit}>
                  <legend>Grupos personalizados</legend>
                  {contractOptions
                    .filter((type) => type.available_in_api)
                    .map((type) => (
                      <label className="checkbox-line" key={type.id}>
                        <input
                          type="checkbox"
                          checked={apiLocalTypes.includes(type.id)}
                          onChange={(e) =>
                            setApiLocalTypes((current) =>
                              e.target.checked
                                ? [...current, type.id]
                                : current.filter((id) => id !== type.id),
                            )
                          }
                        />
                        {type.name}
                      </label>
                    ))}
                  {!contractOptions.some((type) => type.available_in_api) && (
                    <p className="muted">
                      Crie grupos na aba Grupos de contratos.
                    </p>
                  )}
                </fieldset>
                {apiContractTypes !== null &&
                  !apiContractTypes.length &&
                  !apiLocalTypes.length && (
                    <p className="muted">Sem contrato nesta agenda.</p>
                  )}
                {apiCheck &&
                  apiContractTypes !== null &&
                  (item.external_id || item.api_reference_id) &&
                  [...new Set(apiContractTypes)].sort().join() !==
                    [...new Set(item.external_types)].sort().join() && (
                    <p className="difference-label">
                      Divergência local: as etiquetas acima diferem da API.
                    </p>
                  )}
              </div>
            ) : (
              <>
                <p className="muted">
                  Selecione os tipos ativos. Sem opções marcadas, o cliente fica
                  sem contrato.
                </p>
                <label className="checkbox-line">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={!contractTypes.length}
                    onChange={() => setContractTypes([])}
                  />
                  Sem contrato ativo
                </label>
                {contractOptions.map((type) => (
                  <label key={type.id} className="checkbox-line">
                    <input
                      type="checkbox"
                      disabled={!canEdit}
                      checked={contractTypes.includes(type.id)}
                      onChange={(e) =>
                        setContractTypes(
                          e.target.checked
                            ? [...contractTypes, type.id]
                            : contractTypes.filter((id) => id !== type.id),
                        )
                      }
                    />
                    {type.name}
                  </label>
                ))}
                {!contractOptions.length && (
                  <p className="muted">
                    {canContracts
                      ? "Cadastre os tipos em Configurações → Contratos."
                      : "Nenhum tipo de contrato disponível."}
                  </p>
                )}
              </>
            )}
            <div className="form-footer">
              <button
                type="button"
                className="button secondary"
                onClick={onClose}
              >
                Fechar
              </button>
              {canEdit && <Submit busy={busy} />}
            </div>
          </form>
        )}
      </div>
    </Panel>
  );
}

const PriceCatalog = lazy(() => import("./priceCatalog").then(module => ({default: module.PriceCatalog})));

export function ResourcesPage({
  services,
  vehicles,
  canEdit,
  onChange,
  fleetEnabled = false,
  readOnly = false,
}: {
  services: Service[];
  vehicles: Vehicle[];
  canEdit: boolean;
  onChange: (m?: string) => Promise<void>;
  fleetEnabled?: boolean;
  readOnly?: boolean;
}) {
  const [tab, setTab] = useState("services"),
    [edit, setEdit] = useState<any>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const fresh = () =>
    tab === "services"
      ? {
          name: "",
          category: "external",
          price: "0.00",
          billing_mode: "fixed",
          billing_interval: 60,
          minimum_minutes: 60,
          tolerance_minutes: 0,
          client_report_options: {},
          internal_report_options: {},
          email_client: null,
          email_internal: null,
          checklist_mode: "default",
          completion_checklist: [],
          duration: 60,
          active: true,
        }
      : { name: "", plate: "", notes: "", active: true };
  return (
    <>
      <PageHeading
        eyebrow="ADMINISTRAÇÃO"
        title={fleetEnabled ? "Serviços" : "Serviços e veículos"}
        text={
          fleetEnabled
            ? "Tabela de preços e duração padrão dos serviços."
            : "Tabela de preços, duração padrão e frota disponível."
        }
      >
        {canEdit && tab !== "general" && (
          <button
            className="button primary"
            onClick={() => {
              setError("");
              setEdit(fresh());
            }}
          >
            <Plus size={17} />
            {tab === "services" ? "Novo serviço" : "Novo veículo"}
          </button>
        )}
      </PageHeading>
      <div className="page-tabs">
        <button
          className={tab === "services" ? "active" : ""}
          onClick={() => setTab("services")}
        >
          <BriefcaseBusiness size={17} />
          Serviços
        </button>
        <button
          className={tab === "general" ? "active" : ""}
          onClick={() => setTab("general")}
        >
          <Search size={17} />
          Valores gerais
        </button>
        {!fleetEnabled && (
          <button
            className={tab === "vehicles" ? "active" : ""}
            onClick={() => setTab("vehicles")}
          >
            <Car size={17} />
            Veículos
          </button>
        )}
      </div>
      {tab === "general" ? (
        <Suspense fallback={<p className="muted">Carregando valores…</p>}><PriceCatalog readOnly={readOnly} /></Suspense>
      ) : (
        <section className="table-surface">
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  {(tab === "services"
                    ? ["Serviço", "Código", "Valor", "Duração", "Estado", ""]
                    : ["Veículo", "Placa", "Observações", "Estado", ""]
                  ).map((h, i) => (
                    <th key={i}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(tab === "services" ? services : vehicles).map((item) => (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.name}</strong>
                    </td>
                    {"category" in item ? (
                      <>
                        <td>{item.code || 0}</td>
                        <td>{money(item.price)}</td>
                        <td>{item.duration} min</td>
                      </>
                    ) : (
                      <>
                        <td>
                          <span className="plate">{item.plate}</span>
                        </td>
                        <td>{item.notes || "—"}</td>
                      </>
                    )}
                    <td>
                      <span className={`tag ${item.active ? "green" : ""}`}>
                        {item.active ? "Ativo" : "Inativo"}
                      </span>
                    </td>
                    <td>
                      {canEdit && (
                        <button
                          className="icon-button"
                          aria-label={`Editar ${item.name}`}
                          onClick={() => {
                            setError("");
                            setEdit({ ...item });
                          }}
                        >
                          <PenLine size={16} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {edit && (
        <Panel
          title={`${edit.id ? "Editar" : "Novo"} ${tab === "services" ? "serviço" : "veículo"}`}
          onClose={() => setEdit(null)}
        >
          <form
            className="panel-body"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError("");
              try {
                await send(
                  `/api/${tab}/${edit.id ? edit.id + "/" : ""}`,
                  edit,
                  edit.id ? "PATCH" : "POST",
                );
                setEdit(null);
                await onChange();
              } catch (err) {
                setError((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="form-grid">
              <Field label="Nome" full>
                <input
                  required
                  value={edit.name}
                  onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                />
              </Field>
              {tab === "services" ? (
                <>
                  <Field label="Código do serviço">
                    <input type="number" min={0} max={2147483647} step={1}
                      value={edit.code ?? 0}
                      onChange={(e) => setEdit({ ...edit, code: Number(e.target.value) })} />
                  </Field>
                  <Field label="Forma de cobrança">
                    <select
                      value={edit.billing_mode || "fixed"}
                      onChange={(e) =>
                        setEdit({ ...edit, billing_mode: e.target.value })
                      }
                    >
                      <option value="fixed">Valor fixo</option>
                      <option value="hourly">Por hora</option>
                      <option value="quantity">Por quantidade / cota</option>
                    </select>
                  </Field>
                  {edit.billing_mode === "hourly" && (
                    <>
                      <Field label="Arredondar a cada">
                        <select
                          value={edit.billing_interval}
                          onChange={(e) =>
                            setEdit({
                              ...edit,
                              billing_interval: Number(e.target.value),
                              minimum_minutes:
                                Math.ceil(
                                  edit.minimum_minutes / Number(e.target.value),
                                ) * Number(e.target.value),
                              tolerance_minutes: Math.min(
                                edit.tolerance_minutes,
                                Number(e.target.value) - 1,
                              ),
                            })
                          }
                        >
                          {[15, 30, 60].map((v) => (
                            <option key={v} value={v}>
                              {v} minutos
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field
                        label="Tempo mínimo cobrado (min)"
                        hint="Tempo mínimo faturado, mesmo que o serviço termine antes."
                      >
                        <input
                          type="number"
                          min={edit.billing_interval}
                          max="720"
                          step={edit.billing_interval}
                          value={edit.minimum_minutes}
                          onChange={(e) =>
                            setEdit({
                              ...edit,
                              minimum_minutes: Number(e.target.value),
                            })
                          }
                        />
                      </Field>
                      <Field label="Tolerância (min)">
                        <input
                          type="number"
                          min="0"
                          max={edit.billing_interval - 1}
                          value={edit.tolerance_minutes}
                          onChange={(e) =>
                            setEdit({
                              ...edit,
                              tolerance_minutes: Number(e.target.value),
                            })
                          }
                        />
                      </Field>
                      <p className="muted full">
                        Com esta regra, {edit.minimum_minutes + edit.tolerance_minutes} min de atendimento
                        cobram {edit.minimum_minutes} min. A partir do segundo seguinte, começa outro bloco
                        de {edit.billing_interval} min. O cálculo desconta pausas e usa a regra salva no agendamento.
                      </p>
                    </>
                  )}
                  {edit.billing_mode === "hourly" && <Field label="Duração padrão (min)">
                    <input
                      type="number"
                      min={15}
                      max={720}
                      required
                      value={edit.duration}
                      onChange={(e) =>
                        setEdit({ ...edit, duration: Number(e.target.value) })
                      }
                    />
                  </Field>}
                  {edit.billing_mode === "quantity" && <>
                    <Field label="Atendimentos incluídos"><input type="number" min={1} required value={edit.quantity_limit ?? 1} onChange={e => setEdit({ ...edit, quantity_limit: Number(e.target.value) })} /></Field>
                    <Field label="Período da cota"><select value={edit.quantity_period || "month"} onChange={e => setEdit({ ...edit, quantity_period: e.target.value })}><option value="month">Mês</option><option value="year">Ano</option></select></Field>
                    <Field label="Valor por atendimento excedente (R$)"><input type="number" min={0} step="0.01" required value={edit.quantity_excess_price ?? "0.00"} onChange={e => setEdit({ ...edit, quantity_excess_price: e.target.value })} /></Field>
                    <p className="muted">Após salvar, vincule os clientes em Clientes e contratos → Serviços com cota.</p>
                  </>}
                  <Field
                    label={
                      edit.billing_mode === "hourly"
                        ? "Tarifa por hora (R$)"
                        : edit.billing_mode === "quantity" ? "Valor para clientes sem cota (R$)" : "Valor do serviço (R$)"
                    }
                  >
                    <input
                      type="number"
                      required
                      step="0.01"
                      min="0"
                      value={edit.price}
                      onChange={(e) =>
                        setEdit({ ...edit, price: e.target.value })
                      }
                    />
                  </Field>
                </>
              ) : (
                <>
                  <Field label="Placa" full>
                    <input
                      required
                      value={edit.plate}
                      maxLength={10}
                      onChange={(e) =>
                        setEdit({
                          ...edit,
                          plate: e.target.value.toUpperCase(),
                        })
                      }
                    />
                  </Field>
                  <Field label="Observações" full>
                    <textarea
                      value={edit.notes}
                      onChange={(e) =>
                        setEdit({ ...edit, notes: e.target.value })
                      }
                    />
                  </Field>
                </>
              )}
            </div>
            {tab === "services" && (
              <>
                <h3>Ordens de Serviço deste tipo de serviço</h3>
                <p className="muted">
                  Use o padrão do sistema ou personalize somente as seções
                  desejadas.
                </p>
                <details>
                  <summary>O.S. do cliente</summary>
                  <ReportSections
                    kind="client"
                    inherit
                    value={edit.client_report_options || {}}
                    onChange={(v) =>
                      setEdit({ ...edit, client_report_options: v })
                    }
                  />
                </details>
                <details>
                  <summary>O.S. interna</summary>
                  <ReportSections
                    kind="internal"
                    inherit
                    value={edit.internal_report_options || {}}
                    onChange={(v) =>
                      setEdit({ ...edit, internal_report_options: v })
                    }
                  />
                </details>
                <details>
                  <summary>O.S. para impressão</summary>
                  <ReportSections
                    kind="print"
                    inherit
                    value={edit.print_report_options || {}}
                    onChange={(v) =>
                      setEdit({ ...edit, print_report_options: v })
                    }
                  />
                </details>
                <div className="form-grid">
                  <Field label="Entrega ao cliente">
                    <select
                      value={edit.client_delivery || "default"}
                      onChange={(e) =>
                        setEdit({
                          ...edit,
                          client_delivery: e.target.value,
                          email_client: null,
                        })
                      }
                    >
                      <option value="default">Usar padrão do sistema</option>
                      <option value="email">
                        E-mail automático ao concluir
                      </option>
                      <option value="ask">
                        Técnico escolhe a forma de envio
                      </option>
                      <option value="none">Não enviar</option>
                    </select>
                  </Field>
                  {[["email_internal", "E-mail interno"]].map(
                    ([key, label]) => (
                      <Field key={key} label={label}>
                        <select
                          value={
                            edit[key] == null ? "inherit" : String(edit[key])
                          }
                          onChange={(e) =>
                            setEdit({
                              ...edit,
                              [key]:
                                e.target.value === "inherit"
                                  ? null
                                  : e.target.value === "true",
                            })
                          }
                        >
                          <option value="inherit">
                            Usar padrão do sistema
                          </option>
                          <option value="true">Enviar ao concluir</option>
                          <option value="false">Não enviar</option>
                        </select>
                      </Field>
                    ),
                  )}
                </div>
                <Field label="Fotos da execução">
                  <select
                    value={edit.photo_policy || "default"}
                    onChange={(e) =>
                      setEdit({ ...edit, photo_policy: e.target.value })
                    }
                  >
                    <option value="default">Seguir padrão do sistema</option>
                    <option value="before_after">
                      Exigir fotos de antes e depois
                    </option>
                  </select>
                </Field>
                <ServiceChecklist
                  mode={edit.checklist_mode || "default"}
                  items={edit.completion_checklist || []}
                  onMode={(checklist_mode) =>
                    setEdit({
                      ...edit,
                      checklist_mode,
                      completion_checklist:
                        checklist_mode === "custom"
                          ? edit.completion_checklist || []
                          : [],
                    })
                  }
                  onItems={(completion_checklist) =>
                    setEdit({ ...edit, completion_checklist })
                  }
                />
              </>
            )}
            <label className="checkbox-line">
              <input
                type="checkbox"
                checked={edit.active}
                onChange={(e) => setEdit({ ...edit, active: e.target.checked })}
              />
              Ativo
            </label>
            <ErrorBox message={error} />
            <div className="form-footer">
              <Submit busy={busy} />
            </div>
          </form>
        </Panel>
      )}
    </>
  );
}

export function UsersPage({
  boot,
  onChange,
  canEdit = true,
}: {
  boot: Boot;
  canEdit?: boolean;
  onChange: (m?: string) => Promise<void>;
}) {
  const [permissionQuery, setPermissionQuery] = useState("");
  const [removing, setRemoving] = useState<User | null>(null);
  const [tab, setTab] = useState("users");
  const [filters, setFilters] = useState(blankUserFilter);
  const [userGroups, setUserGroups] = useState<UserGroup[]>([]);
  const [profiles, setProfiles] = useState<PermissionProfile[]>([]);
  const [photoCrop, setPhotoCrop] = useState<File | null>(null);
  const [users, setUsers] = useState<User[]>([]),
    [edit, setEdit] = useState<any>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const load = async () => {
    const [members, groups, templates] = await Promise.all([
      api<User[]>("/api/users/"),
      api<UserGroup[]>("/api/user-groups/?include_inactive=1"),
      api<PermissionProfile[]>("/api/permission-profiles/?include_inactive=1"),
    ]);
    setUsers(members);
    setUserGroups(groups);
    setProfiles(templates);
  };
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    setPhotoCrop(null);
  }, [edit?.id, !!edit]);
  function add() {
    const template = profiles
      .filter((p) => p.active && p.role === "technician")
      .sort((a, b) => a.id - b.id)[0];
    setEdit({
      username: "",
      first_name: "",
      last_name: "",
      email: "",
      role: "technician",
      specialty: "external",
      organizational_groups: userGroups
        .filter((g) => g.active && g.key === "external")
        .map((g) => g.id),
      is_technician: true,
      is_extra_technician: false,
      is_active: true,
      mobile_available: true,
      read_only: false,
      color: "#1464d8",
      phone: "",
      password: "",
      permission_profile: template?.id || null,
      follow_permission_profile: false,
      ...(template ? profileAssignment(template, userGroups) : {}),
      permission_overrides: template ? { ...template.permissions } : {},
    });
    setError("");
  }
  const permitted = (key: string): boolean => {
    if (edit?.follow_permission_profile)
      return !!profiles.find((p) => p.id === edit.permission_profile && p.active)?.permissions[key];
    const explicit = edit?.permission_overrides[key];
    if (typeof explicit === "boolean") return explicit;
    if (edit?.follow_permission_profile === false) return false;
    if (key === "fleet_view_issues")
      return (
        permitted("fleet_view") &&
        ["fleet_manage", "fleet_maintenance", "fleet_reports"].some(permitted)
      );
    if (
      [
        "fleet_resolve_issues",
        "fleet_force_return",
        "fleet_edit_issues",
        "edit_absences",
      ].includes(key)
    )
      return false;
    return boot.roles[edit?.role]?.includes(key) ?? false;
  };
  const shown = filterUsers(users, filters);
  const permissionEntries = matchingPermissions(boot.permissions, permissionQuery);
  return (
    <>
      <PageHeading
        eyebrow="CONTROLE DE ACESSO"
        title="Usuários e permissões"
        text="Contas, grupos e permissões da equipe."
      >
        {canEdit && tab === "users" && (
          <button className="button primary" onClick={add}>
            <Plus size={17} />
            Novo usuário
          </button>
        )}
      </PageHeading>
      <div
        className="page-tabs"
        role="tablist"
        aria-label="Gestão de usuários"
        onKeyDown={(e) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key))
            return;
          e.preventDefault();
          const tabs = ["users", "groups", "profiles"];
          const next =
            tabs[
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? tabs.length - 1
                  : (tabs.indexOf(tab) +
                      (e.key === "ArrowRight" ? 1 : tabs.length - 1)) %
                    tabs.length
            ];
          setTab(next);
          e.currentTarget
            .querySelector<HTMLButtonElement>(`#users-tab-${next}`)
            ?.focus();
        }}
      >
        {[
          ["users", "Usuários e permissões"],
          ["groups", "Grupos"],
          ["profiles", "Perfis de permissões"],
        ].map(([id, name]) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`users-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`users-panel-${id}`}
            tabIndex={tab === id ? 0 : -1}
            className={tab === id ? "active" : ""}
            onClick={() => setTab(id)}
          >
            {name}
          </button>
        ))}
      </div>
      {tab === "profiles" && (
        <div
          role="tabpanel"
          id="users-panel-profiles"
          aria-labelledby="users-tab-profiles"
        >
          <PermissionProfiles
            boot={boot}
            profiles={profiles}
            groups={userGroups}
            reload={load}
            canEdit={canEdit}
          />
        </div>
      )}
      <ErrorBox message={!edit ? error : ""} />
      {tab === "groups" && (
        <div
          role="tabpanel"
          id="users-panel-groups"
          aria-labelledby="users-tab-groups"
        >
          <UserGroups
            groups={userGroups}
            users={users}
            canEdit={canEdit}
            onChange={async () => {
              await load();
              await onChange();
            }}
          />
        </div>
      )}
      {tab === "users" && (
        <section
          className="table-surface"
          role="tabpanel"
          id="users-panel-users"
          aria-labelledby="users-tab-users"
        >
          <UserListFilters
            value={filters}
            onChange={setFilters}
            profiles={profileOptions(profiles)}
            groups={userGroups
              .filter((g) => g.active)
              .map((g) => ({ value: g.key, label: g.name }))}
          />
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Usuário</th>
                  <th>Perfil</th>
                  <th>Equipe</th>
                  <th>Acesso à agenda</th>
                  <th>Estado</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && users.length > 0 && (
                  <tr>
                    <td className="user-filters-empty" colSpan={6}>
                      Nenhum usuário com esses filtros.
                    </td>
                  </tr>
                )}
                {shown.map((u) => (
                  <tr key={u.id}>
                    <td>
                      <div className="cell-person">
                        <Avatar
                          name={u.name}
                          color={u.color}
                          image={u.avatar_thumb_url}
                          preview={u.avatar_url}
                        />
                        <div>
                          <strong>{u.name}</strong>
                          <small>@{u.username}</small>
                        </div>
                      </div>
                    </td>
                    <td>
                      {profiles.find((p) => p.id === u.permission_profile)
                        ?.name || "Permissões personalizadas"}
                      {u.is_extra_technician && <small>Técnico extra</small>}
                    </td>
                    <td>
                      {u.group_names
                        ? u.group_names.join(", ") || "Sem grupo"
                        : specialties[u.specialty] || "Administrativo"}
                    </td>
                    <td>
                      {u.capabilities.view_team
                        ? "Toda a equipe"
                        : "Próprios atendimentos"}
                    </td>
                    <td>
                      <span className={`tag ${u.is_active ? "green" : ""}`}>
                        {u.is_active ? "Ativo" : "Inativo"}
                      </span>
                    </td>
                    <td>
                      {canEdit && <button
                        className="icon-button"
                        aria-label={`Editar ${u.name}`}
                        onClick={() => {
                          setEdit(u.id !== boot.user.id && u.follow_permission_profile == null
                            ? { ...u, password: "", follow_permission_profile: false,
                                permission_overrides: { ...u.capabilities } }
                            : { ...u, password: "" });
                          setError("");
                        }}
                      >
                        <PenLine size={16} />
                      </button>}
                      {canEdit && u.id !== boot.user.id && !u.is_superuser && (
                        <button
                          className="icon-button"
                          aria-label={`Excluir ${u.name}`}
                          onClick={() => {
                            setRemoving(u);
                            setError("");
                          }}
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {removing && (
        <Panel title="Excluir usuário" onClose={() => setRemoving(null)}>
          <div className="panel-body">
            <p>
              Excluir o acesso de <strong>{removing.name}</strong>?
              Atendimentos, ordens de serviço e autoria serão preservados.
            </p>
            <p className="muted">
              Atendimentos abertos precisam ser reatribuídos ou encerrados antes
              da exclusão.
            </p>
            <ErrorBox message={error} />
            <div className="form-footer">
              <button
                type="button"
                className="button secondary"
                onClick={() => setRemoving(null)}
              >
                Voltar
              </button>
              <button
                type="button"
                className="button danger-ghost"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await send(`/api/users/${removing.id}/`, {}, "DELETE");
                    setRemoving(null);
                    await load();
                    await onChange("Acesso excluído. Histórico preservado.");
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Excluir acesso
              </button>
            </div>
          </div>
        </Panel>
      )}
      {edit && (
        <Panel
          title={edit.id ? "Editar usuário" : "Novo usuário"}
          subtitle="Permissões são verificadas no servidor em cada operação."
          onClose={() => { setPhotoCrop(null); setEdit(null); }}
          wide
        >
          <form
            className="panel-body"
            onSubmit={async (e) => {
              e.preventDefault();
              if (photoCrop) return;
              if (
                !userGroups.some(
                  (group) =>
                    group.active &&
                    edit.organizational_groups?.includes(group.id),
                )
              ) {
                setError("Selecione ao menos um grupo ativo para o usuário.");
                e.currentTarget
                  .querySelector<HTMLElement>(".user-team-options")
                  ?.focus();
                return;
              }

              setBusy(true);
              setError("");
              try {
                const payload = { ...edit };
                if (edit.id && !edit.profile_version && !edit.profileCleared)
                  delete payload.permission_profile;
                delete payload.profileCleared;
                if (edit.id === boot.user.id) {
                  payload.permission_overrides = {
                    ...boot.user.permission_overrides,
                    schedule_extra_technicians: permitted(
                      "schedule_extra_technicians",
                    ),
                    reserve_slots: permitted("reserve_slots"),
                    manage_agenda_lock: permitted("manage_agenda_lock"),
                    mobile_view_clients: permitted("mobile_view_clients"),
                    view_legacy_orders: permitted("view_legacy_orders"),
                    fleet_resolve_issues: permitted("fleet_resolve_issues"),
                    fleet_force_return: permitted("fleet_force_return"),
                    fleet_edit_issues: permitted("fleet_edit_issues"),
                    edit_absences: permitted("edit_absences"),
                    receive_dispatch_notices: permitted(
                      "receive_dispatch_notices",
                    ),
                  };
                  delete payload.role;
                  delete payload.is_active;
                }
                await send(
                  `/api/users/${edit.id ? edit.id + "/" : ""}`,
                  payload,
                  edit.id ? "PATCH" : "POST",
                );
                setEdit(null);
                await load();
                await onChange("Usuário e permissões salvos.");
              } catch (err) {
                setError((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="form-grid">
              <div className="user-photo-editor">
                <Avatar
                  name={
                    [edit.first_name, edit.last_name]
                      .filter(Boolean)
                      .join(" ") ||
                    edit.username ||
                    "Usuário"
                  }
                  image={
                    edit.avatar_remove
                      ? null
                      : edit.avatar_upload || edit.avatar_thumb_url
                  }
                  preview={edit.avatar_upload || edit.avatar_url}
                  color={edit.color}
                />
                <Field
                  label="Foto de perfil"
                  hint="JPEG, PNG ou WebP de até 20 MB."
                >
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={!!photoCrop}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) setPhotoCrop(file);
                    }}
                  />
                </Field>
                {(edit.avatar_upload || edit.avatar_thumb_url) && (
                  <button
                    type="button"
                    className="button secondary"
                    onClick={() => {
                      const { avatar_upload, ...rest } = edit;
                      setEdit({
                        ...rest,
                        avatar_remove: true,
                        avatar_expected: edit.avatar_revision || null,
                      });
                    }}
                  >
                    Remover foto
                  </button>
                )}
                {photoCrop && <div className="user-photo-crop"><AvatarCrop file={photoCrop}
                  onCancel={() => setPhotoCrop(null)}
                  onApply={(image) => {
                    setEdit({ ...edit, avatar_upload: image, avatar_remove: false,
                      avatar_expected: edit.avatar_revision || null });
                    setPhotoCrop(null);
                  }} /></div>}
              </div>
              <Field label="Nome">
                <input
                  required
                  value={edit.first_name}
                  onChange={(e) =>
                    setEdit({ ...edit, first_name: e.target.value })
                  }
                />
              </Field>
              <Field label="Sobrenome">
                <input
                  value={edit.last_name}
                  onChange={(e) =>
                    setEdit({ ...edit, last_name: e.target.value })
                  }
                />
              </Field>
              <Field label="Usuário de acesso">
                <input
                  required
                  value={edit.username}
                  onChange={(e) =>
                    setEdit({ ...edit, username: e.target.value })
                  }
                />
              </Field>
              <Field
                label={edit.id ? "Nova senha (opcional)" : "Senha"}
                hint="Mínimo de 8 caracteres; evite senhas comuns."
              >
                <PasswordInput
                  aria-label={edit.id ? "Nova senha (opcional)" : "Senha"}
                  required={!edit.id}
                  autoComplete="new-password"
                  value={edit.password}
                  onChange={(e) =>
                    setEdit({ ...edit, password: e.target.value })
                  }
                />
              </Field>
              <Field label="E-mail">
                <input
                  type="email"
                  value={edit.email}
                  onChange={(e) => setEdit({ ...edit, email: e.target.value })}
                />
              </Field>
              <Field label="Telefone">
                <input
                  value={edit.phone}
                  onChange={(e) => setEdit({ ...edit, phone: e.target.value })}
                />
              </Field>
              <div>
                <Field label="Perfil de permissões">
                  <select
                    disabled={edit.id === boot.user.id}
                    value={edit.permission_profile || ""}
                    onChange={(e) => {
                      const template = profiles.find(
                        (p) => p.id === Number(e.target.value),
                      );
                      if (!template) {
                        setEdit({ ...edit, permission_profile: null, profile_version: undefined,
                          follow_permission_profile: false, profileCleared: true });
                        return;
                      }
                      setEdit({
                        ...edit,
                        ...profileAssignment(template, userGroups),
                        profileCleared: false,
                        read_only: edit.id ? edit.read_only : (template.account_defaults?.read_only ?? false),
                        permission_overrides: edit.permission_overrides,
                      });
                    }}
                  >
                    <option value="">Permissões atuais / personalizadas</option>
                    {profiles
                      .filter(
                        (p) => !p.active && p.id === edit.permission_profile,
                      )
                      .map((p) => (
                        <option key={p.id} value={p.id} disabled>
                          {p.name} (removido)
                        </option>
                      ))}
                    {profiles
                      .filter((p) => p.active)
                      .map((p) => (
                        <option value={p.id} key={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </Field>
                <label className="check">
                  <input type="checkbox" checked={!!edit.follow_permission_profile}
                    disabled={edit.id === boot.user.id || !profiles.some((p) => p.active && p.id === edit.permission_profile)}
                    onChange={(e) => setEdit({ ...edit, follow_permission_profile: e.target.checked })}
                  />
                  Seguir permissões do perfil
                </label>
                <small className="muted">
                  {edit.follow_permission_profile
                    ? "As alterações nas permissões do perfil valem para este usuário."
                    : "Valem as permissões individuais deste usuário."}
                </small>
              </div>
              <Field label="Cor na agenda">
                <input
                  type="color"
                  value={edit.color}
                  onChange={(e) => setEdit({ ...edit, color: e.target.value })}
                />
              </Field>
            </div>
            <UserAccountSettings
              value={edit}
              groups={userGroups}
              protectSelf={edit.id === boot.user.id}
              requireGroup
              onChange={(patch) => setEdit({ ...edit, ...patch })}
            />
            <div className="form-section-title">
              <ShieldCheck size={20} />
              <h3>{edit.follow_permission_profile ? "Permissões do perfil" : "Permissões individuais"}</h3>
            </div>
            <p className="muted">
              A consulta não bloqueia as ações liberadas. O modo Somente
              visualização bloqueia alterações.
            </p>
            <PermissionSearch
              value={permissionQuery}
              onChange={setPermissionQuery}
              count={permissionEntries.length}
            />
            <PermissionGroups
              entries={permissionEntries}
              listClassName="permission-list"
              renderPermission={(key, label) => (
                <label key={key} className="permission-row">
                  <div>
                    <strong>{label}</strong>
                    <small>
                      {key === "view_legacy_orders"
                        ? "Desativada por padrão. Libera a aba e os arquivos antigos; também exige consultar ordens de serviço."
                        : key === "fleet_view_issues"
                          ? "Consulta problemas e fotos da equipe. Ciente retira o alerta desta conta, sem resolver a avaria."
                          : key === "fleet_edit_issues"
                            ? "Desativada por padrão, inclusive para administradores. Corrige relatos e resoluções ou reabre avarias com motivo e auditoria; não altera inspeções e fotos originais."
                          : key === "edit_absences"
                            ? "Desativada por padrão, inclusive para administradores. Corrige técnico, tipo, período e observação de indisponibilidades e férias já registradas; criar e retirar continuam com suas próprias permissões."
                          : key === "fleet_resolve_issues"
                            ? "Exige visualizar problemas e descrever a resolução. Não concede permissão para registrar manutenções."
                            : key === "fleet_force_return"
                              ? "Desativada por padrão, inclusive para administradores. Libera carro esquecido em uso para a garagem, com confirmação e auditoria; não inventa quilometragem nem apaga histórico."
                              : key === "create_appointments"
                              ? "Criar não libera editar, reagendar ou cancelar."
                              : key === "mobile_view_clients"
                                ? "Consulta contatos, endereço e horários no APK; não libera editar clientes nem ver a agenda da equipe."
                                : key === "receive_dispatch_notices"
                                  ? "Desativada por padrão. Mostra avisos enviados pelos técnicos no web e no monitor e permite aceitar ou solicitar contato. Não libera editar atendimentos."
                                  : key === "schedule_extra_technicians"
                                    ? "Desativada por padrão. Libera o botão de exibição e a escolha de extras; criar e reagendar continuam exigindo suas próprias permissões."
                                    : key === "execute_appointments"
                                      ? "Somente os atendimentos atribuídos ao próprio técnico."
                                      : key === "close_appointments"
                                        ? "Independente de criar, editar, reagendar, cancelar e preço."
                                        : key === "resend_reports"
                                          ? "Exige seleção e confirmação. Ordem de Serviço interna também requer permissão de consultar ordens de serviço internas."
                                          : key === "view_team"
                                            ? "Quando desativado, restringe a agenda aos próprios atendimentos."
                                            : ""}
                    </small>
                  </div>
                  <input
                    type="checkbox"
                    role="switch"
                    disabled={
                      !!edit.follow_permission_profile || (
                      edit.id === boot.user.id &&
                      ![
                        "manage_agenda_lock",
                        "schedule_extra_technicians",
                        "reserve_slots",
                        "receive_dispatch_notices",
                        "mobile_view_clients",
                        "view_legacy_orders",
                        "fleet_resolve_issues",
                        "fleet_force_return",
                        "generate_reports",
                        "fleet_edit_issues",
                        "edit_absences",
                      ].includes(key))
                    }
                    checked={permitted(key)}
                    onChange={(e) =>
                      setEdit({
                        ...edit,
                        permission_overrides: {
                          ...edit.permission_overrides,
                          [key]: e.target.checked,
                        },
                      })
                    }
                  />
                </label>
              )}
            />
            <ErrorBox message={error} />
            <div className="form-footer">
              <button
                type="button"
                className="button secondary"
                onClick={() => { setPhotoCrop(null); setEdit(null); }}
              >
                Fechar
              </button>
              <Submit busy={busy} disabled={!!photoCrop} />
            </div>
          </form>
        </Panel>
      )}
    </>
  );
}

function StoreIntegration(_props: {
  onChange: (message?: string) => Promise<void>;
}) {
  const [data, setData] = useState<{
      configured: boolean;
      enabled?: boolean;
      imported?: number;
      last_synced_at?: string;
      last_checked_at?: string;
      api_status?: string;
      price_status?: string;
      price_count?: number;
    } | null>(null),
    [baseUrl, setBaseUrl] = useState(""),
    [chavekey, setChavekey] = useState(""),
    [keyConfigured, setKeyConfigured] = useState(false),
    [keyHint, setKeyHint] = useState(""),
    [enabled, setEnabled] = useState(true),
    [confirmDisable, setConfirmDisable] = useState(false),
    [confirmEnable, setConfirmEnable] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  function reload() {
    return Promise.all([
      api<{
        configured: boolean;
        enabled?: boolean;
        imported?: number;
        last_synced_at?: string;
        last_checked_at?: string;
        api_status?: string;
        price_status?: string;
        price_count?: number;
      }>("/api/store-clients/status/"),
      api<{
        base_url: string;
        key_configured: boolean;
        key_hint: string;
        configured: boolean;
        enabled?: boolean;
      }>("/api/settings/store/"),
    ]).then(([status, settings]) => {
      setData(status);
      setBaseUrl(settings.base_url || "");
      setKeyConfigured(settings.key_configured);
      setKeyHint(settings.key_hint || "");
      setEnabled(settings.enabled !== false);
      setChavekey("");
    });
  }
  useEffect(() => {
    let active = true;
    reload().catch((failure) => {
      if (active) setError(failure.message);
    });
    return () => {
      active = false;
    };
  }, []);
  async function save(test = false) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (!test || chavekey || !keyConfigured) {
        const saved = await send<{
          base_url: string;
          key_configured: boolean;
          key_hint: string;
          configured: boolean;
          enabled?: boolean;
        }>(
          "/api/settings/store/",
          { base_url: baseUrl, ...(chavekey ? { chavekey } : {}) },
          "PATCH",
        );
        setBaseUrl(saved.base_url || "");
        setKeyConfigured(saved.key_configured);
        setKeyHint(saved.key_hint || "");
        setEnabled(saved.enabled !== false);
        setChavekey("");
      }
      if (test) {
        setMessage((await send("/api/settings/store/", {})).detail);
        await reload();
      } else {
        setMessage("Configuração salva.");
        await reload();
        await _props.onChange();
      }
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const statusLabel = !data
    ? "Consultando integração…"
    : !enabled || data.api_status === "disabled"
      ? "API desativada"
      : !data.configured
        ? "API não configurada"
        : "API configurada";
  async function toggle(action: "disable" | "enable", password: string) {
    const result = await send<{
      detail?: string;
      enabled?: boolean;
      configured?: boolean;
    }>("/api/settings/store/", { action, password });
    setConfirmDisable(false);
    setConfirmEnable(false);
    setMessage(
      result.detail || (action === "enable" ? "API reativada." : "API desativada."),
    );
    setEnabled(action === "enable");
    await reload();
    await _props.onChange();
  }
  return (
    <section className="store-integration" aria-label="Status da API da loja">
      <ErrorBox message={error} />
      <span className={`tag ${enabled && data?.configured ? "green" : "orange"}`}>
        {statusLabel}
      </span>
      {data?.price_status === "unavailable" && (
        <p className="muted">
          Catálogo de valores: cópia local preservada
          {typeof data.price_count === "number" ? ` (${data.price_count})` : ""};
          rota /api/valores indisponível na API.
        </p>
      )}
      <p>
        {enabled
          ? "Os clientes vinculados são atualizados automaticamente. Alterações locais de contato são preservadas."
          : "API desativada. Clientes podem ser criados e editados só na agenda."}
      </p>
      <Field label="URL da API (base_url)">
        <input
          type="url"
          autoComplete="off"
          value={baseUrl}
          placeholder="http://10.1.1.50:9090"
          onChange={(e) => setBaseUrl(e.target.value)}
        />
      </Field>
      <Field label="Chave (header chavekey)">
        <PasswordInput
          autoComplete="new-password"
          value={chavekey}
          placeholder={
            keyConfigured
              ? keyHint
                ? `Salva ${keyHint}; vazio mantém`
                : "chave: set; vazio mantém"
              : "Chave da API"
          }
          onChange={(e) => setChavekey(e.target.value)}
        />
      </Field>
      <div className="detail-actions">
        <button
          type="button"
          className="button primary"
          disabled={busy}
          onClick={() => save()}
        >
          Salvar API
        </button>
        <button
          type="button"
          className="button secondary"
          disabled={
            busy ||
            !enabled ||
            (!keyConfigured && !chavekey) ||
            !baseUrl.trim()
          }
          onClick={() => save(true)}
        >
          Testar conexão
        </button>
        {enabled ? (
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => setConfirmDisable(true)}
          >
            Desativar API
          </button>
        ) : (
          <button
            type="button"
            className="button secondary"
            disabled={busy || (!keyConfigured && !chavekey) || !baseUrl.trim()}
            onClick={() => setConfirmEnable(true)}
          >
            Reativar API
          </button>
        )}
      </div>
      {message && <p role="status">{message}</p>}
      <dl className="store-integration-summary">
        <div>
          <dt>Clientes importados na agenda</dt>
          <dd>{data?.imported ?? "—"}</dd>
        </div>
        <div>
          <dt>Última sincronização de clientes</dt>
          <dd>
            {data?.last_synced_at
              ? dateTime(data.last_synced_at)
              : "Ainda não registrada"}
          </dd>
        </div>
        {data?.last_checked_at && (
          <div>
            <dt>Última comunicação com a API</dt>
            <dd>{dateTime(data.last_checked_at)}</dd>
          </div>
        )}
      </dl>
      {confirmDisable && (
        <AdminPasswordConfirm
          title="Desativar API da loja"
          subtitle="Confirme com a senha de um administrador ativo."
          confirmLabel="Desativar"
          onClose={() => setConfirmDisable(false)}
          onConfirm={(password) => toggle("disable", password)}
        />
      )}
      {confirmEnable && (
        <AdminPasswordConfirm
          title="Reativar API da loja"
          subtitle="Confirme com a senha de um administrador ativo."
          confirmLabel="Reativar"
          onClose={() => setConfirmEnable(false)}
          onConfirm={(password) => toggle("enable", password)}
        />
      )}
    </section>
  );
}

function DayHours({
  label,
  start,
  end,
  optional = false,
  onChange,
}: {
  label: string;
  start: string | null;
  end: string | null;
  optional?: boolean;
  onChange: (start: string | null, end: string | null) => void;
}) {
  const open = !optional || Boolean(start && end);
  const clock = (value: string | null) => (value ? value.slice(0, 5) : "");
  return (
    <div className="hours-row">
      <strong>{label}</strong>
      {optional && (
        <label className="checkbox-line">
          <input
            type="checkbox"
            checked={open}
            onChange={(e) =>
              onChange(
                e.target.checked ? start || "08:00" : null,
                e.target.checked ? end || "12:00" : null,
              )
            }
          />
          Aberto
        </label>
      )}
      <input
        type="time"
        disabled={!open}
        required={open}
        value={clock(start)}
        onChange={(e) => e.target.value && onChange(e.target.value, end)}
      />
      <span>até</span>
      <input
        type="time"
        disabled={!open}
        required={open}
        value={clock(end)}
        onChange={(e) => e.target.value && onChange(start, e.target.value)}
      />
    </div>
  );
}

import { MobileSettings } from "./mobile-settings";
import { AuditPanel } from "./auditPanel";
import { VersionNotes } from "./versionNotes";

const DispatchPolicy = lazy(() => import("./dispatchGeography").then((m) => ({ default: m.DispatchPolicy })));

const SETTINGS_TAB_GROUPS: { id: string; label: string; tabs: [string, string][] }[] = [
  {
    id: "empresa",
    label: "Empresa",
    tabs: [
      ["general", "Empresa e agenda"],
      ["geography", "Localização e frota"],
      ["identification", "Identificação de atendimento"],
    ],
  },
  {
    id: "operacao",
    label: "Operação",
    tabs: [
      ["reports", "Ordens de Serviço"],
      ["email", "E-mails"],
      ["mobile", "Aplicativo e conclusão"],
    ],
  },
  {
    id: "integracoes",
    label: "Integrações",
    tabs: [
      ["store", "Clientes da loja"],
      ["contracts", "Contratos"],
    ],
  },
  {
    id: "sistema",
    label: "Sistema",
    tabs: [
      ["audit", "Auditoria"],
      ["version-notes", "Notas da versão"],
    ],
  },
];

export function SettingsPage({
  onChange,
  canImport,
  canEdit = true,
  initialTab = "general",
  canViewDispatch = false,
  canEditDispatch = false,
  canViewAudit = false,
  canViewVersionNotes = false,
  directory = [],
}: {
  onChange: (m?: string) => Promise<void>;
  canImport: boolean;
  canEdit?: boolean;
  initialTab?: string;
  canViewDispatch?: boolean;
  canEditDispatch?: boolean;
  canViewAudit?: boolean;
  canViewVersionNotes?: boolean;
  directory?: Boot["directory"];
}) {
  const allowedTabs = new Set<string>([
    ...(canEdit
      ? [
          "general",
          "identification",
          "reports",
          "email",
          "mobile",
          "store",
          "contracts",
          ...(canViewDispatch ? ["geography"] : []),
        ]
      : [
          "summary",
          ...(canViewDispatch ? ["geography"] : []),
        ]),
    ...(canViewAudit ? ["audit"] : []),
    ...(canViewVersionNotes ? ["version-notes"] : []),
  ]);
  const firstTab = [...allowedTabs][0] || "general";
  const startTab = allowedTabs.has(initialTab) ? initialTab : firstTab;
  const [company, setCompany] = useState<Company | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [logo, setLogo] = useState<File | null>(null),
    [version, setVersion] = useState(0),
    [settingsTab, setSettingsTab] = useState(startTab);
  const [savedCounter, setSavedCounter] = useState<number | null>(null);
  const [useAppointmentPrefix, setUseAppointmentPrefix] = useState(false);
  const activeTab = allowedTabs.has(settingsTab) ? settingsTab : firstTab;
  useEffect(() => {
    api<Company>("/api/settings/")
      .then((value) => {
        setCompany(value);
        setSavedCounter(value.appointment_counter);
        setUseAppointmentPrefix(!!value.appointment_prefix);
      })
      .catch((e) => setError(e.message));
  }, []);
  const dispatchPolicy = canViewDispatch && (
    <Suspense fallback={<p className="muted">Carregando localização…</p>}>
      <DispatchPolicy canEdit={canEditDispatch} onSaved={() => {
        void onChange();
        void api<Company>("/api/settings/").then(setCompany).catch(() => {});
      }} />
    </Suspense>
  );
  const tabGroups = [
    ...(!canEdit
      ? [{ id: "consulta", label: "Consulta", tabs: [["summary", "Resumo"] as [string, string]] }]
      : []),
    ...SETTINGS_TAB_GROUPS.map((group) => ({
      ...group,
      tabs: group.tabs.filter(([id]) => {
        if (id === "geography") return canViewDispatch;
        if (id === "audit") return canViewAudit;
        if (id === "version-notes") return canViewVersionNotes;
        return canEdit;
      }),
    })).filter((group) => group.tabs.length),
  ];
  const consultOnly = !canEdit;
  return (
    <>
      <PageHeading
        eyebrow="ADMINISTRAÇÃO"
        title="Configurações"
        text={
          consultOnly
            ? "Consulta às configurações da empresa."
            : "Identidade da empresa, ordens de serviço e integrações."
        }
      />
      <ErrorBox message={error} />
      <nav className="settings-tabs" aria-label="Categorias de configuração">
        {tabGroups.map((group) => (
          <div className="settings-tab-group" key={group.id}>
            <span className="settings-tab-group-label">{group.label}</span>
            <div className="settings-tab-group-items" role="tablist" aria-label={group.label}>
              {group.tabs.map(([id, label]) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === id}
                  className={activeTab === id ? "active" : ""}
                  key={id}
                  onClick={() => setSettingsTab(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </nav>
      {activeTab === "geography" && (
        <div className="settings-tab-panel">{dispatchPolicy}</div>
      )}
      {activeTab === "audit" && canViewAudit && (
        <div className="settings-layout settings-tabbed audit-wide">
          <AuditPanel directory={directory} />
        </div>
      )}
      {activeTab === "version-notes" && canViewVersionNotes && <VersionNotes />}
      {activeTab === "summary" && company && (
        <section className="settings-form settings-tab-panel">
          <dl>
            <dt>Nome da empresa</dt><dd>{company.name}</dd>
            <dt>Prefixo dos atendimentos</dt><dd>{company.appointment_prefix || "Sem prefixo"}</dd>
            <dt>Origem dos contratos</dt><dd>{company.contract_source === "local" ? "Sistema local" : "API da loja"}</dd>
            <dt>Aplicativo Android</dt><dd>{company.mobile_enabled ? "Habilitado" : "Desabilitado"}</dd>
            <dt>Início em dias seguintes</dt><dd>{company.block_future_day_starts !== false ? "Bloqueado" : "Permitido"}</dd>
            <dt>Assinatura na conclusão</dt><dd>{company.require_signature ? "Obrigatória" : "Opcional"}</dd>
            <dt>Mínimo de fotos</dt><dd>{company.minimum_photos}</dd>
          </dl>
        </section>
      )}

      {canEdit && company && !["geography", "audit", "version-notes", "summary"].includes(activeTab) && (
        <div className="settings-layout settings-tabbed">
          <form
            className="settings-form"
            hidden={activeTab === "store"}
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError("");
              try {
                const { appointment_counter, next_report_number, ...settings } =
                  company;
                const saved = await send<Company>(
                  "/api/settings/",
                  {
                    ...settings,
                    ...(appointment_counter !== savedCounter
                      ? { appointment_counter }
                      : {}),
                    report_recipients: (company.report_recipients || [])
                      .map((v) => v.trim())
                      .filter(Boolean),
                    print_report_recipients: (
                      company.print_report_recipients || []
                    )
                      .map((v) => v.trim())
                      .filter(Boolean),
                  },
                  "PATCH",
                );
                setCompany(saved);
                setSavedCounter(saved.appointment_counter);
                if (logo) {
                  const data = new FormData();
                  data.append("logo", logo);
                  await api("/api/settings/logo/", {
                    method: "POST",
                    body: data,
                  });
                  setVersion(version + 1);
                  setLogo(null);
                }
                await onChange("Configurações salvas.");
              } catch (err) {
                setError((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <section hidden={activeTab !== "identification"}>
              <h3>Identificação de atendimento</h3>
              <div className="form-grid">
                <Field
                  label="Iniciar contador a partir de"
                  hint="O próximo agendamento recebe este número + 1. Números anteriores não são alterados nem reutilizados."
                >
                  <input
                    type="number"
                    min={savedCounter ?? 0}
                    max={2147483646}
                    step="1"
                    required
                    value={company.appointment_counter}
                    onChange={(event) =>
                      setCompany({
                        ...company,
                        appointment_counter: Number(event.target.value),
                      })
                    }
                  />
                </Field>
                <div className="field">
                  <label className="checkbox-line">
                    <input
                      type="checkbox"
                      checked={useAppointmentPrefix}
                      onChange={(event) => {
                        setUseAppointmentPrefix(event.target.checked);
                        setCompany({
                          ...company,
                          appointment_prefix: event.target.checked ? "AT" : "",
                        });
                      }}
                    />
                    Incluir letras na identificação
                  </label>
                  {useAppointmentPrefix && (
                    <Field label="Letras antes do número">
                      <input
                        maxLength={8}
                        pattern="[A-Za-z]{1,8}"
                        required
                        value={company.appointment_prefix}
                        onChange={(event) =>
                          setCompany({
                            ...company,
                            appointment_prefix:
                              event.target.value.toUpperCase(),
                          })
                        }
                      />
                    </Field>
                  )}
                </div>
              </div>
              <p className="notice">
                Próximo atendimento:{" "}
                <strong>
                  #{company.appointment_prefix}
                  {String(company.appointment_counter + 1).padStart(7, "0")}
                </strong>
              </p>
              <p className="muted">
                A identificação é definida ao agendar. A numeração dos ordens de
                serviço, definida ao concluir, continua independente.
              </p>
            </section>
            <section hidden={activeTab !== "contracts"}>
              <h3>Origem dos contratos dos clientes</h3>
              <Field
                label="Contratos definidos por"
                full
                hint="A API da loja e o cadastro local são origens separadas. Trocar a origem preserva os dados da outra opção."
              >
                <select
                  value={company.contract_source || "api"}
                  onChange={(e) =>
                    setCompany({
                      ...company,
                      contract_source: e.target.value as "api" | "local",
                    })
                  }
                >
                  <option value="api">API da loja</option>
                  <option value="local">Sistema local</option>
                </select>
              </Field>
              <p className="muted">
                {company.contract_source === "local"
                  ? "Após salvar, selecione os tipos na aba Contratos de cada cliente."
                  : "A lista de clientes mostra somente os contratos informados pela loja. A aba de contratos locais fica oculta."}
              </p>
            </section>
            <section hidden={activeTab !== "general"}>
              <h3>Identidade nas ordens de serviço</h3>
              <div className="logo-setting">
                <img src={`/brand/logo/?v=${version}`} alt="Logo atual" />
                <label className="button secondary">
                  Alterar logo
                  <input
                    type="file"
                    accept="image/png,image/jpeg"
                    onChange={(e) => setLogo(e.target.files?.[0] || null)}
                  />
                </label>
                {logo && <span>{logo.name}</span>}
              </div>
              <div className="form-grid">
                {[
                  ["name", "Nome da empresa"],
                  ["phone", "Telefone"],
                  ["address", "Endereço"],
                ].map(([key, label]) => (
                  <Field
                    key={key}
                    label={label}
                    full={key === "address" || key === "name"}
                  >
                    <input
                      required={key === "name"}
                      type={key.includes("email") ? "email" : "text"}
                      value={String(company[key as keyof Company] || "")}
                      onChange={(e) =>
                        setCompany({ ...company, [key]: e.target.value })
                      }
                    />
                  </Field>
                ))}
              </div>
              <h3>Expediente na agenda</h3>
              <p className="muted">
                Selecione os dias e períodos. Para fechar ao meio-dia, use um
                período antes e outro depois do intervalo de almoço.
              </p>
              <BusinessHoursEditor
                company
                enabled
                hours={companyHours(company)}
                onChange={(_enabled, hours) =>
                  setCompany({
                    ...company,
                    agenda_hours: Object.fromEntries(
                      Array.from({ length: 7 }, (_, i) => [
                        String(i),
                        hours[String(i)] || [],
                      ]),
                    ),
                  })
                }
              />
              <label className="checkbox-line">
                <input
                  type="checkbox"
                  checked={company.allow_overlaps}
                  onChange={(e) =>
                    setCompany({ ...company, allow_overlaps: e.target.checked })
                  }
                />{" "}
                Permitir agendamentos sobrepostos para técnico
              </label>
              <label className="checkbox-line">
                <input
                  type="checkbox"
                  checked={company.allow_vehicle_overlaps || false}
                  onChange={(e) =>
                    setCompany({
                      ...company,
                      allow_vehicle_overlaps: e.target.checked,
                    })
                  }
                />
                Permitir agendamentos sobrepostos para veículo
              </label>
            </section>
            <section hidden={activeTab !== "reports"}>
              <h3>Ordens de Serviço e descontos</h3>
              <label className="checkbox-line">
                <input
                  type="checkbox"
                  checked={company.priority_enabled}
                  onChange={(e) =>
                    setCompany({
                      ...company,
                      priority_enabled: e.target.checked,
                    })
                  }
                />
                Habilitar prioridade nos atendimentos
              </label>
              <div className="form-grid">
                <Field label="Desconto máximo permitido (%)">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    value={company.maximum_discount_percent}
                    onChange={(e) =>
                      setCompany({
                        ...company,
                        maximum_discount_percent: Number(e.target.value),
                      })
                    }
                  />
                </Field>
              </div>
              <p className="muted">
                Ordens de Serviço usam a mesma identificação do atendimento,
                definida na aba Identificação de atendimento. Descontos exigem a
                permissão “Aplicar desconto”.
              </p>
              <h3>Conteúdo por tipo de O.S.</h3>
              <p className="muted">
                Cada tipo tem seções e opções de apresentação próprias. O aviso
                de revisão e a assinatura em todas as páginas ficam no bloco
                Apresentação de cada tipo.
              </p>
              <details>
                <summary>O.S. do cliente</summary>
                <ReportSections
                  kind="client"
                  value={company.client_report_options || {}}
                  onChange={(v) =>
                    setCompany({ ...company, client_report_options: v })
                  }
                />
              </details>
              <details>
                <summary>O.S. interna</summary>
                <ReportSections
                  kind="internal"
                  value={company.internal_report_options || {}}
                  onChange={(v) =>
                    setCompany({ ...company, internal_report_options: v })
                  }
                />
              </details>
              <details>
                <summary>O.S. para impressão</summary>
                <ReportSections
                  kind="print"
                  value={company.print_report_options || {}}
                  onChange={(v) =>
                    setCompany({ ...company, print_report_options: v })
                  }
                />
              </details>
              <OfflineExport />
            </section>
            <section hidden={activeTab !== "email"}>
              <h3>Identidade de envio</h3>
              <p className="muted">
                O envio depende da conta SMTP ao lado. Alterações não modificam
                ordens de serviço já concluídas.
              </p>
              <div className="form-grid">
                <Field label="E-mail da empresa">
                  <input
                    type="email"
                    value={company.email || ""}
                    onChange={(e) =>
                      setCompany({ ...company, email: e.target.value })
                    }
                  />
                </Field>
              </div>

              <h3>O.S. do cliente</h3>
              <p className="muted">
                A escolha do técnico afeta somente a ordem de serviço enviada ao
                cliente.
              </p>
              <Field label="Entrega padrão ao cliente">
                <select
                  value={company.client_delivery || "email"}
                  onChange={(e) =>
                    setCompany({
                      ...company,
                      client_delivery: e.target.value,
                      auto_email: e.target.value === "email",
                    })
                  }
                >
                  <option value="email">Enviar e-mail automaticamente</option>
                  <option value="ask">
                    Técnico escolhe: e-mail, WhatsApp ou não enviar
                  </option>
                  <option value="none">Não enviar</option>
                </select>
              </Field>

              <h3>O.S. interna</h3>
              <p className="muted">
                Envio independente da entrega ao cliente. O cliente nunca recebe
                a versão interna.
              </p>
              <Field label="E-mail do gerente">
                <input
                  type="email"
                  value={company.manager_email || ""}
                  onChange={(e) =>
                    setCompany({ ...company, manager_email: e.target.value })
                  }
                />
              </Field>
              <label className="checkbox-line">
                <input
                  type="checkbox"
                  checked={company.auto_internal_email}
                  onChange={(e) =>
                    setCompany({
                      ...company,
                      auto_internal_email: e.target.checked,
                    })
                  }
                />
                Enviar O.S. interna automaticamente ao concluir
              </label>
              <Field label="Destinatários internos adicionais (um e-mail por linha)">
                <textarea
                  value={(company.report_recipients || []).join("\n")}
                  onChange={(e) =>
                    setCompany({
                      ...company,
                      report_recipients: e.target.value.split("\n"),
                    })
                  }
                />
              </Field>
              <p className="muted">
                A O.S. interna vai para o e-mail do gerente e os endereços
                acima.
              </p>

              <h3>O.S. para impressão</h3>
              <p className="muted">
                Destinatários da versão resumida para impressão. O envio
                automático só ocorre se estiver habilitado abaixo.
              </p>
              <label className="checkbox-line">
                <input
                  type="checkbox"
                  checked={company.auto_print_email || false}
                  onChange={(e) =>
                    setCompany({
                      ...company,
                      auto_print_email: e.target.checked,
                    })
                  }
                />
                Enviar O.S. para impressão automaticamente ao concluir
              </label>
              <Field label="Destinatários da O.S. para impressão (um e-mail por linha)">
                <textarea
                  value={(company.print_report_recipients || []).join("\n")}
                  onChange={(e) =>
                    setCompany({
                      ...company,
                      print_report_recipients: e.target.value.split("\n"),
                    })
                  }
                />
              </Field>
            </section>
            <section hidden={activeTab !== "mobile"}>
              <MobileSettings company={company} onChange={setCompany} />
            </section>
            <div className="form-footer">
              <Submit busy={busy} />
            </div>
          </form>
          <aside
            className="integration-list"
            hidden={!(activeTab === "email" || activeTab === "store")}
          >
            <h3>
              {activeTab === "email"
                ? "Conta de envio (SMTP)"
                : "Integração com a loja"}
            </h3>
            <div hidden={activeTab !== "email"}>
              <Mail />
              <section>
                <strong>Envio de e-mails</strong>
                <span
                  className={`tag ${company.smtp_configured ? "green" : "orange"}`}
                >
                  {company.smtp_configured
                    ? "SMTP configurado"
                    : "Aguardando SMTP"}
                </span>
                <p>
                  Ordens de Serviço são mantidas na fila até a configuração do
                  servidor de e-mail.
                </p>
                <MailConfiguration
                  onConfigured={(value) =>
                    setCompany((current) =>
                      current
                        ? { ...current, smtp_configured: value }
                        : current,
                    )
                  }
                />
              </section>
            </div>
            <div hidden={activeTab !== "store"}>
              <Plug />
              <section>
                <strong>Cadastro da loja</strong>
                {canImport ? (
                  <StoreIntegration onChange={onChange} />
                ) : (
                  <p>Sem permissão para importar clientes.</p>
                )}
              </section>
            </div>
            <div hidden>
              <Smartphone />
              <section>
                <strong>Aplicativo Android</strong>
                <span className="tag">
                  {company.mobile_enabled ? "Habilitado" : "Desabilitado"}
                </span>
              </section>
            </div>
          </aside>
          {activeTab === "contracts" && (
            <ContractTypesManager
              apiMode={company.contract_source !== "local"}
            />
          )}
          {activeTab === "general" && <StorageStatus />}
        </div>
      )}
    </>
  );
}

type ReportRow = {
  technician_id: number;
  activity?: {
    count: number;
    changes: { kind: string; actor_name: string; at: string; note?: string }[];
  } | null;
  creator_name?: string;
  created_at?: string;
  events?: { kind: string; actor_name: string; at: string; note?: string }[];
  identifier?: string;
  report_number: number | null;
  id: number;
  client: string;
  technician: string;
  service: string;
  starts_at: string;
  status: string;
  price: string;
  vehicle: string;
  travel_minutes: number | null;
  service_minutes: number | null;
  delay_minutes: number;
  internal_notes: string;
};
type EmailRow = {
  id: number;
  appointment_id: number;
  appointment_identifier: string;
  recipient: string;
  kind: string;
  status: string;
  attempts: number;
  last_error: string;
  sent_at: string | null;
  resend_key?: string | null;
  requested_by__username?: string | null;
};
export function ReportsPage({
  onOpen,
  directory,
  canLegacy,
}: {
  onOpen: (id: number) => void;
  canLegacy: boolean;
  directory: Boot["directory"];
}) {
  const now = new Date(),
    [start, setStart] = useState(
      dateKey(new Date(now.getFullYear(), now.getMonth(), 1)),
    ),
    [end, setEnd] = useState(
      dateKey(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
    ),
    [data, setData] = useState<{
      rows: ReportRow[];
      emails: EmailRow[];
      smtp_configured: boolean;
    } | null>(null),
    [error, setError] = useState(""),
    [tab, setTab] = useState("operations"),
    [tech, setTech] = useState(""),
    [client, setClient] = useState(""),
    [status, setStatus] = useState(""),
    [query, setQuery] = useState(""),
    [search, setSearch] = useState({ client: "", query: "" });
  const [revision, setRevision] = useState(0);
  const [archiveMeta, setArchiveMeta] = useState<ArchiveMeta | null>(null);
  const [archiveError, setArchiveError] = useState("");
  const legacyActive = tab === "legacy" && canLegacy;
  useEffect(() => {
    if (!canLegacy && tab === "legacy") setTab("operations");
  }, [canLegacy, tab]);
  useEffect(() => {
    if (!canLegacy) return;
    const controller = new AbortController();
    api<ArchiveMeta>("/api/legacy-orders/meta/", { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setArchiveMeta(value);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setArchiveError(e.message);
      });
    return () => controller.abort();
  }, [canLegacy]);
  useEffect(() => {
    const timer = setTimeout(
      () => setSearch({ client: client.trim(), query: query.trim() }),
      250,
    );
    return () => clearTimeout(timer);
  }, [client, query]);
  useEffect(() => {
    if (legacyActive) return;
    const controller = new AbortController();
    setData(null);
    if (start > end) {
      setError("A data inicial deve ser anterior ou igual à data final.");
      return;
    }
    void (async () => {
      try {
        const until = new Date(end + "T12:00:00");
        until.setDate(until.getDate() + 1);
        const result = await api(
          `/api/reports/?start=${start}&end=${dateKey(until)}`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setData(result);
        setError("");
      } catch (e) {
        if (!controller.signal.aborted) setError((e as Error).message);
      }
    })();
    return () => controller.abort();
  }, [start, end, revision, legacyActive]);
  const rows =
      data?.rows.filter(
        (r) =>
          (!tech || String(r.technician_id) === tech) &&
          (!status || r.status === status) &&
          (!search.client ||
            foldSearch(r.client).includes(foldSearch(search.client))) &&
          (!search.query ||
            foldSearch(
              [
                r.identifier,
                r.client,
                r.technician,
                r.service,
                r.creator_name,
                r.internal_notes,
                ...(r.activity?.changes.map(
                  (e) =>
                    `${actionLabel(e.kind)} ${e.actor_name} ${e.note || ""}`,
                ) || []),
              ].join(" "),
            ).includes(foldSearch(search.query).replace(/^#/, ""))),
      ) || [],
    done = rows.filter((r) => r.status === "completed"),
    total = done.reduce((sum, r) => sum + Number(r.price), 0),
    planned = rows
      .filter((r) => r.status !== "cancelled")
      .reduce((sum, r) => sum + Number(r.price), 0);
  return (
    <>
      <PageHeading
        eyebrow="GESTÃO E RESULTADOS"
        title="Ordens de Serviço"
        text="Atendimentos, valores, tempos de execução e ocorrências."
      >
      </PageHeading>
      <div
        className="page-tabs report-tabs"
        role="tablist"
        aria-label="Consultas de ordens de serviço"
      >
        {[
          ["operations", "Operação"],
          ["financial", "Por técnico"],
          ["emails", "Fila de e-mails"],
          ...(canLegacy ? [["legacy", archiveLabel(archiveMeta)]] : []),
        ].map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "active" : ""}
            onClick={() => {
              setTab(id);
              if (status === "deleted") setStatus("");
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {legacyActive ? (
        <>
          <ErrorBox message={archiveError} />
          <Suspense
            fallback={
              <p className="form-note">Carregando arquivo histórico…</p>
            }
          >
            <LegacyArchive meta={archiveMeta} />
          </Suspense>
        </>
      ) : (
        <>
          <div className="report-filters">
            <Field label="De">
              <input
                type="date"
                value={start}
                onChange={(e) => e.target.value && setStart(e.target.value)}
              />
            </Field>
            <Field label="Até">
              <input
                type="date"
                value={end}
                onChange={(e) => e.target.value && setEnd(e.target.value)}
              />
            </Field>
            <Field label="Técnico">
              <select value={tech} onChange={(e) => setTech(e.target.value)}>
                <option value="">Todos os técnicos</option>
                {[
                  ...new Map([
                    ...directory
                      .filter((t) => t.is_technician)
                      .map((t) => [t.id, t.name] as const),
                    ...(data?.rows || []).map(
                      (r) => [r.technician_id, r.technician] as const,
                    ),
                  ]).entries(),
                ]
                  .sort((a, b) => a[1].localeCompare(b[1], "pt-BR"))
                  .map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Cliente">
              <input
                value={client}
                maxLength={200}
                placeholder="Nome do cliente"
                onChange={(e) => setClient(e.target.value)}
              />
            </Field>
            <Field label="Status">
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="">Todos os status</option>
                {Object.entries({
                  scheduled: "Agendado",
                  traveling: "Em deslocamento",
                  working: "Em atendimento",
                  paused: "Pausado",
                  completed: "Concluído",
                  cancelled: "Cancelado",
                }).map(([key, name]) => (
                  <option key={key} value={key}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Pesquisar">
              <input
                type="search"
                value={query}
                maxLength={200}
                placeholder="O.S., cliente, usuário ou ação"
                onChange={(e) => setQuery(e.target.value)}
              />
            </Field>
            <div className="report-filter-actions">
              <button
                className="button secondary compact"
                onClick={() => {
                  setTech("");
                  setClient("");
                  setStatus("");
                  setQuery("");
                  setSearch({ client: "", query: "" });
                }}
              >
                Limpar
              </button>
              <button
                className="button secondary compact"
                onClick={() => setRevision((v) => v + 1)}
              >
                <RotateCcw size={14} /> Atualizar
              </button>
            </div>
          </div>
          <p className="form-note">
            Mais recentes primeiro. Datas: período agendado.
          </p>
          <ErrorBox message={error} />
          <div className="metrics report-metrics">
            <div>
              <span>Atendimentos</span>
              <strong>{rows.length}</strong>
              <small>{done.length} concluídos</small>
            </div>
            <div>
              <span>Valor executado</span>
              <strong>{money(total)}</strong>
              <small>Atendimentos concluídos</small>
            </div>
            <div>
              <span>Valor previsto</span>
              <strong>{money(planned)}</strong>
              <small>Exclui cancelamentos</small>
            </div>
            <div>
              <span>Com atraso</span>
              <strong>{rows.filter((r) => r.delay_minutes > 0).length}</strong>
              <small>Início posterior ao agendado</small>
            </div>
          </div>
          <section className="table-surface">
            <div className="table-scroll">
              {tab === "operations" && (
                <table>
                  <thead>
                    <tr>
                      <th>OS / cliente</th>
                      <th>Técnico / veículo</th>
                      <th>Agendamento</th>
                      <th>Status</th>
                      <th>Deslocamento</th>
                      <th>Execução</th>
                      <th>Atraso</th>
                      <th>Valor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <button
                            className="table-link"
                            onClick={() => onOpen(r.id)}
                          >
                            #{r.identifier || String(r.id).padStart(5, "0")} ·{" "}
                            {r.client}
                          </button>
                          <small>{r.service}</small>
                          {r.internal_notes && (
                            <small
                              className="warning-text"
                              title={r.internal_notes}
                            >
                              <AlertTriangle size={12} />
                              Observação interna
                            </small>
                          )}
                        </td>
                        <td>
                          {r.technician}
                          <small>{r.vehicle || "Sem veículo"}</small>
                        </td>
                        <td>
                          {dateTime(r.starts_at)}
                          {r.creator_name && r.created_at && (
                            <ActivitySummary
                              id={r.id}
                              identifier={r.identifier}
                              creator={r.creator_name}
                              createdAt={r.created_at}
                              events={r.events || []}
                              canAudit
                              activity={r.activity}
                            />
                          )}
                        </td>
                        <td>
                          <Badge status={r.status} />
                        </td>
                        <td>{r.travel_minutes ?? "—"} min</td>
                        <td>{r.service_minutes ?? "—"} min</td>
                        <td
                          className={r.delay_minutes > 0 ? "danger-text" : ""}
                        >
                          {r.delay_minutes} min
                        </td>
                        <td>{money(r.price)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {tab === "financial" && (
                <table>
                  <thead>
                    <tr>
                      <th>Técnico</th>
                      <th>Atendimentos</th>
                      <th>Concluídos</th>
                      <th>Horas executadas</th>
                      <th>Valor executado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...new Set(rows.map((r) => r.technician))].map((t) => {
                      const group = rows.filter((r) => r.technician === t),
                        done = group.filter((r) => r.status === "completed");
                      return (
                        <tr key={t}>
                          <td>
                            <strong>{t}</strong>
                          </td>
                          <td>{group.length}</td>
                          <td>{done.length}</td>
                          <td>
                            {(
                              done.reduce(
                                (n, r) => n + (r.service_minutes || 0),
                                0,
                              ) / 60
                            ).toFixed(1)}{" "}
                            h
                          </td>
                          <td>
                            {money(
                              done.reduce((n, r) => n + Number(r.price), 0),
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
              {tab === "emails" && (
                <>
                  {!data?.smtp_configured && (
                    <p className="notice table-notice">
                      <Mail size={18} />
                      SMTP não configurado. Nenhum envio pendente é apresentado
                      como entregue.
                    </p>
                  )}
                  <table>
                    <thead>
                      <tr>
                        <th>Atendimento</th>
                        <th>Destinatário</th>
                        <th>Tipo</th>
                        <th>Estado</th>
                        <th>Tentativas</th>
                        <th>Enviado em</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data?.emails.map((e) => (
                        <tr key={e.id}>
                          <td>
                            #
                            {e.appointment_identifier ||
                              String(e.appointment_id).padStart(5, "0")}
                          </td>
                          <td>{e.recipient}</td>
                          <td>
                            {e.kind === "client" ? "Cliente" : "Interno"}
                            <small>
                              {e.resend_key
                                ? `Reenvio manual${e.requested_by__username ? ` · ${e.requested_by__username}` : ""}`
                                : "Envio automático"}
                            </small>
                          </td>
                          <td>
                            <span
                              className={`tag ${e.status === "sent" ? "green" : "orange"}`}
                            >
                              {e.status === "sent"
                                ? "Enviado"
                                : e.status === "failed"
                                  ? "Falhou"
                                  : "Pendente"}
                            </span>
                            {e.last_error && <small>{e.last_error}</small>}
                          </td>
                          <td>{e.attempts}</td>
                          <td>{e.sent_at ? dateTime(e.sent_at) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!data?.emails.length && (
                    <Empty title="Nenhum envio neste período" />
                  )}
                </>
              )}
            </div>
            {!rows.length && ["operations", "financial"].includes(tab) && (
              <Empty title="Nenhum atendimento no período" />
            )}
          </section>
        </>
      )}
    </>
  );
}
