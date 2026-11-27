import assert from "node:assert/strict";
import { agendaClientLabel, clipText } from "../cardText.ts";

const name = "LMP SERVIÇOS DE INFORMÁTICA LTDA";

assert.equal(clipText(name), "LMP SERVIÇOS DE INFO...");
assert.equal(
  agendaClientLabel("041197", name, true),
  "041197 · LMP SERVIÇOS DE INFO...",
);
assert.equal(
  agendaClientLabel("041197", name, false),
  `041197 · ${name}`,
);
assert.equal(agendaClientLabel("", "LMP", true), "LMP");
assert.equal(agendaClientLabel("", "  LMP   serviços  ", false), "LMP serviços");

console.log("cardText: ok");
