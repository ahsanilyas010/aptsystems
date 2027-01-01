// APT_GAS_API_v2.gs must hold no keys, and must refuse everyone when its key is not configured.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../APT_GAS_API_v2.gs", import.meta.url), "utf8");

function load(properties) {
  const ctx = vm.createContext({
    Logger: { log() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => properties[k] ?? null }) },
  });
  vm.runInContext(source, ctx);
  return ctx;
}
const get = (key) => ({ parameter: key === undefined ? {} : { key } });
const post = (body) => ({ parameter: {}, postData: { contents: JSON.stringify(body) } });

test("no key is written in the script", () => {
  assert.doesNotMatch(source, /\bsk_[A-Za-z0-9]{8,}/);
  assert.doesNotMatch(source, /\b(INV_)?API_KEY\s*[:=]\s*["'][^"']+["']/);
});

test("keys come from Script Properties", () => {
  const ctx = load({ API_KEY: "k1", INV_API_KEY: "k2" });
  assert.deepEqual([ctx.API_CFG.API_KEY, ctx.API_CFG.INV_API_KEY], ["k1", "k2"]);
  assert.deepEqual([ctx.CFG.API_KEY, ctx.CFG.INV_API_KEY], ["k1", "k2"]);
});

test("only the configured key is accepted", () => {
  const { _apiAuth } = load({ API_KEY: "k1" });
  assert.equal(_apiAuth(get("k1")), true);
  assert.equal(_apiAuth(post({ key: "k1" })), true);
  for (const e of [get("wrong"), get(""), get(), post({ key: "wrong" }), post({})]) assert.equal(_apiAuth(e), false);
});

test("without a configured key every request is refused", () => {
  const { _apiAuth } = load({});
  for (const e of [get(), get(""), get("null"), get("undefined"), post({}), post({ key: null }), post({ key: "" })]) {
    assert.equal(_apiAuth(e), false);
  }
});
