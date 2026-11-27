export type ArchiveMeta = {
  total: number;
  sources: number;
  pages: number;
  first: string | null;
  last: string | null;
  technicians: string[];
  statuses: string[];
  current_first: string | null;
};
export const archiveDate = (value: string) =>
  value.length === 10
    ? value.split("-").reverse().join("/")
    : new Intl.DateTimeFormat("pt-BR", {
        timeZone: "America/Sao_Paulo",
      }).format(new Date(value));
export const archiveLabel = (meta: ArchiveMeta | null) =>
  meta?.first && meta?.last
    ? `Sistema antigo (${archiveDate(meta.first)} – ${archiveDate(meta.last)})`
    : "Sistema antigo";
