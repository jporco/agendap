import assert from "node:assert/strict";
import {
  contractFilterOptions,
  contractLabel,
  matchesContract,
} from "../clientContractFilter.ts";

assert.equal(contractLabel("prestacao"), "Prestação");
assert.equal(contractLabel("impressoras"), "Impressoras");
assert.equal(contractLabel("equipamentos"), "Equipamentos");
assert.equal(contractLabel("computadores"), "Computadores");
assert.equal(contractLabel("Prestação de serviços"), "Prestação de serviços");

const options = contractFilterOptions(
  ["equipamentos", "prestacao", "impressoras", "prestacao", "computadores"],
  true,
);
assert.deepEqual(
  options.map((option) => option.label),
  ["Prestação", "Impressoras", "Computadores", "Equipamentos", "Sem contrato"],
);
assert.deepEqual(
  contractFilterOptions(["impressoras", "prestacao"], false).map((o) => o.value),
  ["prestacao", "impressoras"],
);
assert.deepEqual(contractFilterOptions([], true), [
  { value: "none", label: "Sem contrato" },
]);
assert.deepEqual(
  contractFilterOptions(["Manutenção", "Acesso remoto"], false).map((o) => o.label),
  ["Acesso remoto", "Manutenção"],
);

assert.equal(matchesContract(["prestacao", "impressoras"], "prestacao"), true);
assert.equal(matchesContract(["prestacao", "impressoras"], "impressoras"), true);
assert.equal(matchesContract(["prestacao"], "impressoras"), false);
assert.equal(matchesContract([], "none"), true);
assert.equal(matchesContract(undefined, "none"), true);
assert.equal(matchesContract(["prestacao"], "none"), false);
assert.equal(matchesContract(["prestacao"], ""), true);
assert.equal(matchesContract(["equipamentos"], "computadores"), false);
