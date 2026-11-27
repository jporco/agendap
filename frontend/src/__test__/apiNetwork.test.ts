import assert from "node:assert/strict";
import { isNetworkError, NETWORK_ERROR, NETWORK_MESSAGE } from "../api";

assert.equal(isNetworkError({ code: NETWORK_ERROR, message: NETWORK_MESSAGE }), true);
assert.equal(isNetworkError(new Error("outro")), false);
assert.equal(isNetworkError(null), false);
console.log("apiNetwork: ok");
