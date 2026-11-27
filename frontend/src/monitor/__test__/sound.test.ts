import assert from "node:assert/strict";
import { cueNotes, nextVolume, volumeGain, volumeLabel } from "../sound";

assert.equal(nextVolume("low"), "mid");
assert.equal(nextVolume("mid"), "high");
assert.equal(nextVolume("high"), "off");
assert.equal(nextVolume("off"), "low");
assert.equal(volumeGain.off, 0);
assert.equal(volumeGain.mid > volumeGain.low && volumeGain.high > volumeGain.mid, true);
assert.equal(volumeLabel.low, "Volume baixo");
assert.equal(volumeLabel.off, "Som desligado");
assert.ok(cueNotes("late")[0].freq < cueNotes("visit")[0].freq);
assert.equal(cueNotes("done").length, 2);
assert.ok(cueNotes("done")[1].freq > cueNotes("done")[0].freq);

console.log("sound: ok");
