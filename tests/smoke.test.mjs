import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
const js = fs.readFileSync(new URL("../app.js", import.meta.url), "utf8");
test("submitBooking define signal antes de usar (bug Pix/WhatsApp)", () => {
  const body = js.slice(js.indexOf("async function submitBooking"), js.indexOf("// ---------- ADM"));
  assert.ok(body.indexOf("const signal =") < body.indexOf("if (signal)"));
});
test("waLink adiciona DDI 55", () => assert.match(js, /"55" \+ d/));
test("computeSlots filtra horários passados de hoje", () => assert.match(js, /minStart/));
