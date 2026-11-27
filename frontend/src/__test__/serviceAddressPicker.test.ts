import assert from "node:assert/strict";
import { test } from "node:test";
import {
  defaultServiceAddress,
  serviceAddressOptions,
} from "../serviceAddressOptions.ts";
import type { Client } from "../types.ts";

const base = (partial: Partial<Client> & { data: Client["data"] }): Client => ({
  id: 1,
  external_id: null,
  code: "",
  external_types: [],
  group_name: "",
  source_data: {},
  local_data: {},
  differences: {},
  match_status: "unlinked",
  contracts: [],
  version: 1,
  active: true,
  last_synced_at: null,
  deleted_at: null,
  ...partial,
});

test("multiple addresses require explicit choice", () => {
  const row = base({
    data: {
      name: "A",
      document: "",
      email: "",
      phone: "",
      address: "Rua 1",
      contact: "",
    },
    service_addresses: [
      { id: "primary", label: "Principal", address: "Rua 1" },
      { id: "x", label: "Obra", address: "Rua 2" },
    ],
  });
  assert.equal(serviceAddressOptions(row).length, 2);
  assert.equal(defaultServiceAddress(row), "");
});

test("single address is preselected", () => {
  const row = base({
    data: {
      name: "A",
      document: "",
      email: "",
      phone: "",
      address: "Única",
      contact: "",
    },
    extra_addresses: [],
  });
  assert.equal(serviceAddressOptions(row).length, 1);
  assert.equal(defaultServiceAddress(row), "Única");
});
