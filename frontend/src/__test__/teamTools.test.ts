import assert from "node:assert/strict";
import { teamMatches } from "../teamMatch.ts";

assert.equal(teamMatches(["Késsyo Dutra"], ""), true);
assert.equal(teamMatches(["Késsyo Dutra"], "kessyo"), true);
assert.equal(teamMatches(["Endrio Belles"], "dutra"), false);
assert.equal(teamMatches(["Endrio Belles", "Externo"], "externo"), true);

console.log("teamTools: ok");
