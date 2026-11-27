import type { Client, ClientAddress } from "./types";

export function serviceAddressOptions(client?: Client | null): ClientAddress[] {
  if (!client) return [];
  if (client.service_addresses?.length) return client.service_addresses;
  const primary = (client.data?.address || "").trim();
  const extras = (client.extra_addresses || []).filter((row) =>
    (row.address || "").trim(),
  );
  return [
    ...(primary
      ? [
          {
            id: "primary",
            label: "Principal",
            address: primary,
            source: "primary" as const,
          },
        ]
      : []),
    ...extras.map((row) => ({
      ...row,
      source: "local" as const,
      label: row.label || "Adicional",
    })),
  ];
}

export function defaultServiceAddress(
  client?: Client | null,
  current = "",
): string {
  const options = serviceAddressOptions(client);
  if (!options.length) return "";
  if (current && options.some((row) => row.address === current)) return current;
  return options.length === 1 ? options[0].address : "";
}
