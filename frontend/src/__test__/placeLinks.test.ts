import assert from "node:assert/strict";
import { mapsUrl, phoneActions } from "../placeLinks.ts";

const maps = mapsUrl("Av presidente vargas 50 - sala 102");
assert.ok(maps.startsWith("https://www.google.com/maps/search/?api=1&query="));
assert.ok(maps.includes("Av%20presidente%20vargas%2050"));
assert.equal(mapsUrl("   "), "");

const mobile = phoneActions("(48) 99999-1234");
assert.deepEqual(
  mobile.map((item) => item.label),
  ["WhatsApp", "Telefone"],
);
assert.equal(mobile[0].href, "https://wa.me/5548999991234");
assert.equal(mobile[0].external, true);
assert.equal(mobile[1].href, "tel:+5548999991234");

const landline = phoneActions("(48) 3333-1234");
assert.deepEqual(
  landline.map((item) => item.label),
  ["Telefone"],
);
assert.equal(landline[0].href, "tel:+554833331234");

const service = phoneActions("0800 123 4567");
assert.equal(service.length, 1);
assert.equal(service[0].label, "Telefone");
assert.equal(service[0].href, "tel:08001234567");

const both = phoneActions("(48) 98888-7777 / (48) 3222-1111");
assert.deepEqual(
  both.map((item) => item.label),
  ["WhatsApp · (48) 98888-7777", "Telefone · (48) 98888-7777", "Telefone · (48) 3222-1111"],
);

const ou = phoneActions("(53)999278403 OU (53)997028678");
assert.deepEqual(
  ou.map((item) => [item.label, item.href]),
  [
    ["WhatsApp · (53)999278403", "https://wa.me/5553999278403"],
    ["Telefone · (53)999278403", "tel:+5553999278403"],
    ["WhatsApp · (53)997028678", "https://wa.me/5553997028678"],
    ["Telefone · (53)997028678", "tel:+5553997028678"],
  ],
);

const dotted = phoneActions("53 3242-4663 ··Celular-(53)984543456··");
assert.deepEqual(
  dotted.map((item) => [item.label, item.href]),
  [
    ["Telefone · 53 3242-4663", "tel:+555332424663"],
    ["WhatsApp · Celular-(53)984543456", "https://wa.me/5553984543456"],
    ["Telefone · Celular-(53)984543456", "tel:+5553984543456"],
  ],
);

assert.equal(phoneActions("").length, 0);
assert.equal(phoneActions("sem numero").length, 0);
assert.deepEqual(
  phoneActions("999").map((item) => [item.label, item.href]),
  [["Telefone", "tel:999"]],
);

console.log("placeLinks: ok");
