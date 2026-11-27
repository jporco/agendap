import { searchText } from "./searchText";
import { YearCalendar } from "./YearCalendar";
import { moveProposal } from "./moveProposal";
import { DurationPicker } from "./duration";
import { EasterEgg } from "./arcade/EasterEgg";
import {Startup} from "./startup";
import {canUse} from "./viewOnly";
import {usePositionPreference} from "./positionPreference";
import {AgendaCounters,emptyCounts,type AgendaCounts} from "./agendaCounters";
import { Eye, EyeOff } from "lucide-react";
import { keepsExtraVisible } from "./cardAppearance";
import {ListCollapse,ListChevronsDownUp} from "lucide-react";
import { isNetworkError, NETWORK_MESSAGE, statusLabels } from "./api";
import { SyncIndicator } from "./syncIndicator";
import { MessageSquare } from "lucide-react";
import { arrowChangesDay, dayFromArrow, shiftAgendaPeriod } from "./dayKeys";
import { assignedTo, isShared } from "./crew";
import { weekdayLabel, weekendMark } from "./weekdayLabel";
import {
  readCookie,
  readPreference,
  writeCookie,
  writePreference,
} from "./preferences";
import { durationLabel } from "./duration";
import { noticeText } from "./noticeText";
import { BrowserNoticeCursor } from "./browserNotices";
import { agendaClientLabel, cardText, clipText } from "./cardText";
import {dayPlacement} from "./dayPlacement";
import { slotSpans } from "./daySpan";
import {
  displayInterval,
  shiftedEndpoints,
  overlappingIds,
  hasScheduleShift,
} from "./displayInterval";
import { advanceAuthEpoch } from "./api";
import { useWebSession } from "./webSession";
import {
  useAgendaLock,
  AgendaLockButton,
  AgendaLockBanner,
  AgendaLockDialogs,
} from "./agendaLock";
import { ProfilePhoto } from "./profilePhoto";
import { ProfileAccount } from "./profileAccount";
import { ClientEmailCounter } from "./clientOverview";
import { QuotaBadge } from "./serviceQuotas";
import { agendaStatusDot, isAppointmentOverdue } from "./cardAppearance";
import { dayColumnCount, splitRows } from "./dayColumns";
import { BusinessHoursBadge } from "./businessHours";
import { AppointmentPreview } from "./appointmentPreview";
import { entriesByDay } from "./calendarEntries";
import { CalendarOverflow } from "./calendarOverflow";
import { useMonthExpansion } from "./monthExpansion";
import {
  useEffect,
  lazy,
  Suspense,
  useLayoutEffect,
  useState,
  useCallback,
  useRef,
} from "react";
import { TeamPage } from "./team/TeamPage";
import { AbsenceLabel } from "./team/AbsenceLabel";
import { type BookingDraft } from "./operations";
import { BookingPresence, NotificationCenter } from "./notificationCenter";
import { OfficeNoticeStack } from "./dispatchNotices";
import { TeamMessageAlerts } from "./teamMessageAlerts";
import {
  ReserveDialog,
  ReservationDialog,
  emptyBlocks,
  fullDayAbsent,
  absentDuring,
  absencesOnDay,
  intersects,
  type CalendarBlocks,
  type Reservation,
} from "./calendarBlocks";
import { SundayQuiet } from "./sundayFireworks";
import {
  Calendar as CalendarIcon,
  CalendarDays,
  Users,
  Car,
  BriefcaseBusiness,
  ChartNoAxesCombined,
  ClipboardList,
  FileText,
  Settings,
  Sun,
  Moon,
  Plus,
  Search,
  Bell,
  ChevronLeft,
  ChevronRight,
  ArrowUpRight,
  MapPin,
  Clock3,
  SlidersHorizontal,
  CalendarCheck2,
  Navigation,
  RefreshCw,
  Blend,
  Menu,
  ShieldCheck,
  CheckCircle2,
  Monitor,
  DollarSign,
  Paperclip,
  Maximize2,
  Minimize2,
} from "lucide-react";
import type {
  Appointment,
  Boot,
  Client,
  Service,
  Vehicle,
  Team,
  Note,
  User,
  Company,
} from "./types";
import {
  api,
  send,
  setCsrf,
  dateKey,
  time,
  roles,
  specialties,
  dateTime,
} from "./api";
import { FreeSlotLabel, SlotTime } from "./slotTime";
import {
  Avatar,
  Empty,
  ErrorBox,
  Submit,
  PasswordInput,
} from "./components";
import { AppointmentForm, AppointmentDetail } from "./appointments";
import { holidayOnDay } from "./holidays";
import "./team/holidays.css";
import {
  ClientsPage,
  ResourcesPage,
  UsersPage,
  SettingsPage,
  ReportsPage,
} from "./management";
import {
  dayHourRows,
  dayWorkPeriods,
  workRowWindow,
  outsideWorkHours,
  outsideWorkHoursMessage,
} from "./schedule";

const nav = [
  { id: "agenda", label: "Agenda", icon: CalendarDays },
  { id: "team", label: "Equipe", icon: Navigation },
  { id: "map", label: "Mapa", icon: MapPin },
  { id: "clients", label: "Clientes e contratos", icon: Users },
  { id: "messages", label: "Avisos", icon: MessageSquare },
  { id: "resources", label: "Serviços e veículos", icon: Car },
  { id: "reports", label: "Ordens de Serviço", icon: ClipboardList },
  { id: "users", label: "Usuários e permissões", icon: ShieldCheck },
  { id: "fleet", label: "Frota", icon: Car },
  { id: "generated-reports", label: "Relatórios", icon: FileText },
  { id: "statistics", label: "Estatísticas", icon: ChartNoAxesCombined },
  { id: "settings", label: "Configurações", icon: Settings },
];
const DispatchMap = lazy(() => import("./DispatchMap"));
const DispatchSuggestionPanel = lazy(() => import("./dispatchGeography").then((m) => ({ default: m.DispatchSuggestionPanel })));
const DispatchAlerts = lazy(() => import("./dispatchGeography").then((m) => ({ default: m.DispatchAlerts })));
const TechnicianStatistics = lazy(() => import("./TechnicianStatistics"));
const GeneratedReportsPage = lazy(() => import("./reports/ReportsPage"));
const FleetPage = lazy(() => import("./FleetPage"));
const MessagesPage = lazy(() => import("./messagesPage"));
type NoticeSession = {
  userId: number;
  cursor: BrowserNoticeCursor;
  notices: Set<Notification>;
};
type BookingSeed = {
  item?: Appointment;
  date?: string;
  tech?: number;
  copy?: { item: Appointment; all: boolean };
  reservation?: Reservation;
};
type AgendaRange = { appointments: Appointment[]; blocks: CalendarBlocks };
const emptyAppointments: Appointment[] = [];

type OpenBooking = { id: string; seed: BookingSeed };
export default function App() {
  const [user, setUser] = useState<User | null>(null),
    [boot, setBoot] = useState<Boot | null>(null),
    [loading, setLoading] = useState(true),
    [loginError, setLoginError] = useState(""),
    [loginBusy, setLoginBusy] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(
    readPreference("agenda-auto") !== "false",
  );
  const agendaLock = useAgendaLock(user);
  const [searchOpen, setSearchOpen] = useState(false);
  const [profilePhotoOpen, setProfilePhotoOpen] = useState(false);
  const [expandedCards, setExpandedCards] = useState(
    readCookie("agenda_cards") === "1",
  );
  const [previewEnabled, setPreviewEnabled] = useState(
    () => readPreference("agenda-appointment-preview") !== "false",
  );
  const [extraClock, setExtraClock] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setExtraClock(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const [showExtraTechnicians, setShowExtraTechnicians] = useState(false);
  const monthExpansion = useMonthExpansion(user?.id ?? null);
  const positionPreference=usePositionPreference(user?.id??null);
  const renderInterval=(row:Appointment)=>displayInterval(row,positionPreference.planned);
  const [agendaCounts,setAgendaCounts]=useState<AgendaCounts>(emptyCounts);
  useEffect(()=>setAgendaCounts(emptyCounts),[user?.id]);
  const [suggestionNotice, setSuggestionNotice] = useState<Note | null>(null);
  const [browserAlerts, setBrowserAlerts] = useState(
    readPreference("agenda-alerts") === "true",
  );
  const noticeSession = useRef<NoticeSession | null>(null);
  const [customMove, setCustomMove] = useState(false);
  const [swapAvailabilityConfirmed, setSwapAvailabilityConfirmed] =
    useState(false);
  const [drafts, setDrafts] = useState<BookingDraft[]>([]);
  const [agendaRanges, setAgendaRanges] = useState(() => new Map<string, AgendaRange>());
  const [fleetUnread, setFleetUnread] = useState(0);
  const [reserveSeed, setReserveSeed] = useState<{
    technician: Boot["directory"][number];
    date: string;
  } | null>(null);
  const [selectedReservation, setSelectedReservation] =
    useState<Reservation | null>(null);
  const [forms, setForms] = useState<OpenBooking[]>([]);
  const [activeFormId, setActiveFormId] = useState<string | null>(null);
  const [agendaColorsOverride, setAgendaColorsOverride] = useState<boolean | null>(null);
  const [savingAgendaColors, setSavingAgendaColors] = useState(false);
  const reducedColors = !(agendaColorsOverride ?? user?.agenda_normal_colors ?? true);
  const liveAppointments = useRef<{ key: string; ids: Set<number> } | null>(null);
  const [freshIds, setFreshIds] = useState<number[]>([]);
  const formOwner = useRef<User | null>(null);
  const lastAccount = useRef<number | null>(null);
  const [dockTarget, setDockTarget] = useState<HTMLDivElement | null>(null);
  const [swapPair, setSwapPair] = useState<[Appointment, Appointment] | null>(
    null,
  );
  const [moveError, setMoveError] = useState("");
  const [chooseSwapTime, setChooseSwapTime] = useState(false);
  const [messageTarget, setMessageTarget] = useState<string | null>(null);
  const [page, setPage] = useState("agenda"),
    [settingsTab, setSettingsTab] = useState("general"),
    [theme, setTheme] = useState(readPreference("agenda-theme") || "light"),
    [navOpen, setNavOpen] = useState(
      () => readPreference("agenda-nav") === "1",
    );
  const [clients, setClients] = useState<Client[]>([]),
    [services, setServices] = useState<Service[]>([]),
    [vehicles, setVehicles] = useState<Vehicle[]>([]),
    [team, setTeam] = useState<Team[]>([]),
    [notes, setNotes] = useState<Note[]>([]);
  function changeAuthenticatedUser(next: User | null) {
    setProfilePhotoOpen(false);
    setError("");
    advanceAuthEpoch();
    if (
      next &&
      lastAccount.current !== null &&
      lastAccount.current !== next.id
    ) {
      setBoot(null);
      setClients([]);
      setServices([]);
      setVehicles([]);
      setTeam([]);
      setDetail(null);
    }
    setAgendaRanges(new Map());
    setAgendaColorsOverride(null);
    setSavingAgendaColors(false);
    if (next) lastAccount.current = next.id;
    if (next && formOwner.current && next.id !== formOwner.current.id) {
      setForms([]);
      setActiveFormId(null);
      formOwner.current = null;
    }
    if (!next) setActiveFormId(null);
    setMessageTarget(null);
    const previous = noticeSession.current;
    noticeSession.current = next
      ? {
          userId: next.id,
          cursor: new BrowserNoticeCursor(),
          notices: new Set(),
        }
      : null;
    previous?.notices.forEach((notice) => {
      try {
        notice.close();
      } catch {
        /* Native failures must not prevent logout. */
      }
    });
    setNotes([]);
    setSuggestionNotice(null);
    setDrafts([]);
    setUser(next);
  }
  const expireSession = useCallback(() => {
    changeAuthenticatedUser(null);
    setError("");
    setLoginError(
      "Sua sessão terminou. Entre novamente para continuar. Os rascunhos desta conta foram preservados nesta janela.",
    );
  }, []);
  useWebSession(user?.id ?? null, expireSession);
  useEffect(() => {
    if (!user) return;
    const timer = setInterval(
      () =>
        setDrafts((current) => {
          const next = current.filter(
            (row) => !row.expires_at || Date.parse(row.expires_at) > Date.now(),
          );
          return next.length === current.length ? current : next;
        }),
      7000,
    );
    return () => clearInterval(timer);
  }, [user?.id]);
  const applyNotices = useCallback(
    (n: Note[], session: NoticeSession, request: number) => {
      if (noticeSession.current !== session) return;
      const fresh = session.cursor.receive(request, n);
      if (fresh === null) return;
      setNotes(n);
      if (
        !browserAlerts ||
        !("Notification" in window) ||
        Notification.permission !== "granted"
      )
        return;
      for (const note of fresh) {
        try {
          const text = noticeText(note);
          const notice = new Notification(text.title, {
            body: text.lines.join("\n"),
            tag: `agenda-${note.id}`,
          });
          session.notices.add(notice);
          notice.onclose = () => session.notices.delete(notice);
          notice.onerror = () => session.notices.delete(notice);
          notice.onclick = () => {
            if (noticeSession.current === session) {
              window.focus();
              if (note.kind === "team_message") {
                setMessageTarget(String(note.context?.message_id || ""));
                setPage("messages");
              } else if (note.kind === "dispatch_suggestion") {
                setSuggestionNotice(note);
              } else if (note.appointment_id)
                void openDetail(note.appointment_id);
            }
            notice.close();
          };
        } catch {
          // Unsupported/blocked native alerts must not break refresh or replay later.
        }
      }
    },
    [browserAlerts],
  );
  const refreshSuggestionNotices = useCallback(() => {
    const session = noticeSession.current;
    if (!session) return;
    const request = session.cursor.beginRequest();
    void api<Note[]>("/api/notifications/")
      .then((rows) => applyNotices(rows, session, request))
      .catch(() => {});
  }, [applyNotices]);
  const [date, setDate] = useState(
      new URLSearchParams(location.search).get("date") || dateKey(new Date()),
    ),
    [view, setView] = useState(() => {
      const modes = ["day", "week", "month", "year"];
      const query = new URLSearchParams(location.search).get("view");
      const saved = readCookie("agenda_view");
      if (query && modes.includes(query)) return query;
      if (saved && modes.includes(saved)) return saved;
      return "day";
    }),
    [showOverview, setShowOverview] = useState(false),
    [tech, setTech] = useState(""),
    [category, setCategory] = useState(""),
    [status, setStatus] = useState(""),
    [search, setSearch] = useState("");
  const lastSearchEscape = useRef<number | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const clearShortcutSearch = useCallback(() => {
    setSearch("");
    setSearchOpen(false);
  }, []);
  const dateJump = useRef<HTMLInputElement>(null);
  const [detailTab, setDetailTab] = useState("details");
  const [detail, setDetail] = useState<Appointment | null>(null),
    [error, setError] = useState(""),
    [toast, setToast] = useState(""),
    [refreshing, setRefreshing] = useState(false),
    [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  async function toggleAgendaColors() {
    const session = noticeSession.current;
    if (!session || savingAgendaColors) return;
    setSavingAgendaColors(true);
    setAgendaColorsOverride(reducedColors);
    try {
      await send("/api/profile/agenda-colors/", { agenda_normal_colors: reducedColors }, "PATCH");
    } catch (error) {
      if (noticeSession.current === session) {
        setAgendaColorsOverride(!reducedColors);
        setToast((error as Error).message);
      }
    } finally {
      if (noticeSession.current === session) setSavingAgendaColors(false);
    }
  }
  const form = forms.find((row) => row.id === activeFormId)?.seed || null;
  function closeForm(id: string) {
    setForms((current) => current.filter((row) => row.id !== id));
    setActiveFormId((current) => (current === id ? null : current));
  }
  function setForm(value: BookingSeed | null) {
    if (!value) {
      if (activeFormId) closeForm(activeFormId);
      return;
    }
    if (
      agendaLock.blocked(
        value.item?.starts_at ||
          value.reservation?.starts_at ||
          (value.date?.includes("T")
            ? value.date
            : `${value.date || date}T00:00:00`),
        value.item?.ends_at || value.reservation?.ends_at,
      )
    ) {
      setToast("A agenda deste período está bloqueada pela gerência.");
      return;
    }
    const existing =
      value.item && forms.find((row) => row.seed.item?.id === value.item!.id);
    if (existing) {
      setActiveFormId(existing.id);
      return;
    }
    formOwner.current = user;
    const id = crypto.randomUUID();
    setForms((current) => [...current, { id, seed: value }]);
    setActiveFormId(id);
  }
  const [pendingMove, setPendingMove] = useState<{
    item: Appointment;
    start: Date;
    end: Date;
    technician: number;
    adjusted?: boolean;
  } | null>(null);
  const [moveBusy, setMoveBusy] = useState(false);
  const [outsideSwapMode, setOutsideSwapMode] = useState("");
  const current = new Date(date + "T12:00:00");
  const viewedDay = weekdayLabel(date);
  const monday = new Date(current);
  monday.setDate(current.getDate() - ((current.getDay() + 6) % 7));
  const monthStart = new Date(current.getFullYear(), current.getMonth(), 1);
  monthStart.setDate(monthStart.getDate() - ((monthStart.getDay() + 6) % 7));
  const rangeStart =
    view === "day"
      ? new Date(date + "T00:00:00")
      : view === "month"
        ? monthStart
        : new Date(dateKey(monday) + "T00:00:00");
  rangeStart.setHours(0, 0, 0, 0);
  const rangeEnd = new Date(rangeStart);
  rangeEnd.setDate(
    rangeEnd.getDate() + (view === "day" ? 1 : view === "month" ? 42 : 7),
  );
  const rangeQuery = view === "year" ? "" : `start=${dateKey(rangeStart)}&end=${dateKey(rangeEnd)}${positionPreference.planned ? "" : "&layout=actual"}`;
  const compactGridQuery = rangeQuery && `${rangeQuery}&presentation=grid&with_blocks=1&view=${view}`;
  const compactGridKey = compactGridQuery ? `${user?.id}:${compactGridQuery}` : "";
  const expansionQuery = expandedCards && compactGridQuery ? "&expanded=1" : "";
  const agendaOpen = page === "agenda";
  const gridQuery = agendaOpen && user?.capabilities.view_agenda ? compactGridQuery + expansionQuery : "";
  const gridKey = compactGridKey + expansionQuery;
  const requestedRange = agendaRanges.get(gridKey);
  const agendaRange = requestedRange ?? agendaRanges.get(compactGridKey);
  const appointments = agendaRange?.appointments ?? emptyAppointments;
  const blocks = agendaRange?.blocks ?? emptyBlocks;
  const can = (p: string) => canUse(user,p);
  const grants = user?.capabilities;
  const canOpen = (id: string) => {
    switch (id) {
      case "agenda": return can("view_agenda");
      case "map": return can("view_dispatch_map");
      case "team": return can("view_team_status");
      case "clients": return !!(grants?.view_clients || grants?.manage_clients || grants?.update_client_contacts);
      case "messages": return !!(grants?.view_team_messages || grants?.send_team_messages || grants?.receive_dispatch_notices);
      case "resources": return !!(grants?.view_services || grants?.manage_catalog);
      case "reports": return can("view_reports");
      case "statistics": return can("view_technician_statistics");
      case "generated-reports": return can("generate_reports");
      case "users": return can("view_users");
      case "fleet": return can("fleet_view");
      case "settings": return can("view_settings");
      default: return true;
    }
  };
  const pageAllowed = canOpen(page);
  useEffect(() => {
    if (user && !pageAllowed) setPage(nav.find((entry) => canOpen(entry.id))?.id ?? "unavailable");
  }, [user?.id, pageAllowed, page]);

  useEffect(() => {
    setFleetUnread(0);
    if (!user?.capabilities.fleet_view || !user.capabilities.fleet_view_issues)
      return;
    let active = true,
      generation = 0;
    const update = () => {
      const request = ++generation;
      if (!document.hidden)
        void api<{ unread: number }>("/api/fleet/problem-alerts/?summary=1")
          .then((r) => {
            if (active && request === generation) setFleetUnread(r.unread);
          })
          .catch(() => {});
    };
    update();
    const timer = setInterval(update, 15000);
    window.addEventListener("fleet-alerts-changed", update);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("fleet-alerts-changed", update);
    };
  }, [user?.id, user?.capabilities]);
  useEffect(() => {
    setShowExtraTechnicians(false);
    setTech("");
  }, [user?.id, user?.capabilities.view_extra_technicians]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    writePreference("agenda-theme", theme);
  }, [theme]);
  useEffect(() => {
    writePreference("agenda-nav", navOpen ? "1" : "0");
  }, [navOpen]);
  useEffect(() => {
    if (page !== "fleet" && page !== "statistics") return;
    const narrow = window.matchMedia("(max-width: 700px)");
    const closeMenu = () => {
      if (narrow.matches) setNavOpen(false);
    };
    closeMenu();
    narrow.addEventListener("change", closeMenu);
    return () => narrow.removeEventListener("change", closeMenu);
  }, [page]);
  useEffect(() => {
    writeCookie("agenda_view", view);
  }, [view]);
  useEffect(() => {
    writeCookie("agenda_cards", expandedCards ? "1" : "0");
  }, [expandedCards]);
  useEffect(() => {
    let active = true;
    api("/api/session/")
      .then((r) => {
        if (!active) return;
        setCsrf(r.csrf);
        changeAuthenticatedUser(r.user);
      })
      .catch((e) => {
        if (active) setLoginError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(""), 5000);
      return () => clearTimeout(timer);
    }
  }, [toast]);
  const loadBootstrap = useCallback(async () => {
    const session = noticeSession.current;
    if (!session) return;
    const data = await api<Boot>("/api/bootstrap/");
    if (noticeSession.current !== session || data.user.id !== session.userId) return;
    setBoot(data);
    setUser(data.user);
  }, []);
  const loadCatalogues = useCallback(async () => {
    const session = noticeSession.current;
    if (!session) return;
    const catalogue = <T,>(path: string) => api<T[]>(path).catch((error) => {
      if (error.status === 403) return [];
      throw error;
    });
    const [clients, services, vehicles] = await Promise.all([
      catalogue<Client>("/api/clients/"),
      catalogue<Service>("/api/services/"),
      catalogue<Vehicle>("/api/vehicles/"),
    ]);
    if (noticeSession.current !== session) return;
    setClients(clients);
    setServices(services);
    setVehicles(vehicles);
  }, []);
  const loadBase = useCallback(async () => {
    await Promise.all([loadBootstrap(), loadCatalogues()]);
  }, [loadBootstrap, loadCatalogues]);
  const needsCatalogues = forms.length > 0 || !!detail || page === "clients" || page === "resources";
  useEffect(() => {
    if (user && needsCatalogues) loadCatalogues().catch((e) => setError(e.message));
  }, [user?.id, needsCatalogues, loadCatalogues]);

  const liveSerial = useRef(0);
  const loadLive = useCallback(async () => {
    const session = noticeSession.current;
    if (!session) return;
    const serial = ++liveSerial.current;
    const valid = () => noticeSession.current === session && serial === liveSerial.current;
    try {
      if (gridQuery) {
        const range = await api<AgendaRange>(`/api/appointments/?${gridQuery}`);
        if (!valid()) return;
        const ids = new Set(range.appointments.filter((item) => item.status !== "cancelled").map((item) => item.id));
        const baseline = liveAppointments.current;
        if (baseline?.key === compactGridKey) {
          const added = [...ids].filter((id) => !baseline.ids.has(id));
          if (added.length) {
            setFreshIds((current) => [...new Set([...current, ...added])]);
            window.setTimeout(() => setFreshIds((current) => current.filter((id) => !added.includes(id))), 3900);
          }
        }
        liveAppointments.current = { key: compactGridKey, ids };
        setAgendaRanges((previous) => {
          const next = new Map(previous);
          next.delete(gridKey);
          next.set(gridKey, range);
          if (next.size > 8) next.delete(next.keys().next().value!);
          return next;
        });

      }
      if (valid()) setLastRefresh(new Date());
    } finally {
      if (valid()) {
        const request = session.cursor.beginRequest();
        await Promise.allSettled([
          api<Team[]>("/api/team/").then((rows) => { if (valid()) setTeam(rows); }),
          api<Note[]>("/api/notifications/").then((rows) => { if (valid()) applyNotices(rows, session, request); }),
          api<BookingDraft[]>("/api/booking-drafts/").then((rows) => { if (valid()) setDrafts(rows); }),
          api<AgendaCounts>("/api/agenda-overview/").then((rows) => { if (valid()) setAgendaCounts(rows); }),
        ]);
      }
    }
  }, [gridQuery, gridKey, compactGridKey, applyNotices]);
  useEffect(() => {
    if (user) loadBootstrap().catch((e) => setError(e.message));
  }, [user?.id, loadBootstrap]);
  useEffect(() => {
    if (!user) return;
    let running = false;
    let stopped = false;
    let networkMisses = 0;
    async function update() {
      if (running) return;
      running = true;
      try {
        await loadLive();
        networkMisses = 0;
        if (!stopped)
          setError((current) =>
            current === NETWORK_MESSAGE ||
            current === "Falha de comunicação com o servidor."
              ? ""
              : current,
          );
      } catch (e) {
        if (stopped) return;
        if (isNetworkError(e)) {
          networkMisses += 1;
          if (networkMisses >= 2) setError((e as Error).message);
        } else {
          networkMisses = 0;
          setError((e as Error).message);
        }
      } finally {
        running = false;
      }
    }
    void update();
    const timer = autoRefresh ? setInterval(() => {
      if (!document.hidden) void update();
    }, agendaOpen ? 6000 : 8000) : undefined;
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [user?.id, loadLive, autoRefresh, agendaOpen]);
  useEffect(() => {
    if (!user || autoRefresh) return;
    let active = true;
    const timer = setInterval(() => {
      const session = noticeSession.current;
      if (!document.hidden && session) {
        const request = session.cursor.beginRequest();
        const serial = liveSerial.current;
        void api<Note[]>("/api/notifications/")
          .then((notes) => { if (active) applyNotices(notes, session, request); })
          .catch(() => {});
        Promise.all([
          api<BookingDraft[]>("/api/booking-drafts/"),
          rangeQuery && user.capabilities.view_agenda ? api<CalendarBlocks>(`/api/calendar-blocks/?${rangeQuery}`) : Promise.resolve(emptyBlocks),
        ])
          .then(([d, b]) => {
            if (!active || noticeSession.current !== session) return;
            setDrafts(d);
            if (gridKey && liveSerial.current === serial) {
              setAgendaRanges((previous) => {
                const range = previous.get(gridKey);
                return range ? new Map(previous).set(gridKey, { ...range, blocks: b }) : previous;
              });
            }
          })
          .catch(() => {});
      }
    }, 7000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [user?.id, user?.capabilities.view_agenda, autoRefresh, rangeQuery, gridKey, applyNotices]);
  const syncingDetailId = detail?.sync_issues?.length ? detail.id : null;
  useEffect(() => {
    if (syncingDetailId === null) return;
    let active = true;
    let busy = false;
    const timer = window.setInterval(async () => {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const updated = await api<Appointment>(`/api/appointments/${syncingDetailId}/`);
        if (active) setDetail((current) =>
          current?.id === syncingDetailId && current.version <= updated.version ? updated : current,
        );
      } catch {
        // Keep the last diagnosis visible during a temporary connection failure.
      } finally {
        busy = false;
      }
    }, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [syncingDetailId]);
  async function refresh() {
    setRefreshing(true);
    try {
      await Promise.all([needsCatalogues ? loadBase() : loadBootstrap(), loadLive()]);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }
  async function changed(message = "Alteração salva.") {
    setToast(message);
    setAgendaRanges((previous) => {
      const current = previous.get(gridKey);
      return current ? new Map([[gridKey, current]]) : new Map();
    });
    await refresh();
  }
  async function openDetail(id: number, tab = "details") {
    if (!can("view_appointments")) return;
    const session = noticeSession.current;
    if (!session) return;
    try {
      setDetailTab(tab);
      const item = await api<Appointment>(`/api/appointments/${id}/`);
      if (noticeSession.current === session) setDetail(item);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function move(
    item: Appointment,
    targetDate: string,
    targetTech?: number,
    freeEnd?: string,
  ) {
    const start = new Date(item.starts_at),
      end = new Date(item.ends_at),
      duration = end.getTime() - start.getTime();
    const next = new Date(
      targetDate.includes("T") ? targetDate : targetDate + "T00:00:00",
    );
    if (!targetDate.includes("T"))
      next.setHours(start.getHours(), start.getMinutes());
    const crew = [item.technician, ...(item.partner_ids || [])];
    const technician =
      targetTech && !crew.includes(targetTech) ? targetTech : item.technician;
    const proposal=moveProposal(next,duration,freeEnd);
    if (next.getTime() === start.getTime() && technician === item.technician && proposal.end.getTime()===end.getTime())
      return;
    setMoveError("");
    setCustomMove(false);
    setPendingMove({
      item,
      start: next,
      end: proposal.end,
      adjusted:proposal.adjusted,
      technician,
    });
  }
  async function confirmMove() {
    if (!pendingMove || moveBusy) return;
    setMoveBusy(true);
    try {
      await send(
        `/api/appointments/${pendingMove.item.id}/`,
        {
          version: pendingMove.item.version,
          starts_at: pendingMove.start.toISOString(),
          ends_at: pendingMove.end.toISOString(),
          technician: pendingMove.technician,
          ...(pendingMove.item.partner_ids?.includes(pendingMove.technician)
            ? {
                partners: [
                  pendingMove.item.technician,
                  ...pendingMove.item.partner_ids.filter(
                    (id) => id !== pendingMove.technician,
                  ),
                ],
              }
            : {}),
          availability_override:
            absentDuring(
              blocks.absences,
              pendingMove.technician,
              pendingMove.start,
              pendingMove.end,
            ).length > 0,
        },
        "PATCH",
      );
      setPendingMove(null);
      await changed("Atendimento reagendado.");
    } catch (e) {
      setMoveError((e as Error).message);
    } finally {
      setMoveBusy(false);
    }
  }
  function shift(delta: number) {
    setDate((previous) => shiftAgendaPeriod(previous, view, delta));
  }
  useEffect(() => {
    if (!user?.capabilities.view_agenda || page !== "agenda") return;
    function navigateDays(event: KeyboardEvent) {
      const target = event.target;
      const editing = target instanceof Element && target.closest(
        "input, textarea, select, [contenteditable], [role=textbox], [role=combobox]",
      );
      const overlayOpen = Array.from(document.querySelectorAll(
        "dialog[open], [role=dialog], [role=menu], .notification-popover.expanded",
      )).some((element) => element.getClientRects().length > 0);
      if (event.defaultPrevented || event.isComposing || overlayOpen) {
        lastSearchEscape.current = null;
        return;
      }
      if (event.key === "Escape" && searchOpen && !event.repeat) {
        const now = performance.now();
        const previous = lastSearchEscape.current;
        lastSearchEscape.current = now;
        if (previous !== null && now - previous <= 700) {
          event.preventDefault();
          lastSearchEscape.current = null;
          setSearch("");
          setTech("");
          setCategory("");
          setStatus("");
          setSearchOpen(false);
        }
        return;
      }
      lastSearchEscape.current = null;
      if (!editing && event.key.length === 1 && event.key.trim()
          && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        setSearchOpen(true);
        setSearch((previous) => (searchOpen ? previous : "") + event.key);
        requestAnimationFrame(() => searchInput.current?.focus());
        return;
      }
      if (!arrowChangesDay(event)) return;
      event.preventDefault();
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        setDate((previous) => dayFromArrow(event.key, previous));
      } else {
        shift(event.key === "ArrowRight" ? 1 : -1);
      }
    }
    window.addEventListener("keydown", navigateDays);
    return () => window.removeEventListener("keydown", navigateDays);
  }, [user, page, view, searchOpen]);
  const bookingWorkspace = (
    <>
      <div
        className="booking-docks"
        ref={setDockTarget}
        aria-label="Agendamentos em rascunho"
        hidden={!user}
      />
      {boot &&
        formOwner.current &&
        forms.map((open) => (
          <AppointmentForm
            key={open.id}
            {...open.seed}
            minimized={activeFormId !== open.id}
            suspended={!user}
            dockTarget={dockTarget}
            onMinimize={() =>
              setActiveFormId((current) =>
                current === open.id ? null : current,
              )
            }
            onRestore={() => setActiveFormId(open.id)}
            absences={blocks.absences}
            holidays={blocks.holidays || []}
            appointments={appointments}
            priorityEnabled={boot.company.priority_enabled}
            workHours={boot.company}
            clients={clients}
            services={services}
            vehicles={vehicles}
            technicians={boot.directory.filter(
              (t) =>
                t.is_technician &&
                (!t.is_extra_technician ||
                  formOwner.current?.capabilities.schedule_extra_technicians),
            )}
            user={formOwner.current!}
            storeApiActive={!!boot.company.api_configured}
            isBlocked={agendaLock.blocked}
            onClientsChanged={loadBase}
            onExisting={formOwner.current?.capabilities.view_appointments ? (id) => {
              setActiveFormId(null);
              void openDetail(id);
            } : undefined}
            onClose={() => closeForm(open.id)}
            onSaved={async (id) => {
              closeForm(open.id);
              setDetail(null);
              await changed(
                open.seed.item
                  ? "Atendimento atualizado."
                  : "Atendimento agendado.",
              );
              setFreshIds((current) =>
                current.includes(id) ? current : [...current, id],
              );
              /* CSS: spin 3.6s + fade ease-out last 1.8s; clear after opacity ≈ 0 */
              window.setTimeout(() => {
                setFreshIds((current) => current.filter((row) => row !== id));
              }, 3800);
            }}
          />
        ))}
    </>
  );
  if (loading || (user && !boot))
    return <Startup error={error} onRetry={()=>void refresh()}/>;
  if (!user)
    return (
      <>
        <div className="login-page">
          <div className="login-fx" aria-hidden="true">
            <span className="login-glow login-glow-a" />
            <span className="login-glow login-glow-b" />
          </div>
          <div className="login-overlay" aria-hidden="true">
            <span className="login-laser login-laser-h" />
            <span className="login-laser login-laser-v" />
          </div>
          <section className="login-brand">
            <img src="/brand/logo/" alt=".Com Informática" />
            <div>
              <span className="eyebrow">.Com Informática · Operações</span>
              <h1>
                .Com Informática
                <br />
                Faz parte da sua vida!
              </h1>
              <p>
                Agenda, atendimentos e acompanhamento técnico em um só lugar.
              </p>
              <div className="login-pills">
                <span>
                  <CalendarDays size={18} /> Agenda
                </span>
                <span>
                  <Users size={18} /> Equipe
                </span>
                <span>
                  <CheckCircle2 size={18} /> Atendimento
                </span>
              </div>
            </div>
            <small>.Com Informática</small>
          </section>
          <section className="login-form">
            <div>
              <span className="eyebrow">ACESSO À OPERAÇÃO</span>
              <h2>Entrar na agenda</h2>
              <p>Use seu usuário e senha para continuar.</p>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setLoginBusy(true);
                  setLoginError("");
                  const data = new FormData(e.currentTarget);
                  try {
                    changeAuthenticatedUser(
                      await send("/api/login/", Object.fromEntries(data)),
                    );
                  } catch (err) {
                    setLoginError((err as Error).message);
                  } finally {
                    setLoginBusy(false);
                  }
                }}
              >
                <label className="field">
                  <span>Usuário</span>
                  <input
                    name="username"
                    autoComplete="username"
                    required
                    autoFocus
                  />
                </label>
                <label className="field">
                  <span>Senha</span>
                  <PasswordInput
                    name="password"
                    autoComplete="current-password"
                    required
                  />
                </label>
                <ErrorBox message={loginError} />
                <Submit busy={loginBusy}>Entrar</Submit>
              </form>
              <div className="login-theme" aria-label="Tema da interface">
                <button
                  type="button"
                  className={theme === "light" ? "active" : ""}
                  onClick={() => setTheme("light")}
                  aria-label="Tema claro"
                  aria-pressed={theme === "light"}
                >
                  <Sun size={16} /> Claro
                </button>
                <button
                  type="button"
                  className={theme === "dark" ? "active" : ""}
                  onClick={() => setTheme("dark")}
                  aria-label="Tema escuro"
                  aria-pressed={theme === "dark"}
                >
                  <Moon size={16} /> Escuro
                </button>
              </div>
            </div>
          </section>
        </div>
        {bookingWorkspace}
      </>
    );
  const techs = (boot?.directory.filter((t) => t.is_technician) || []).sort(
    (a, b) =>
      Number(a.is_extra_technician) - Number(b.is_extra_technician) ||
      a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" }) ||
      a.id - b.id,
  );
  const extraVisible =
    can("view_extra_technicians") && showExtraTechnicians;
  // A technician restricted to their own agenda must retain access to their work.
  const ownExtra = (id: number) => !can("view_team") && id === user?.id;
  const automaticExtras = new Set(
    can("view_extra_technicians")
      ? [
          ...appointments
            .filter((a) => keepsExtraVisible(a,
              view === "day" && date === dateKey(new Date(extraClock)) ? extraClock : undefined))
            .flatMap((a) => [a.technician, ...(a.partner_ids || [])]),
          ...blocks.reservations.map((r) => r.technician),
        ]
      : [],
  );
  const agendaTechs = techs.filter(
    (t) =>
      !t.is_extra_technician ||
      extraVisible ||
      automaticExtras.has(t.id) ||
      ownExtra(t.id),
  );
  const schedulingTechs = techs.filter(
    (t) => !t.is_extra_technician || can("schedule_extra_technicians"),
  );
  const activeSearch = searchText(search);
  const hasAppointmentFilters = Boolean(activeSearch || tech || category || status);
  const filtered = appointments.filter(
    (a) =>
      (view !== "day" ||
        intersects(renderInterval(a), rangeStart, rangeEnd)) &&
      (!(
        a.technician_is_extra ||
        techs.find((t) => t.id === a.technician)?.is_extra_technician
      ) ||
        extraVisible ||
        automaticExtras.has(a.technician) ||
        ownExtra(a.technician)) &&
      (!tech || assignedTo(a, Number(tech))) &&
      (!status ? a.status !== "cancelled" : a.status === status) &&
      (!category ||
        techs.find((t) => t.id === a.technician)?.specialty === category) &&
      (!activeSearch ||
        searchText(`${a.client_name} ${a.technician_name} ${(a.partner_names || []).join(" ")} ${a.description} ${a.identifier || ""}`).includes(activeSearch)),
  );
  const matchingTechnicians = hasAppointmentFilters && view === "day"
    ? new Set(filtered.flatMap((row) => [row.technician, ...(row.partner_ids ?? [])]))
    : null;
  const filteredTechs = agendaTechs.filter(
    (t) =>
      (!tech || t.id === Number(tech)) &&
      (!matchingTechnicians || matchingTechnicians.has(t.id)) &&
      (view !== "day" ||
        !fullDayAbsent(blocks.absences, t.id, date) ||
        blocks.absences.some((a) => a.technician === t.id) ||
        filtered.some((a) => assignedTo(a, t.id)) ||
        blocks.reservations.some((r) => r.technician === t.id)) &&
      (!category || t.specialty === category),
  );
  const hiddenExtraCount =
    !extraVisible && can("view_extra_technicians")
      ? appointments.filter(
          (a) =>
            a.technician_is_extra &&
            !automaticExtras.has(a.technician) &&
            !ownExtra(a.technician) &&
            (!tech || assignedTo(a, Number(tech))) &&
            (!status ? a.status !== "cancelled" : a.status === status) &&
            (!category ||
              techs.find((t) => t.id === a.technician)?.specialty ===
                category) &&
            (!activeSearch ||
              searchText(`${a.client_name} ${a.technician_name} ${(a.partner_names || []).join(" ")} ${a.description} ${a.identifier || ""}`).includes(activeSearch)),
        ).length
      : 0;
  const visibleDrafts = drafts.filter((d) =>
    agendaTechs.some((t) => t.id === d.technician),
  );
  const title = nav.find((n) => n.id === page)?.label || "Agenda";
  const application = (
    <div className={`app-shell${user?.read_only?" is-read-only":""}${page === "agenda" ? " compact-agenda" : ""}`} >
      <aside className={`sidebar${navOpen ? " open" : ""}`} inert={!navOpen}>
        <div className="brand">
          <img src="/brand/logo/" alt=".Com Informática" />
          <div>
            <strong>.Com Informática</strong>
            <span>GESTÃO DE ATENDIMENTOS</span>
          </div>
        </div>
        <span className="nav-caption">PRINCIPAL</span>
        <nav>
          {nav
            .filter((entry) => canOpen(entry.id))
            .map((n) => (
              <div className={`nav-item${n.id==="agenda"?" has-counters":n.id==="clients"?" has-client-counter":""}`} key={n.id}><button
                key={n.id}
                className={page === n.id ? "active" : ""}
                title={n.label}
                onClick={() => {
                  if (n.id === "settings") setSettingsTab("general");
                  setPage(n.id);
                }}
              >
                {n.id === "resources" && boot?.company?.fleet_enabled ? (
                  <BriefcaseBusiness size={19} />
                ) : (
                  <n.icon size={19} />
                )}
                <span className="nav-label">{n.id === "resources" && boot?.company?.fleet_enabled
                  ? "Serviços"
                  : n.label}</span>
                {n.id === "fleet" && fleetUnread > 0 && (
                  <span
                    className="nav-count fleet-alert-count"
                    aria-label={`${fleetUnread} problemas não visualizados`}
                  >
                    {fleetUnread > 99 ? "99+" : fleetUnread}
                  </span>
                )}
              </button>{n.id==="clients"&&(can("manage_clients")||can("update_client_contacts"))&&<ClientEmailCounter key={user.id} onChanged={()=>{void loadBase();}}/>}{n.id==="agenda"&&<AgendaCounters key={user?.id} data={agendaCounts} onDay={(day)=>{setPage("agenda");setView("day");setDate(day);}}/>}</div>
            ))}
        </nav>
      </aside>
      <TeamMessageAlerts
        key={user.id}
        enabled={!user.read_only && can("receive_dispatch_notices")}
      />
      <div className="main-column">
        <header
          className={`topbar${drafts.length ? " has-booking-presence" : ""}`}
        >
          <div className="breadcrumb">
            <button
              className="icon-button nav-toggle"
              aria-label={navOpen ? "Ocultar menu" : "Abrir menu"}
              aria-expanded={navOpen}
              onClick={() => setNavOpen((open) => !open)}
            >
              <Menu size={16} />
            </button>
            <span>Operação</span>
            <ChevronRight size={14} />
            <strong>{title}</strong>
          </div>
          <OfficeNoticeStack
            enabled={!user.read_only && page !== "messages" && can("receive_dispatch_notices")}
          />
          <BookingPresence drafts={drafts} />
          <div className="top-actions">
            <AgendaLockButton lock={agendaLock} />
            {(() => {
              const tipDay = page === "agenda" ? date : dateKey(new Date());
              const tip = holidayOnDay(blocks.holidays, tipDay);
              return tip ? (
                <span className="holiday-chip" title={`Feriado: ${tip.name}`}>
                  <strong className="holiday-glow">Feriado</strong>
                  <span className="muted">· {tip.name}</span>
                </span>
              ) : null;
            })()}
            <span className="today-label">
              {new Date().toLocaleDateString("pt-BR", {
                day: "numeric",
                month: "long",
                year: "numeric",
              })}
            </span>
            <button
              className="icon-button"
              title="Alternar tema"
              aria-label="Alternar tema"
              onClick={() => setTheme(theme === "light" ? "dark" : "light")}
            >
              {theme === "light" ? <Moon size={19} /> : <Sun size={19} />}
            </button>
            <NotificationCenter
              notes={notes}
              drafts={drafts}
              onRead={() => {
                const session = noticeSession.current;
                if (!session) return;
                const request = session.cursor.beginRequest();
                void send<Note[]>("/api/notifications/", {
                  ids: notes.filter((n) => n.id > 0).map((n) => n.id),
                })
                  .then((n) => applyNotices(n, session, request))
                  .catch((e) => setError(e.message));
              }}
              onOpen={(n) => {
                if (n.kind === "dispatch_suggestion") {
                  setSuggestionNotice(n);
                  const session = noticeSession.current;
                  if (session && !n.read) {
                    const request = session.cursor.beginRequest();
                    void send<Note[]>("/api/notifications/", { ids: [n.id] })
                      .then((rows) => applyNotices(rows, session, request))
                      .catch(() => {});
                  }
                } else if (n.kind === "team_message") {
                  setMessageTarget(String(n.context?.message_id || ""));
                  setPage("messages");
                } else if (n.kind === "fleet" && can("fleet_view"))
                  setPage("fleet");
                else if (n.appointment_id) void openDetail(n.appointment_id);
                else
                  setToast(
                    `${n.message} · ${n.context?.technician_name || ""} · ${dateTime(n.created_at)}`,
                  );
              }}
            />
            <ProfileAccount
              key={user.id}
              user={user}
              profileLabel={roles[user.role] || user.role}
              onPhoto={() => setProfilePhotoOpen(true)}
              onLogout={async () => {
                try {
                  await send("/api/logout/", {});
                  setForms([]);
                  formOwner.current = null;
                  changeAuthenticatedUser(null);
                  setBoot(null);
                } catch (failure) {
                  setError((failure as Error).message);
                }
              }}
            />
          </div>
        </header>
        <AgendaLockBanner lock={agendaLock} />
        {((can("view_dispatch_notices") && can("view_vehicle_distance_requests")) || (page === "agenda" && can("create_appointments"))) && (
          <Suspense fallback={null}>
            <DispatchAlerts key={user.id} canView={can("view_dispatch_notices") && can("view_vehicle_distance_requests")}
              canDecide={can("decide_vehicle_distance_requests")} canAck={can("ack_vehicle_distance_requests")}
              canSuggest={page === "agenda" && can("create_appointments")} date={date}
              onSuggestionsChanged={refreshSuggestionNotices}
              onOpen={can("view_appointments") ? openDetail : undefined}
              onMap={can("view_dispatch_map") ? () => setPage("map") : undefined} />
          </Suspense>
        )}
        <main>
          <ErrorBox message={error} />
          {page === "unavailable" && <Empty title="Nenhuma área disponível para esta conta" />}
          {page === "agenda" && pageAllowed && (
            <div className="agenda-page">
              <button
                className="overview-toggle"
                type="button"
                aria-expanded={showOverview}
                aria-controls="agenda-overview"
                onClick={() => setShowOverview(!showOverview)}
              >
                {showOverview ? (
                  <ChevronLeft size={16} className="overview-chevron open" />
                ) : (
                  <ChevronRight size={16} className="overview-chevron" />
                )}
                {showOverview
                  ? "Ocultar resumo da equipe"
                  : "Mostrar resumo da equipe"}
              </button>
              {showOverview && (
                <div id="agenda-overview">
                  <div className="metrics">
                    <div>
                      <span>
                        <CalendarDays /> No período
                      </span>
                      <strong>
                        {
                          appointments.filter((a) => a.status !== "cancelled")
                            .length
                        }
                      </strong>
                      <small>atendimentos</small>
                    </div>
                    <div>
                      <span>
                        <Navigation /> Em deslocamento
                      </span>
                      <strong>
                        {team.filter((t) => t.status === "traveling").length}
                      </strong>
                      <small>técnicos a caminho</small>
                    </div>
                    <div>
                      <span>
                        <Clock3 /> Em atendimento
                      </span>
                      <strong>
                        {team.filter((t) => t.status === "working").length}
                      </strong>
                      <small>serviços em execução</small>
                    </div>
                    <div>
                      <span>
                        <CalendarCheck2 /> Concluídos
                      </span>
                      <strong>
                        {
                          appointments.filter((a) => a.status === "completed")
                            .length
                        }
                      </strong>
                      <small>no período selecionado</small>
                    </div>
                  </div>
                  <div className="section-label team-label">
                    <span>
                      <strong>Equipe agora</strong>
                      <small>
                        {lastRefresh
                          ? `Atualizado às ${lastRefresh.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`
                          : "Carregando"}
                      </small>
                    </span>
                    <button
                      className="text-button"
                      onClick={() => setPage("team")}
                    >
                      Ver operação <ArrowUpRight size={15} />
                    </button>
                  </div>
                  <div className="team-strip">
                    {team.map((t) => (
                      <button
                        key={t.id}
                        className={`team-chip ${tech === String(t.id) ? "selected" : ""}`}
                        onClick={() =>
                          setTech(tech === String(t.id) ? "" : String(t.id))
                        }
                      >
                        <Avatar
                          name={t.name}
                          color={t.color}
                          image={t.avatar_thumb_url}
                          preview={t.avatar_url}
                        />
                        <div>
                          <strong>{t.name}</strong>
                          <small>
                            {!t.mobile_available
                              ? "Indisponível pelo gerente"
                              : t.presence?.online
                                ? "App online"
                                : "App offline"}
                            {t.presence?.last_seen_at
                              ? ` · visto ${time(t.presence.last_seen_at)}`
                              : ""}
                          </small>
                          <span className={`status-text status-${t.status}`}>
                            {t.status === "available"
                              ? "Sem atendimento em execução"
                              : t.status === "traveling"
                                ? "Em deslocamento"
                                : "Em atendimento"}
                          </span>
                          <small>
                            {t.vehicle ? (
                              <>
                                <Car size={12} />
                                {t.vehicle}
                              </>
                            ) : t.next ? (
                              <>
                                <Clock3 size={12} />
                                Próximo {time(t.next.starts_at)}
                              </>
                            ) : (
                              "Sem próximos atendimentos"
                            )}
                          </small>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <section className={`agenda-surface${reducedColors && view !== "year" ? " reduced-colors" : ""}`}>
                <div className="calendar-toolbar">
                  <button
                    className="icon-button"
                    title="Atualizar"
                    aria-label="Atualizar agenda"
                    disabled={refreshing}
                    onClick={refresh}
                  >
                    <RefreshCw size={18} className={refreshing ? "spin" : ""} />
                  </button>
                  <label className="auto-refresh" title="Habilitar ou desabilitar a atualização automática da agenda">
                    <input
                      type="checkbox"
                      checked={autoRefresh}
                      aria-label="Atualização automática da agenda"
                      onChange={(e) => {
                        setAutoRefresh(e.target.checked);
                        writePreference(
                          "agenda-auto",
                          String(e.target.checked),
                        );
                      }}
                    />{" "}
                    A
                  </label>
                  <button
                    className="icon-button"
                    title="Notificações do navegador"
                    aria-label="Notificações do navegador"
                    aria-pressed={browserAlerts}
                    onClick={async () => {
                      if (
                        !("Notification" in window) ||
                        !window.isSecureContext
                      ) {
                        setError(
                          "Notificações do navegador exigem HTTPS ou acesso por localhost.",
                        );
                        return;
                      }
                      const enabled =
                        !browserAlerts &&
                        (await Notification.requestPermission()) === "granted";
                      setBrowserAlerts(enabled);
                      writePreference("agenda-alerts", String(enabled));
                    }}
                  >
                    <Bell size={18} />
                  </button>
                  <button
                    className="icon-button"
                    aria-label="Modo monitor"
                    title="Modo monitor"
                    onClick={() => {
                      window.open("/monitor", "agenda-monitor");
                    }}
                  >
                    <Monitor size={18} />
                  </button>
                  {can("create_appointments") && (
                    <button
                      className="button primary compact"
                      disabled={agendaLock.blocked(`${date}T00:00:00`)}
                      onClick={() =>
                        setForm({
                          date: `${date}T${time(new Date().toISOString())}:00`,
                        })
                      }
                    >
                      <Plus size={16} /> Agendar
                    </button>
                  )}
                  <div className="date-controls">
                    <button
                      className="button secondary compact"
                      onClick={() => setDate(dateKey(new Date()))}
                    >
                      Hoje
                    </button>
                    <div className="date-cluster">
                      <button
                        className="icon-button"
                        aria-label="Período anterior"
                        onClick={() => shift(-1)}
                      >
                        <ChevronLeft size={16} />
                      </button>
                      <button
                        className="icon-button"
                        aria-label="Próximo período"
                        onClick={() => shift(1)}
                      >
                        <ChevronRight size={16} />
                      </button>
                      <div className="date-field">
                        <span className={`date-weekday is-${viewedDay.tone}`}>
                          {view === "year" ? current.getFullYear() : viewedDay.name}
                        </span>
                        <input
                          ref={dateJump}
                          className="date-jump"
                          type="date"
                          value={date}
                          onChange={(e) =>
                            e.target.value && setDate(e.target.value)
                          }
                          aria-label="Ir para data"
                        />
                      </div>
                      <button
                        type="button"
                        className="icon-button quiet-icon"
                        aria-label="Abrir calendário"
                        onClick={() => {
                          const node = dateJump.current;
                          if (!node) return;
                          try {
                            node.showPicker();
                          } catch {
                            node.focus();
                          }
                        }}
                      >
                        <CalendarIcon size={15} />
                      </button>
                      <button
                        type="button"
                        className="icon-button quiet-icon"
                        title="Pesquisar e filtrar"
                        aria-label="Pesquisar e filtrar"
                        aria-expanded={searchOpen}
                        onClick={() => setSearchOpen(!searchOpen)}
                      >
                        <Search size={15} />
                      </button>
                    </div>
                  </div>
                  <div className="segmented">
                    {[
                      ["day", "Dia"],
                      ["week", "Semana"],
                      ["month", "Mês"],
                      ["year", "Ano"],
                    ].map(([v, label]) => (
                      <button
                        key={v}
                        className={view === v ? "active" : ""}
                        onClick={() => setView(v)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="icon-button agenda-colors-toggle"
                    title={reducedColors ? "Mostrar as cores normais" : "Reduzir as cores"}
                    aria-label="Cores dos atendimentos"
                    aria-pressed={!reducedColors}
                    disabled={view === "year" || savingAgendaColors}
                    onClick={() => void toggleAgendaColors()}
                  >
                    <Blend size={17} />
                  </button>
                  <button type="button" className={`icon-button position-toggle${!positionPreference.planned?" is-on":""}`} aria-label="Manter posições originalmente agendadas" title={positionPreference.planned?"E desligado · posições originalmente agendadas":"E ligado · posições conforme execução"} aria-pressed={positionPreference.planned} onClick={positionPreference.toggle}>E</button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={
                      expandedCards
                        ? "Recolher cards da agenda"
                        : "Expandir cards da agenda"
                    }
                    title={
                      expandedCards
                        ? "Recolher cards da agenda"
                        : "Expandir cards da agenda"
                    }
                    aria-pressed={expandedCards}
                    onClick={() => setExpandedCards(!expandedCards)}
                  >
                    {expandedCards ? (
                      <Minimize2 size={18} />
                    ) : (
                      <Maximize2 size={18} />
                    )}
                  </button>
                  <button
                    type="button"
                    className="icon-button position-toggle"
                    aria-label="Prévia dos atendimentos"
                    title={previewEnabled ? "Desativar prévia dos atendimentos" : "Ativar prévia dos atendimentos"}
                    aria-pressed={previewEnabled}
                    onClick={() => {
                      writePreference("agenda-appointment-preview", String(!previewEnabled));
                      setPreviewEnabled(!previewEnabled);
                    }}
                  >
                    {previewEnabled ? <Eye size={18} /> : <EyeOff size={18} />}
                  </button>
                  {can("view_extra_technicians") && (
                    <button
                      className="icon-button extra-technicians-toggle"
                      title={extraVisible ? "Ocultar técnicos extras" : "Ver técnicos extras"}
                      aria-label={extraVisible ? "Ocultar técnicos extras" : "Ver técnicos extras"}
                      aria-pressed={extraVisible}
                      onClick={() => {
                        if (
                          extraVisible &&
                          techs.find((t) => t.id === Number(tech))
                            ?.is_extra_technician
                        )
                          setTech("");
                        setShowExtraTechnicians(!extraVisible);
                      }}
                    >
                      <Users size={18} />
                    </button>
                  )}
                  {view === "month" && (
                    <button
                      type="button"
                      className="icon-button"
                      title={
                        monthExpansion.all
                          ? "Recolher atendimentos da agenda"
                          : "Expandir atendimentos da agenda"
                      }
                      aria-label={
                        monthExpansion.all
                          ? "Recolher atendimentos da agenda"
                          : "Expandir atendimentos da agenda"
                      }
                      aria-pressed={monthExpansion.all}
                      onClick={monthExpansion.toggleAll}
                    >
                      {monthExpansion.all?<ListCollapse size={18}/>:<ListChevronsDownUp size={18}/>}
                    </button>
                  )}
                </div>
                <div
                  className={`filters${searchOpen ? "" : " hidden-filters"}`}
                >
                  <div className="search-input">
                    <Search size={17} />
                    <input
                      ref={searchInput}
                      placeholder="Buscar cliente, técnico ou atendimento…"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                    />
                  </div>
                  <select
                    aria-label="Filtrar técnico"
                    value={tech}
                    onChange={(e) => setTech(e.target.value)}
                  >
                    <option value="">Todos os técnicos</option>
                    {agendaTechs.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                        {t.is_extra_technician ? " · extra" : ""}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filtrar especialidade"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                  >
                    <option value="">Todas as equipes</option>
                    {Object.entries(specialties).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filtrar status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                  >
                    <option value="">Todos os status ativos</option>
                    {[
                      ["scheduled", "Agendado"],
                      ["traveling", "Em deslocamento"],
                      ["working", "Em atendimento"],
                      ["paused", "Pausado"],
                      ["completed", "Concluído"],
                      ["cancelled", "Cancelado"],
                    ].map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                  {(search || tech || category || status) && (
                    <button
                      type="button"
                      className="button secondary compact"
                      onClick={() => {
                        setSearch("");
                        setTech("");
                        setCategory("");
                        setStatus("");
                      }}
                    >
                      Limpar
                    </button>
                  )}
                </div>
                {visibleDrafts.some(
                  (d) =>
                    new Date(d.starts_at) < rangeEnd &&
                    new Date(d.ends_at) > rangeStart,
                ) && (
                  <p className="booking-presence" role="status">
                    {visibleDrafts
                      .filter(
                        (d) =>
                          new Date(d.starts_at) < rangeEnd &&
                          new Date(d.ends_at) > rangeStart,
                      )
                      .map(
                        (d) =>
                          `${d.name} está agendando para ${techs.find((t) => t.id === d.technician)?.name || "técnico"} · ${dateTime(d.starts_at)}–${time(d.ends_at)}`,
                      )
                      .join(" · ")}
                  </p>
                )}
                {view === "year" ? (
                  <YearCalendar year={current.getFullYear()} search={search} tech={tech}
                    team={category} status={status} refresh={lastRefresh} technicians={techs}
                    onMonth={(month) => { setDate(month); setView("month"); }} />
                ) : !agendaRange ? (
                  <p className="muted calendar-loading" role="status">Carregando atendimentos…</p>
                ) : <Calendar
                  plannedPositions={positionPreference.planned}
                  reducedColors={reducedColors}
                  view={view}
                  hasAppointmentFilters={hasAppointmentFilters}
                  monthExpansion={monthExpansion}
                  simplified={!expandedCards || !requestedRange}
                  previewEnabled={previewEnabled && can("view_appointments")}
                  date={date}
                  start={dateKey(rangeStart)}
                  appointments={filtered}
                  technicians={filteredTechs}
                  canCreate={can("create_appointments")}
                  canMove={can("reschedule_appointments")}
                  canReserve={can("reserve_slots")}
                  isBlocked={agendaLock.blocked}
                  blocks={blocks}
                  onReserve={(d, t) =>
                    setReserveSeed({ date: d, technician: t })
                  }
                  onReservation={setSelectedReservation}
                  onOpen={(a) => {
                    if (!can("view_appointments")) return;
                    if(!Array.isArray(a.events)){void openDetail(a.id);return;}
                    setDetailTab("details");
                    setDetail(a);
                  }}
                  onAttachments={(a) => void openDetail(a.id, "attachments")}
                  onCreate={(d, t) => setForm({ date: d, tech: t })}
                  onDay={(d) => {
                    setDate(d);
                    setView("day");
                  }}
                  onMove={move}
                  drafts={visibleDrafts}
                  freshIds={freshIds}
                  onFreshDone={(id) =>
                    setFreshIds((current) => current.filter((row) => row !== id))
                  }
                  onSwap={(a, b) => {
                    setSwapAvailabilityConfirmed(false);
                    setOutsideSwapMode("");
                    setMoveError("");
                    setChooseSwapTime(false);
                    setSwapPair([a, b]);
                  }}
                  hours={boot?.company}
                  hiddenExtraCount={hiddenExtraCount}
                  onRevealExtras={() => setShowExtraTechnicians(true)}
                />}
                <footer className="calendar-footer">
                  <div>
                    <span className="legend-dot orange" /> Em deslocamento{" "}
                    <span className="legend-dot sky" /> Em atendimento{" "}
                    <span className="legend-dot red" /> Atrasado{" "}
                    <span className="legend-dot gray" /> Concluído{" "}
                    <span className="legend-dot purple" /> Pausado
                  </div>
                  {view !== "year" && <span>
                    {filtered.length} atendimentos
                    {can("reschedule_appointments")
                      ? " · Arraste para reagendar"
                      : ""}
                  </span>}
                </footer>
              </section>
            </div>
          )}
          {boot && page === "team" && pageAllowed && (
            <TeamPage
              team={team}
              directory={can("view_team") ? boot.directory : boot.directory.filter(t => t.id === user.id)}
              company={boot.company}
              canManageAbsences={can("manage_users")}
              canEditAbsences={can("edit_absences")}
              canViewLocationHistory={can("view_team")}
              onChanged={() => { void changed(); }}
              onOpenAppointment={id => { void openDetail(id); }}
              onOpenAppSettings={
                can("manage_settings")
                  ? () => {
                      setSettingsTab("mobile");
                      setPage("settings");
                    }
                  : undefined
              }
            />
          )}
          {boot && page === "clients" && pageAllowed && (
            <ClientsPage
              clients={clients}
              services={services}
              canEdit={can("manage_clients")}
              canUpdateContacts={can("update_client_contacts")}
              canContracts={can("manage_catalog")}
              canViewCoordinates={can("view_client_coordinates")}
              canEditCoordinates={can("edit_client_coordinates")}
              onChange={changed}
            />
          )}
          {page === "messages" && pageAllowed && (
            <Suspense fallback={<p className="muted">Carregando avisos…</p>}>
              <MessagesPage user={user?.read_only?{...user,capabilities:Object.fromEntries(Object.keys(user.capabilities).map(key=>[key,canUse(user,key)]))}:user} initialId={messageTarget} />
            </Suspense>
          )}
          {page === "resources" && pageAllowed && (
            <ResourcesPage
              services={services}
              vehicles={vehicles}
              canEdit={can("manage_catalog")}
              onChange={changed}
              fleetEnabled={!!boot?.company?.fleet_enabled}
              readOnly={!!user.read_only}
            />
          )}
          {boot && page === "users" && pageAllowed && (
            <UsersPage boot={boot} onChange={changed} canEdit={can("manage_users")} />
          )}
          {page === "fleet" && can("fleet_view") && (
            <Suspense fallback={<p className="muted">Carregando frota…</p>}>
              <FleetPage user={user?.read_only?{...user,capabilities:Object.fromEntries(Object.keys(user.capabilities).map(key=>[key,canUse(user,key)]))}:user} />
            </Suspense>
          )}
          {page === "settings" && pageAllowed && (
            <SettingsPage
              key={settingsTab}
              initialTab={settingsTab}
              onChange={changed}
              canImport={can("manage_clients")}
              canEdit={can("manage_settings")}
              canViewDispatch={can("view_vehicle_distance_policy")}
              canEditDispatch={can("manage_vehicle_distance")}
              canViewAudit={can("view_audit")}
              canViewVersionNotes={can("view_version_notes")}
              directory={boot?.directory || []}
            />
          )}
          {page === "map" && pageAllowed && (
            <Suspense fallback={<div className="dispatch-map-loading" role="status"><span>Carregando mapa…</span><progress aria-label="Carregando mapa" /></div>}>
              <DispatchMap key={user.id} userId={user.id} initialDate={date} canEdit={can("manage_clients")}
                onOpen={can("view_appointments") ? openDetail : undefined} />
            </Suspense>
          )}
          {page === "statistics" && pageAllowed && (
            <Suspense fallback={<p className="muted">Carregando estatísticas…</p>}>
              <TechnicianStatistics directory={boot?.directory || []} canExport={can("export_technician_statistics")} />
            </Suspense>
          )}
          {page === "generated-reports" && can("generate_reports") && (
            <Suspense fallback={<p className="muted">Carregando relatórios…</p>}>
              <GeneratedReportsPage authorized={can("generate_reports")} />
            </Suspense>
          )}
          {page === "reports" && pageAllowed && (
            <ReportsPage
              onOpen={openDetail}
              directory={boot?.directory || []}
              canLegacy={!!boot?.user.capabilities.view_legacy_orders}
            />
          )}
        </main>
        <EasterEgg key={user.id} readOnly={user.read_only} agendaSearch={searchInput} onShortcutSearch={clearShortcutSearch} />
        <footer className="app-footer">
          .Com Informática · Operação técnica
        </footer>
      </div>
      {toast && (
        <div className="toast" role="status">
          <CheckCircle2 size={18} />
          {toast}
        </div>
      )}
      {pendingMove && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !moveBusy) setPendingMove(null);
          }}
        >
          <form
            onSubmit={e=>{e.preventDefault();void confirmMove();}}
            className="move-confirm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="move-title"
          >
            <h2 id="move-title">Confirmar reagendamento</h2>
            <p>
              <strong>{pendingMove.item.client_name}</strong>
            </p>
            <dl>
              <dt>De</dt>
              <dd>
                {dateTime(pendingMove.item.starts_at)} ·{" "}
                {pendingMove.item.technician_name}
              </dd>
              <dt>Para</dt>
              <dd>
                {dateTime(pendingMove.start.toISOString())}–
                {time(pendingMove.end.toISOString())} ·{" "}
                {techs.find((t) => t.id === pendingMove.technician)?.name}
              </dd>
            </dl>
            <label className="field">
              Técnico de destino
              <select
                aria-label="Técnico de destino"
                disabled={moveBusy || !can("reschedule_appointments")}
                value={pendingMove.technician}
                onChange={(event) => {
                  setPendingMove({
                    ...pendingMove,
                    technician: Number(event.target.value),
                  });
                  setMoveError("");
                }}
              >
                {techs
                  .filter(
                    (tech) =>
                      schedulingTechs.some(
                        (allowed) => allowed.id === tech.id,
                      ) || tech.id === pendingMove.item.technician,
                  )
                  .filter(
                    (tech) =>
                      can("view_team") ||
                      tech.id === user?.id ||
                      tech.id === pendingMove.item.technician,
                  )
                  .map((tech) => (
                    <option key={tech.id} value={tech.id}>
                      {tech.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="field" style={{marginTop:12}}>
              Duração prevista
              <DurationPicker value={Math.round((pendingMove.end.getTime()-pendingMove.start.getTime())/60000)} disabled={moveBusy} onChange={minutes=>{setPendingMove({...pendingMove,end:new Date(pendingMove.start.getTime()+minutes*60000),adjusted:false});setMoveError("");}}/>
            </label>
            {pendingMove.adjusted&&<p className="notice" style={{marginTop:12}}>A duração foi ajustada para caber no trecho livre. Confira o término antes de confirmar.</p>}
            {moveError && <ErrorBox message={moveError} />}
            {customMove && (
              <label className="field">
                Novo horário
                <input
                  type="datetime-local"
                  disabled={moveBusy}
                  value={`${dateKey(pendingMove.start)}T${pendingMove.start.toTimeString().slice(0, 5)}`}
                  onChange={(e) => {
                    if (!e.target.value) return;
                    const start = new Date(e.target.value);
                    setMoveError("");
                    setPendingMove({
                      ...pendingMove,
                      start,
                      end: new Date(
                        start.getTime() +
                          pendingMove.end.getTime() -
                          pendingMove.start.getTime(),
                      ),
                    });
                  }}
                />
              </label>
            )}
            {outsideWorkHours(
              pendingMove.start,
              pendingMove.end,
              boot?.company,
            ) && (
              <p className="notice" role="alert">
                {outsideWorkHoursMessage}
              </p>
            )}
            {absentDuring(
              blocks.absences,
              pendingMove.technician,
              pendingMove.start,
              pendingMove.end,
            ).length > 0 && (
              <p className="notice" role="alert">
                Este técnico não estará disponível nesse horário (folga/férias).
                Deseja reagendar mesmo assim?
              </p>
            )}
            <div className="move-actions">
              <button
                className="button secondary"
                disabled={moveBusy}
                type="button"
                onClick={() => setCustomMove(!customMove)}
              >
                Personalizar horário
              </button>
              <button
                className="button secondary"
                type="button"
                disabled={moveBusy}
                onClick={() => setPendingMove(null)}
              >
                Cancelar
              </button>
              <button
                className="button primary"
                type="submit"
                disabled={moveBusy}
              >
                {moveBusy ? "Reagendando…" : "Confirmar reagendamento"}
              </button>
            </div>
          </form>
        </div>
      )}
      {swapPair && (
        <div className="modal-backdrop">
          <section
            className="move-confirm"
            role="dialog"
            aria-modal="true"
            aria-label="Trocar atendimentos"
          >
            <h2>Trocar atendimentos</h2>
            <p>
              {swapPair[0].client_name} · {dateTime(swapPair[0].starts_at)} ·{" "}
              {swapPair[0].technician_name}
            </p>
            <p>
              {swapPair[1].client_name} · {dateTime(swapPair[1].starts_at)} ·{" "}
              {swapPair[1].technician_name}
            </p>
            <p>
              Inverter atendimentos troca horário e técnico, mantendo a duração
              de cada serviço. Ao inverter técnicos, escolha quais horários
              usar.
            </p>
            <ErrorBox message={moveError} />
            {moveError.includes("disponível") && (
              <label className="checkbox-line">
                <input
                  type="checkbox"
                  checked={swapAvailabilityConfirmed}
                  onChange={(e) =>
                    setSwapAvailabilityConfirmed(e.target.checked)
                  }
                />
                Confirmar troca mesmo durante folga/férias
              </label>
            )}
            {outsideSwapMode && (
              <p className="notice" role="alert">
                {outsideWorkHoursMessage}
              </p>
            )}
            <div className="move-actions">
              {(chooseSwapTime
                ? [
                    ["original", "Manter horários originais"],
                    ["target", "Usar horário do outro atendimento"],
                  ]
                : [
                    ["positions", "Inverter atendimentos"],
                    ["technicians", "Inverter técnicos"],
                  ]
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  className="button primary"
                  disabled={moveBusy}
                  onClick={async () => {
                    if (mode === "technicians") {
                      setChooseSwapTime(true);
                      setMoveError("");
                      return;
                    }
                    if (
                      (mode === "positions" || mode === "target") &&
                      outsideSwapMode !== mode
                    ) {
                      const outside = swapPair.some((job, index) => {
                        const start = new Date(swapPair[1 - index].starts_at);
                        const end = new Date(
                          start.getTime() +
                            new Date(job.ends_at).getTime() -
                            new Date(job.starts_at).getTime(),
                        );
                        return outsideWorkHours(start, end, boot?.company);
                      });
                      if (outside) {
                        setOutsideSwapMode(mode);
                        return;
                      }
                    }
                    setMoveBusy(true);
                    setMoveError("");
                    try {
                      const exchange = chooseSwapTime
                        ? mode === "target"
                        : mode === "positions";
                      const unavailable = swapPair.some((job, index) => {
                        const other = swapPair[1 - index],
                          start = new Date(
                            exchange ? other.starts_at : job.starts_at,
                          ),
                          end = new Date(
                            start.getTime() +
                              Date.parse(job.ends_at) -
                              Date.parse(job.starts_at),
                          );
                        return (
                          absentDuring(
                            blocks.absences,
                            other.technician,
                            start,
                            end,
                          ).length > 0
                        );
                      });
                      if (unavailable && !swapAvailabilityConfirmed) {
                        setMoveError(
                          "Um dos técnicos não estará disponível no intervalo da troca (folga/férias).",
                        );
                        return;
                      }
                      await send("/api/appointments/swap/", {
                        availability_override:
                          unavailable && swapAvailabilityConfirmed,
                        first: swapPair[0].id,
                        second: swapPair[1].id,
                        first_version: swapPair[0].version,
                        second_version: swapPair[1].version,
                        mode: chooseSwapTime ? "technicians" : mode,
                        time_policy: chooseSwapTime ? mode : "original",
                      });
                      setSwapPair(null);
                      await changed("Troca confirmada.");
                    } catch (e) {
                      setMoveError((e as Error).message);
                    } finally {
                      setMoveBusy(false);
                    }
                  }}
                >
                  {outsideSwapMode === mode
                    ? "Confirmar troca fora da jornada"
                    : label}
                </button>
              ))}
              <button
                className="button secondary"
                disabled={moveBusy}
                onClick={() => setSwapPair(null)}
              >
                Cancelar
              </button>
            </div>
          </section>
        </div>
      )}
      {reserveSeed && (
        <ReserveDialog
          seed={reserveSeed}
          hours={boot?.company}
          onClose={() => setReserveSeed(null)}
          onSaved={() => {
            setReserveSeed(null);
            void changed("Horário reservado.");
          }}
        />
      )}
      {selectedReservation && (
        <ReservationDialog
          row={selectedReservation}
          hours={boot?.company}
          technicians={schedulingTechs}
          canCreate={
            can("create_appointments") &&
            !agendaLock.blocked(
              selectedReservation.starts_at,
              selectedReservation.ends_at,
            )
          }
          canReserve={
            can("reserve_slots") &&
            !agendaLock.blocked(
              selectedReservation.starts_at,
              selectedReservation.ends_at,
            )
          }
          onClose={() => setSelectedReservation(null)}
          onReleased={() => {
            setSelectedReservation(null);
            void changed("Reserva atualizada.");
          }}
          onBook={() => {
            const r = selectedReservation;
            setSelectedReservation(null);
            setForm({
              date: `${dateKey(new Date(r.starts_at))}T${time(r.starts_at)}:00`,
              tech: r.technician,
              reservation: r,
            });
          }}
        />
      )}
      {detail && !form && (
        <AppointmentDetail
          key={`${detail.id}-${detailTab}`}
          initialTab={detailTab}
          priorityEnabled={boot?.company.priority_enabled}
          blockFutureDayStarts={boot?.company.block_future_day_starts !== false}
          fleetEnabled={boot?.company.fleet_enabled}
          item={detail}
          user={
            (user.read_only || agendaLock.blocked(detail.starts_at, detail.ends_at))
              ? {
                  ...user,
                  capabilities: Object.fromEntries(
                    Object.entries(user.capabilities).map(([key, value]) => [
                      key,
                      value &&
                        [
                          "view_team",
                          "view_reports",
                          "fleet_view",
                          "mobile_view_clients",
                        ].includes(key),
                    ]),
                  ),
                }
              : user
          }
          vehicles={vehicles}
          onClose={() => setDetail(null)}
          onEdit={() => setForm({ item: detail })}
          onCopy={(all) => {
            setForm({ copy: { item: detail, all }, date });
            setDetail(null);
          }}
          onChanged={async (updated) => {
            setDetail(updated);
            await changed();
          }}
          onDeleted={async () => {
            setDetail(null);
            await changed("Atendimento cancelado e preservado no histórico.");
          }}
        />
      )}
      {suggestionNotice && (
        <Suspense fallback={null}>
          <DispatchSuggestionPanel key={suggestionNotice.id} note={suggestionNotice}
            onClose={() => setSuggestionNotice(null)}
            onOpen={can("view_appointments") ? (id) => {
              setSuggestionNotice(null);
              void openDetail(id);
            } : undefined} />
        </Suspense>
      )}
      <AgendaLockDialogs lock={agendaLock} />
      {profilePhotoOpen && (
        <ProfilePhoto
          user={user?.read_only?{...user,capabilities:Object.fromEntries(Object.keys(user.capabilities).map(key=>[key,canUse(user,key)]))}:user}
          onClose={() => setProfilePhotoOpen(false)}
          onSaved={(next) => {
            setUser(next);
            void loadBase();
          }}
        />
      )}
    </div>
  );
  return (
    <>
      {application}
      {bookingWorkspace}
    </>
  );
}

export function PageHeading({
  eyebrow,
  title,
  text,
  children,
}: {
  eyebrow: string;
  title: string;
  text: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{text}</p>
      </div>
      {children}
    </div>
  );
}

function Calendar({
  view,
  reducedColors,
  hasAppointmentFilters,
  monthExpansion,
  simplified,
  previewEnabled,
  date,
  start,
  appointments,
  technicians,
  canCreate,
  canMove,
  canReserve = false,
  isBlocked = () => false,
  blocks = emptyBlocks,
  onReserve,
  onReservation,
  onOpen,
  onAttachments,
  onCreate,
  onDay,
  onMove,
  onSwap,
  drafts = [],
  freshIds = [],
  onFreshDone,
  hours: workHours,
  hiddenExtraCount = 0,
  onRevealExtras,
  plannedPositions=false,
}: {
  plannedPositions?:boolean;
  view: string;
  reducedColors: boolean;
  hasAppointmentFilters: boolean;
  monthExpansion: ReturnType<typeof useMonthExpansion>;
  simplified: boolean;
  previewEnabled: boolean;
  date: string;
  start: string;
  appointments: Appointment[];
  technicians: Boot["directory"];
  canCreate: boolean;
  canMove: boolean;
  canReserve?: boolean;
  isBlocked?: (start: string, end?: string) => boolean;
  freshIds?: number[];
  onFreshDone?: (id: number) => void;
  blocks?: CalendarBlocks;
  onReserve?: (d: string, t: Boot["directory"][number]) => void;
  onReservation?: (r: Reservation) => void;
  onOpen: (a: Appointment) => void;
  onAttachments: (a: Appointment) => void;
  onCreate: (d: string, t?: number) => void;
  onDay: (d: string) => void;
  onMove: (a: Appointment, d: string, t?: number, freeEnd?:string) => void;
  onSwap: (a: Appointment, b: Appointment) => void;
  drafts?: BookingDraft[];
  hours?: {
    agenda_hours?: Company["agenda_hours"];
    week_start?: string | null;
    week_end?: string | null;
    saturday_start?: string | null;
    saturday_end?: string | null;
    sunday_start?: string | null;
    sunday_end?: string | null;
    allow_overlaps?: boolean;
  } | null;
  hiddenExtraCount?: number;
  onRevealExtras?: () => void;
}) {
  const renderInterval=(row:Appointment)=>displayInterval(row,plannedPositions);
  const monthRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const root=monthRef.current;if(view!=="month"||!root||!window.IntersectionObserver)return;
    const observer=new IntersectionObserver(entries=>entries.forEach(entry=>{(entry.target as HTMLElement).dataset.motionVisible=entry.isIntersecting?"true":"false";}),{rootMargin:"40px"});
    root.querySelectorAll(".appointment.has-schedule-shift").forEach(node=>observer.observe(node));
    return()=>observer.disconnect();
  },[view,appointments,monthExpansion]);
  const boardRef = useRef<HTMLDivElement>(null);
  const [boardWidth, setBoardWidth] = useState(0);
  const workPeriods=view==="day"?dayWorkPeriods(date,workHours):[];
  const opening=workPeriods[0]?.open.split(":").map(Number);
  const fallbackMinute=opening?opening[0]*60+opening[1]:0;
  const placements=new Map((view==="day"?appointments:[]).map(a=>[a.id,dayPlacement(date,renderInterval(a),fallbackMinute)]));
  const layoutInterval=(a:Appointment)=>placements.get(a.id)!;
  const hourRows = view==="day"?dayHourRows(date, workHours, [
    ...appointments.flatMap(a=>{const row=layoutInterval(a);return row?[row]:[];}),
    ...blocks.reservations,
  ]):[];
  const dayAbsences = absencesOnDay(blocks.absences, date);
  const dayHoliday = holidayOnDay(blocks.holidays, date);
  const dayBusy = appointments.some(
    (a) =>
      a.status !== "cancelled" &&
      dateKey(new Date(a.starts_at)) === date.slice(0, 10),
  );
  const [slotMenu, setSlotMenu] = useState<{
    x: number;
    y: number;
    date: string;
    tech: Boot["directory"][number];
  } | null>(null);
  const [clock, setClock] = useState(Date.now());
  useEffect(() => {
    const tick = setInterval(() => setClock(Date.now()), 30000);
    return () => clearInterval(tick);
  }, []);
  useEffect(() => {
    const close = () => setSlotMenu(null);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", key);
    };
  }, []);
  const reservationCard = (r: Reservation, sunday = false) => {
    const reservationStyle = {
      "--clock-color":
        r.technician_color ||
        technicians.find((t) => t.id === r.technician)?.color ||
        "var(--blue)",
    } as React.CSSProperties;
    const span = Math.max(
      1,
      Math.round((Date.parse(r.ends_at) - Date.parse(r.starts_at)) / 60000),
    );
    const elapsed = Math.max(
      0,
      Math.floor((clock - Date.parse(r.created_at)) / 60000),
    );
    const note = cardText(r.note || "Reservado");
    const detail = `${r.technician_name}${r.note ? ` · ${r.note}` : ""} · Reservado por ${r.creator_name}`;
    if (simplified || sunday) {
      return (
        <button
          type="button"
          className={`reservation-card simplified${sunday ? " sunday-event" : ""}`}
          style={reservationStyle}
          key={`reservation-${r.id}`}
          title={`${time(r.starts_at)}–${time(r.ends_at)} · ${detail}`}
          onClick={() => onReservation?.(r)}
        >
          <time className="event-start" dateTime={r.starts_at}>
            {time(r.starts_at)}
          </time>
          {sunday ? (
            <time dateTime={r.ends_at}>–{time(r.ends_at)}</time>
          ) : (
            <span className="event-middle">
              {view === "day" ? clipText(note) : note}
            </span>
          )}
          {view === "day" && (
            <time className="event-end" dateTime={r.ends_at}>
              {time(r.ends_at)}
            </time>
          )}
        </button>
      );
    }
    return (
      <button
        type="button"
        className="reservation-card"
        style={reservationStyle}
        key={`reservation-${r.id}`}
        title={detail}
        onClick={() => onReservation?.(r)}
      >
        <strong>
          {time(r.starts_at)}–{time(r.ends_at)} · {durationLabel(span)} ·{" "}
          {elapsed} min reservado
        </strong>
        <small>{detail}</small>
      </button>
    );
  };
  useLayoutEffect(() => {
    const node = boardRef.current;
    if (!node) return;
    const apply = (width: number) =>
      setBoardWidth((current) => (current === width ? current : width));
    apply(node.clientWidth);
    const observer = new ResizeObserver(([entry]) => {
      apply(Math.round(entry.contentRect.width));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [view, technicians.length, hourRows.length]);
  const days = Array.from({ length: view === "month" ? 42 : 7 }, (_, i) => {
    const d = new Date(start + "T12:00:00");
    d.setDate(d.getDate() + i);
    return dateKey(d);
  });
  const today = dateKey(new Date());
  function drop(e: React.DragEvent, d: string, t?: number, freeEnd?:string) {
    e.preventDefault();
    const id = Number(e.dataTransfer.getData("text/plain"));
    const item = appointments.find((a) => a.id === id);
    if (
      canMove &&
      item &&
      !isBlocked(item.starts_at, item.ends_at) &&
      !isBlocked(d.includes("T") ? d : `${d}T00:00:00`)
    )
      onMove(item, d, t, freeEnd);
  }
  const card = (
    a: Appointment,
    compact = false,
    sunday = false,
    onPreviewHover?: (active: boolean) => void,
  ) => {
    const shown = renderInterval(a);
    const difference=shiftedEndpoints(a);
    const dot =
      agendaStatusDot(a) ||
      (view === "day" ? "" : a.status === "cancelled" ? "red" : "blue");
    const endMarkers = view === "day" && (a.attachment_count > 0 || a.has_charge) ? (
      <span className="event-end-markers">
        {a.attachment_count > 0 && (
          <span title={`Anexos: ${a.attachment_count}`}><Paperclip size={12} aria-label="Tem anexos" /></span>
        )}
        {a.has_charge && (
          <span className="charge-marker" title="Atendimento com valor cobrado">
            <DollarSign size={12} aria-label="Tem valor cobrado" />
          </span>
        )}
      </span>
    ) : null;
    const swapDrop = (event: React.DragEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const source = appointments.find(
        (row) => row.id === Number(event.dataTransfer.getData("text/plain")),
      );
      if (canMove && source && source.id !== a.id && a.status === "scheduled")
        onSwap(source, a);
    };
    if (sunday)
      return (
        <AppointmentPreview
          key={`appointment-${a.id}`}
          appointment={a}
          loadOnDemand
          enabled={previewEnabled}
          onPreviewHover={onPreviewHover}
        >
          {(descriptionId) => (
            <article
              className={`appointment sunday-event${hasScheduleShift(a) ? " has-schedule-shift" : ""} status-${a.status} execution-${a.execution_mode || "legacy"}${isShared(a) ? " is-shared" : ""}${isAppointmentOverdue(a) ? " is-overdue" : ""}${freshIds.includes(a.id) ? " is-fresh" : ""}`}
              draggable={
                canMove &&
                !isBlocked(a.starts_at, a.ends_at) &&
                a.status === "scheduled"
              }
              onDragStart={(event) =>
                event.dataTransfer.setData("text/plain", String(a.id))
              }
              onDragOver={(event) => {
                if (canMove && a.status === "scheduled") event.preventDefault();
              }}
              onDrop={swapDrop}
              onAnimationEnd={(event) => {
                const name = String(event.animationName);
                /* Remove class only after fade (or reduced-motion pulse) hits opacity 0 */
                if (
                  !name.includes("agenda-fresh-fade") &&
                  !name.includes("agenda-fresh-pulse")
                )
                  return;
                onFreshDone?.(a.id);
              }}
              style={
                { "--tech-color": a.technician_color } as React.CSSProperties
              }
            >
              <button
                type="button"
                className="event-open"
                aria-label={`Abrir atendimento #${a.identifier || a.id}: ${a.client_name}`}
                aria-describedby={descriptionId}
                onClick={() => onOpen(a)}
              />
              <time className={difference.start?"time-shift":undefined} dateTime={shown.starts_at}>{time(shown.starts_at)}</time>
              <time className={difference.end?"time-shift":undefined} dateTime={shown.ends_at}>–{time(shown.ends_at)}</time>
            </article>
          )}
        </AppointmentPreview>
      );
    return (
      <AppointmentPreview
        key={`appointment-${a.id}`}
        appointment={a}
        loadOnDemand
        enabled={previewEnabled}
        onPreviewHover={onPreviewHover}
      >
        {(descriptionId) => (
          <article
            key={a.id}
            draggable={
              canMove &&
              !isBlocked(a.starts_at, a.ends_at) &&
              a.status === "scheduled"
            }
            onDragStart={(e) =>
              e.dataTransfer.setData("text/plain", String(a.id))
            }
            onDragOver={(e) => {
              if (canMove && a.status === "scheduled") e.preventDefault();
            }}
            onDrop={swapDrop}
            onAnimationEnd={(event) => {
              const name = String(event.animationName);
              if (
                !name.includes("agenda-fresh-fade") &&
                !name.includes("agenda-fresh-pulse")
              )
                return;
              onFreshDone?.(a.id);
            }}
            className={`appointment${hasScheduleShift(a) ? " has-schedule-shift" : ""} status-${a.status} execution-${a.execution_mode || "legacy"} ${isShared(a) ? "is-shared" : ""} ${isAppointmentOverdue(a) ? "is-overdue" : ""} ${new Date(shown.starts_at).getMinutes() ? "off-hour-event" : ""} ${compact ? "compact-event" : ""} ${simplified ? "simplified-event" : ""}${freshIds.includes(a.id) ? " is-fresh" : ""}`}
            title={
              isShared(a)
                ? `${a.execution_mode === "joint" ? "Execução em conjunto" : "Agendado para a equipe"}: ${a.technician_name}${(a.partner_names || []).length ? `, ${a.partner_names!.join(", ")}` : ""}`
                : undefined
            }
            style={
              {
                "--tech-color": a.technician_color,
                ...(a.technician_color?.trim()
                  ? { "--clock-color": a.technician_color.trim() }
                  : {}),
              } as React.CSSProperties
            }
          >
            <button
              type="button"
              className="event-open"
              aria-label={`Abrir atendimento #${a.identifier || a.id}: ${a.client_name}`}
              aria-describedby={descriptionId}
              onClick={() => onOpen(a)}
            />
            <div className="event-content">
              {!simplified && (
                <div className="event-time">
                  <strong>
                    <span className={`event-clock${difference.start?" time-shift":""}`} title={difference.start?`Agendado: ${dateTime(a.starts_at)} · Início real: ${dateTime(a.work_started_at!)}`:undefined}>
                      {canCreate &&
                      !isBlocked(shown.starts_at, shown.ends_at) ? (
                        <SlotTime
                          inline
                          time={time(shown.starts_at)}
                          technician={a.technician_name}
                          onSchedule={() =>
                            onCreate(
                              `${dateKey(new Date(shown.starts_at))}T${time(shown.starts_at)}:00`,
                              a.technician,
                            )
                          }
                        />
                      ) : (
                        time(shown.starts_at)
                      )}
                    </span>
                    {(!compact || endMarkers) && (
                      <>
                        {endMarkers} — <span className={difference.end ? "time-shift" : undefined}>{time(shown.ends_at)}</span>
                        {!compact && ` · ${Math.round((Date.parse(shown.ends_at) - Date.parse(shown.starts_at)) / 60000)} min`}
                      </>
                    )}
                  </strong>
                </div>
              )}
              {!simplified && a.work_started_at && (
                <small className="event-real-time">
                  (Real {time(a.work_started_at)} –{" "}
                  {a.completed_at ? time(a.completed_at) : "em andamento"} ·{" "}
                  {a.service_minutes ?? 0} min)
                </small>
              )}
              <div className="client-name-line">
                {simplified && (
                  <time className="event-start" dateTime={shown.starts_at}>
                    <span className={`event-clock${difference.start?" time-shift":""}`} title={difference.start?`Agendado: ${dateTime(a.starts_at)} · Início real: ${dateTime(a.work_started_at!)}`:undefined}>
                      {canCreate &&
                      !isBlocked(shown.starts_at, shown.ends_at) ? (
                        <SlotTime
                          inline
                          time={time(shown.starts_at)}
                          technician={a.technician_name}
                          onSchedule={() =>
                            onCreate(
                              `${dateKey(new Date(shown.starts_at))}T${time(shown.starts_at)}:00`,
                              a.technician,
                            )
                          }
                        />
                      ) : (
                        time(shown.starts_at)
                      )}
                    </span>
                    {dot ? (
                      <span
                        className={`event-status-dot legend-dot ${dot}`}
                        aria-hidden="true"
                      />
                    ) : (
                      <span className="event-dash" aria-hidden="true">
                        –
                      </span>
                    )}
                    <QuotaBadge quota={a.quota} />
                  </time>
                )}
                <span className="event-middle">
                  <SyncIndicator item={a} />
                  {a.execution_mode && a.execution_mode !== "legacy" && (
                    <span
                      className="execution-label"
                      title={
                        a.execution_mode === "joint"
                          ? "Execução em conjunto: preenchimento e conclusão compartilhados"
                          : "Execução individual: assinatura e conclusão independentes"
                      }
                    >
                      {a.execution_mode === "joint" ? "Conjunto" : "Individual"}
                    </span>
                  )}
                  {view === "day" && (
                    <BusinessHoursBadge
                      enabled={a.client_business_hours_enabled}
                      hours={a.client_business_hours}
                      onCallDays={a.client_business_on_call_days}
                      note={a.client_business_hours_note}
                    />
                  )}
                  <strong
                    className="event-client"
                    title={`${a.client_code ? `${a.client_code} · ` : ""}${a.client_name}`}
                  >
                    {view !== "day"
                      ? cardText(a.client_name)
                      : simplified
                        ? agendaClientLabel(
                            a.client_code,
                            a.client_name,
                            view === "day",
                          )
                        : cardText(
                            `${a.client_code ? `${a.client_code} · ` : ""}${a.client_name}`,
                          )}
                  </strong>
                </span>
                {simplified && view === "day" && (
                  <time className="event-end" dateTime={shown.ends_at}>
                    {endMarkers}
                    <span className="event-dash" aria-hidden="true">
                      –
                    </span>
                    <span className={`event-clock${difference.end?" time-shift":""}`} title={difference.end?`Término agendado: ${dateTime(a.ends_at)} · Término real: ${dateTime(a.completed_at!)}`:undefined}>{time(shown.ends_at)}</span>
                  </time>
                )}
              </div>
              {!simplified && !compact && (
                <>
                  <span className="event-service">{a.service_name}</span>

                  <small className="event-creator">
                    Agendado por {a.creator_name}
                  </small>
                </>
              )}
              {!simplified && (
                <span
                  className="event-address"
                  title={a.client_address || "Endereço não informado"}
                >
                  {cardText(a.client_address || "Endereço não informado")}
                </span>
              )}
            </div>
            {!simplified && (
              <div className="event-bottom">
                <span>
                  <i style={{ background: a.technician_color }} />
                  {a.technician_name.split(" ")[0]}
                  {a.technician_is_extra ? " (extra)" : ""} ·{" "}
                  {statusLabels[a.status] || a.status}
                  {!!a.pending_attachment_count &&
                    ` · ${a.pending_attachment_count} anexo(s) pendente(s)`}
                  {!!a.sync_issues?.length && " · sincronização pendente"}
                  {a.status === "completed" && a.completed_at
                    ? " às " + time(a.completed_at)
                    : isAppointmentOverdue(a)
                      ? " · atraso " +
                        Math.ceil(
                          (Date.now() - new Date(shown.starts_at).getTime()) /
                            60000,
                        ) +
                        " min"
                      : ""}
                </span>
                {a.vehicle && (
                  <span
                    className="event-vehicle"
                    title={a.vehicle_name}
                    aria-label={a.vehicle_name}
                    tabIndex={0}
                  >
                    <Car size={15} />
                  </span>
                )}
                {a.attachment_count > 0 && (
                  <button
                    type="button"
                    className="event-attachment"
                    title={`Visualizar anexos (${a.attachment_count})`}
                    aria-label={`Visualizar anexos de ${a.client_name}`}
                    onClick={() => onAttachments(a)}
                    onDragStart={(e) => e.preventDefault()}
                  >
                    <Paperclip size={15} />
                    <span>{a.attachment_count}</span>
                  </button>
                )}
                {!compact && (
                  <span>#{a.identifier || String(a.id).padStart(5, "0")}</span>
                )}
              </div>
            )}
          </article>
        )}
      </AppointmentPreview>
    );
  };
  const agendaDays = entriesByDay(
    appointments,
    hasAppointmentFilters ? [] : blocks.reservations,
    renderInterval,
  );
  const visibleDays = hasAppointmentFilters
    ? days.filter((day) => agendaDays.get(day)?.length &&
        (view !== "month" || day.slice(0, 7) === date.slice(0, 7)))
    : days;
  if (hasAppointmentFilters &&
      (view === "day" ? technicians.length === 0 : visibleDays.length === 0)) {
    return <Empty title="Nenhum atendimento corresponde aos filtros" />;
  }
  if (view === "month")
    return (
      <div className={`month-grid${hasAppointmentFilters ? " has-filtered-days" : ""}`} ref={monthRef}>
        {!hasAppointmentFilters && ["SEG", "TER", "QUA", "QUI", "SEX", "SÁB", "DOM"].map((d, index) => (
          <div
            className={`month-weekday${index === 5 ? " is-sat" : index === 6 ? " is-sun" : ""}`}
            key={d}
          >
            {d}
          </div>
        ))}
        {visibleDays.map((d) => {
          const list = agendaDays.get(d) || [];
          const expanded = monthExpansion.expanded(d);
          const sunday = !hasAppointmentFilters && weekendMark(d) === "is-sun";
          return (
            <div
              key={d}
              className={`month-cell ${weekendMark(d)} ${d === today ? "is-today" : ""} ${d.slice(5, 7) !== date.slice(5, 7) ? "other-month" : ""}`}
              onDragOver={(e) => canMove && e.preventDefault()}
              onDrop={(e) => drop(e, d)}
            >
              <header>
                <button onClick={() => onDay(d)}>
                  {hasAppointmentFilters
                    ? new Date(`${d}T12:00:00`).toLocaleDateString("pt-BR", {
                        weekday: "short", day: "2-digit", month: "2-digit",
                      })
                    : Number(d.slice(-2))}
                </button>
                {canCreate && !isBlocked(`${d}T00:00:00`) && (
                  <button
                    aria-label={`Agendar ${d}`}
                    onClick={() => onCreate(d)}
                  >
                    <Plus size={14} />
                  </button>
                )}
              </header>
              {list
                .slice(0, expanded ? undefined : 5)
                .map((entry) =>
                  entry.kind === "appointment"
                    ? card(entry.value, true, sunday)
                    : reservationCard(entry.value, sunday),
                )}
              {list.length > 5 && (
                <CalendarOverflow
                  key={d}
                  day={d}
                  entries={list}
                  hiddenCount={list.length - 5}
                  reducedColors={reducedColors}
                  expanded={expanded}
                  onToggle={() => monthExpansion.toggleDay(d)}
                  renderEntry={(entry, previewHover) =>
                    entry.kind === "appointment"
                      ? card(entry.value, true, false, previewHover)
                      : reservationCard(entry.value)
                  }
                />
              )}
            </div>
          );
        })}
      </div>
    );
  if (view === "week")
    return (
      <div className="week-scroll">
        <div className={`week-grid${hasAppointmentFilters ? " has-filtered-days" : ""}`}
          style={hasAppointmentFilters ? { "--filtered-day-count": visibleDays.length } as React.CSSProperties : undefined}>
          {visibleDays.map((d) => {
            const list = agendaDays.get(d) || [];
            const sunday = !hasAppointmentFilters && weekendMark(d) === "is-sun";
            const count = list.filter(
              (entry) => entry.kind === "appointment",
            ).length;
            const reservations = list.length - count;
            return (
              <section
                key={d}
                className={`week-day ${weekendMark(d)} ${d === today ? "is-today" : ""}`}
                onDragOver={(e) => canMove && e.preventDefault()}
                onDrop={(e) => drop(e, d)}
              >
                <header>
                  <button onClick={() => onDay(d)}>
                    <span>
                      {new Date(d + "T12:00:00")
                        .toLocaleDateString("pt-BR", { weekday: "short" })
                        .replace(".", "")}
                    </span>
                    <strong>{Number(d.slice(-2))}</strong>
                  </button>
                  <small
                    title={`${count} atendimentos${reservations ? ` · ${reservations} reservas` : ""}`}
                  >
                    {sunday
                      ? count + reservations
                      : `${count} atendimentos${reservations ? ` · ${reservations} reservas` : ""}`}
                  </small>
                </header>
                <div className="week-events">
                  {list.map((entry) =>
                    entry.kind === "appointment"
                      ? card(entry.value, false, sunday)
                      : reservationCard(entry.value, sunday),
                  )}
                  {!sunday && !list.length && (
                    <div className="free-day">
                      <span>Agenda livre</span>
                    </div>
                  )}
                  {canCreate && !isBlocked(`${d}T00:00:00`) && (
                    <button
                      className="add-slot"
                      aria-label={`Agendar ${d}`}
                      onClick={() => onCreate(d)}
                    >
                      <Plus size={16} /> {!sunday && "Agendar"}
                    </button>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    );
  if (!technicians.length) return <Empty title="Nenhum técnico encontrado" />;
  const base = new Date(date + "T00:00:00").getTime();
  const minuteAt = (value: string, release = false) =>
    Math.max(
      0,
      Math.min(
        1440,
        (release ? Math.ceil : Math.floor)(
          (new Date(value).getTime() - base) / 60000,
        ),
      ),
    );
  const times = hourRows.map((row) => row.hour * 60);
  if (dayHoliday && !dayBusy) {
    return (
      <p className="holiday-banner" role="status">
        <strong className="holiday-glow">Feriado · {dayHoliday.name}</strong>
        <span className="muted"> · sem expediente</span>
      </p>
    );
  }
  if (!times.length)
    return hiddenExtraCount ? (
      <div className="empty">
        <h3>
          {hiddenExtraCount}{" "}
          {hiddenExtraCount === 1
            ? "atendimento de técnico extra oculto"
            : "atendimentos de técnicos extras ocultos"}{" "}
          neste dia.
        </h3>
        <button
          type="button"
          className="button secondary"
          onClick={onRevealExtras}
        >
          Mostrar atendimentos de técnicos extras
        </button>
      </div>
    ) : (
      <SundayQuiet
        date={date}
        items={[...appointments, ...blocks.reservations]}
      />
    );
  const label = (m: number) =>
    `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const columns = dayColumnCount(boardWidth, technicians.length);
  const stacked = columns === 1 && technicians.length > 1;
  const techRows = stacked ? [technicians] : splitRows(technicians, columns);
  return (
    <>
      <div ref={boardRef} className="day-board">
        {techRows.map((row) => (
          <div
            key={row[0].id}
            className={`day-row${stacked ? " stacked" : ""}`}
            style={
              {
                "--tech-count": row.length,
                "--row-count": times.length + 1,
              } as React.CSSProperties
            }
          >
            {row.map((t) => (
              <section
                className={`technician-day${t.is_extra_technician ? " extra-technician" : ""}`}
                key={t.id}
              >
                <header className="schedule-tech-head">
                  <Avatar
                    name={t.name}
                    color={t.color}
                    image={t.avatar_thumb_url}
                    preview={t.avatar_url}
                    small
                  />
                  <strong>{t.name}</strong>
                  <small>
                    {t.is_extra_technician
                      ? "Técnico extra"
                      : specialties[t.specialty]}
                  </small>
                </header>
                {slotSpans(
                  hourRows,
                  appointments
                    .filter((a) => assignedTo(a, t.id) && layoutInterval(a))
                    .map((a) => ({
                      start: minuteAt(layoutInterval(a).starts_at),
                      end: minuteAt(layoutInterval(a).ends_at, true),
                      blocks: a.status !== "cancelled",
                    }))
                    .concat(
                      blocks.reservations
                        .filter((r) => r.technician === t.id)
                        .map((r) => ({
                          start: minuteAt(r.starts_at),
                          end: minuteAt(r.ends_at, true),
                          blocks: true,
                        })),
                    )
                    .concat(
                      dayAbsences
                        .filter((a) => a.technician === t.id)
                        .map((a) => ({
                          start: Math.max(
                            (hourRows[0]?.hour || 0) * 60,
                            minuteAt(a.starts_at),
                          ),
                          end: minuteAt(a.ends_at, true),
                          blocks: true,
                        })),
                    ),
                ).map((cell) => {
                  const row = hourRows.find((item) => item.hour === cell.hour)!;
                  const m = row.hour * 60;
                  const jobs = appointments.filter((a) => assignedTo(a, t.id) && layoutInterval(a));
                  const starts = jobs
                    .filter(
                      (a) =>
                        minuteAt(layoutInterval(a).starts_at) >= m &&
                        minuteAt(layoutInterval(a).starts_at) <
                          (hourRows[hourRows.indexOf(row) + cell.span]?.hour ??
                            24) *
                            60,
                    )
                    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
                  const occupied = jobs.find(
                    (a) =>
                      !["completed", "cancelled"].includes(a.status) &&
                      minuteAt(a.starts_at) < m &&
                      minuteAt(a.occupied_until || a.ends_at, true) > m,
                  );
                  const target = `${date}T${label(m)}:00`;
                  const point = new Date(target),
                    until = new Date(point.getTime() + 3600000);
                  const slotReservations = blocks.reservations.filter(
                    (r) =>
                      r.technician === t.id &&
                      minuteAt(r.starts_at) >= m &&
                      minuteAt(r.starts_at) <
                        (hourRows[hourRows.indexOf(row) + cell.span]?.hour ??
                          24) *
                          60,
                  );
                  const overlaps = overlappingIds([
                    ...starts.map((a) => ({
                      id: `job-${a.id}`,
                      start: +new Date(renderInterval(a).starts_at),
                      end: +new Date(renderInterval(a).ends_at),
                      blocking: a.status !== "cancelled",
                    })),
                    ...slotReservations.map((r) => ({
                      id: `hold-${r.id}`,
                      start: +new Date(r.starts_at),
                      end: +new Date(r.ends_at),
                      blocking: true,
                    })),
                  ]);
                  const slotAbsences = dayAbsences.filter(
                    (a) =>
                      a.technician === t.id &&
                      intersects(
                        a,
                        point,
                        new Date(point.getTime() + cell.span * 3600000),
                      ) &&
                      Math.max(
                        (hourRows[0]?.hour || 0) * 60,
                        minuteAt(a.starts_at),
                      ) >= m &&
                      Math.max(
                        (hourRows[0]?.hour || 0) * 60,
                        minuteAt(a.starts_at),
                      ) <
                        m + 60,
                  );
                  // Completed jobs retain their cards; propose only the still-free minutes.
                  const completedUntil = jobs
                    .filter(
                      (a) =>
                        a.status === "completed" && !layoutInterval(a).crossesDay &&
                        minuteAt(layoutInterval(a).starts_at) < m + 60 &&
                        minuteAt(layoutInterval(a).ends_at, true) > m,
                    )
                    .reduce(
                      (end, a) =>
                        Math.max(
                          end,
                          Math.ceil(minuteAt(layoutInterval(a).ends_at, true)),
                        ),
                      m,
                    );
                  const workWindow=workRowWindow(workPeriods,m);
                  const available=workRowWindow(workPeriods,workHours?.allow_overlaps?m:completedUntil,m+60);
                  const freeMinute=available?.start??m;
                  const hasBusinessHour=!!workWindow;
                  const allowedTarget=workWindow?`${date}T${label(workWindow.start)}:00`:target;
                  const freeTarget = `${date}T${label(freeMinute)}:00`;
                  const lastHour =
                    hourRows[hourRows.indexOf(row) + cell.span - 1].hour * 60;
                  const tailMinute = Math.ceil(
                    Math.max(
                      m,
                      ...starts
                        .filter((a) => a.status !== "cancelled")
                        .map((a) => minuteAt(layoutInterval(a).ends_at, true)),
                      ...slotReservations.map((r) => minuteAt(r.ends_at, true)),
                    ),
                  );
                  const tailTarget = `${date}T${label(tailMinute)}:00`;
                  const tailWindow = workRowWindow(workPeriods, tailMinute, lastHour + 60);
                  const freeTail =
                    (canCreate || canMove) &&
                    starts.some((a) => a.status === "completed") &&
                    !starts.some(a=>layoutInterval(a).crossesDay) &&
                    !slotAbsences.length &&
                    !!tailWindow &&
                    tailMinute >= lastHour &&
                    tailMinute < lastHour + 60 &&
                    !isBlocked(tailTarget);
                  const canSchedule =
                    canCreate && !!available &&
                    !isBlocked(target) &&
                    !slotAbsences.length &&
                    (workHours?.allow_overlaps ||
                      (freeMinute < m + 60 &&
                        !occupied &&
                        !slotReservations.length &&
                        !starts.some(
                          (a) => !["completed", "cancelled"].includes(a.status),
                        )));
                  return (
                    <div
                      key={m}
                      className={`schedule-cell${cell.span > 1 ? " span-rows" : ""}${row.breakBefore ? " split-before" : ""}${m % 60 ? " off-hour-cell" : ""}${starts.length || slotReservations.length ? " has-events" : ""}${overlaps.size ? " has-overlap" : ""}${!starts.length && !occupied && !slotReservations.length ? " empty-slot" : ""}`}
                      style={
                        cell.span > 1
                          ? ({
                              "--slot-span": cell.span,
                            } as React.CSSProperties)
                          : undefined
                      }
                      data-slot-hour={label(m)}
                      data-outside-work={!hasBusinessHour || undefined}
                      onContextMenu={(e) => {
                        if (!hasBusinessHour || !canReserve || !onReserve || isBlocked(target))
                          return;
                        e.preventDefault();
                        setSlotMenu({
                          x: Math.min(e.clientX, innerWidth - 230),
                          y: Math.min(e.clientY, innerHeight - 52),
                          date: allowedTarget,
                          tech: t,
                        });
                      }}
                      onDragOver={(e) => canMove && (hasBusinessHour || starts.length || slotReservations.length) && e.preventDefault()}
                      onDrop={(e) => {
                        e.stopPropagation();
                        if(hasBusinessHour||starts.length||slotReservations.length){
                          const freeDrop=!!available&&!occupied&&!slotReservations.length&&!starts.length&&!slotAbsences.length;
                          const end=freeTail?`${date}T${label(tailWindow!.end)}:00`:freeDrop?`${date}T${label(available!.end)}:00`:undefined;
                          drop(e,freeTail?tailTarget:freeDrop?freeTarget:allowedTarget,t.id,end);
                        }
                      }}
                    >
                      <div
                        className={`schedule-slot-head${simplified && (starts.length || slotReservations.length) ? " compact-slot-actions" : ""}`}
                      >
                        {!starts.length &&
                        !slotReservations.length &&
                        canSchedule ? (
                          <SlotTime
                            time={label(freeMinute)}
                            endTime={label(available!.end)}
                            technician={t.name}
                            onSchedule={() => onCreate(freeTarget, t.id)}
                          />
                        ) : (
                          hasBusinessHour && (!simplified ||
                            (!starts.length && !slotReservations.length)) && (
                            !starts.length && !slotReservations.length && !occupied && !slotAbsences.length && available ? (
                              <FreeSlotLabel start={label(available.start)} end={label(available.end)} />
                            ) : <span>{label(workWindow!.start)}</span>
                          )
                        )}
                        {drafts
                          .filter(
                            (row) =>
                              row.technician === t.id &&
                              new Date(row.starts_at).getTime() <
                                base + (m + 60) * 60000 &&
                              new Date(row.ends_at).getTime() >
                                base + m * 60000,
                          )
                          .map((row) => (
                            <small
                              key={row.token}
                              className="draft-presence"
                              title={`${row.name} está agendando ${time(row.starts_at)}–${time(row.ends_at)}`}
                            >
                              ✎ {row.name}
                            </small>
                          ))}
                      </div>
                      {[
                        ...starts.map((a) => ({
                          at: renderInterval(a).starts_at,
                          id: `job-${a.id}`,
                          compact:layoutInterval(a).crossesDay,
                          element: card(a),
                        })),
                        ...slotReservations.map((r) => ({
                          at: r.starts_at,
                          id: `hold-${r.id}`,
                          compact:false,
                          element: reservationCard(r),
                        })),
                      ]
                        .sort(
                          (a, b) =>
                            Date.parse(a.at) - Date.parse(b.at) ||
                            a.id.localeCompare(b.id),
                        )
                        .map((entry) => (
                          <div
                            key={entry.id}
                            className={`schedule-event${entry.compact?" is-multiday":""}${overlaps.has(entry.id) ? " overlaps-event" : ""}`}
                          >
                            {entry.element}
                          </div>
                        ))}
                      {slotAbsences.map((a) => (
                        <div className="absence-slot" key={`absence-${a.id}`}>
                          <AbsenceLabel row={blocks.absences.find(original => original.id === a.id) || a} />
                        </div>
                      ))}
                      {freeTail && (
                        <div className="free-tail" onDragOver={e=>{if(canMove)e.preventDefault();}} onDrop={e=>{e.stopPropagation();if(canMove)drop(e,tailTarget,t.id,`${date}T${label(tailWindow!.end)}:00`);}}>
                          {canCreate?<SlotTime
                            time={label(tailMinute)}
                            endTime={label(tailWindow!.end)}
                            technician={t.name}
                            onSchedule={() => onCreate(tailTarget, t.id)}
                          />:<FreeSlotLabel start={label(tailMinute)} end={label(tailWindow!.end)}/>}
                        </div>
                      )}
                      {!starts.length && occupied && (
                        <button
                          className="occupied-slot"
                          onClick={() => onOpen(occupied)}
                        >
                          Ocupado · {occupied.client_name} até{" "}
                          {time(occupied.occupied_until || occupied.ends_at)}
                        </button>
                      )}
                    </div>
                  );
                })}
              </section>
            ))}
          </div>
        ))}
      </div>
      {slotMenu && (
        <div
          className="slot-context-menu"
          role="menu"
          style={{
            left: Math.max(8, slotMenu.x),
            top: Math.max(8, slotMenu.y),
          }}
        >
          <button
            role="menuitem"
            className="button secondary compact"
            onClick={() => {
              onReserve?.(slotMenu.date, slotMenu.tech);
              setSlotMenu(null);
            }}
          >
            Reservar este horário
          </button>
        </div>
      )}
    </>
  );
}
