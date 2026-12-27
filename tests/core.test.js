const test = require("node:test"),
  assert = require("node:assert/strict");
const C = require("../mock/core.js");
const record = (body, id = 1) =>
  `=== Instance ${id} Begin ===\n${body}\n--- Instance ${id} End ---\n`;

// [utest->req~mock-exact-data~1]
test("exact order separates adjacent unsafe integers, fractions, decimals and exponents", () => {
  assert.equal(C.compare("9007199254740993", "9007199254740992"), 1);
  assert.equal(C.compare("1/3", "0.3333333333333333333333333333333333"), 1);
  assert.equal(C.compare("-1/3", "-0.3333333333333333333333333333333333"), -1);
  assert.equal(C.compare("0.100", "1/10"), 0);
  assert.equal(C.compare("1.25e3", "1250"), 0);
  for (let i = 0n; i < 100n; i++) {
    const n = 9007199254740992n + i;
    assert.equal(C.compare(String(n), String(n + 1n)), -1);
  }
  assert.equal(C.rational("1/0"), null);
  assert.equal(C.rational("NaN"), null);
});
// [utest->req~mock-exact-data~1]
test("parsing retains multiplicity, concrete identities, references and raw numeric text", () => {
  const raw = record(
    "Asset\n  Item$0\n    cost -> 19.99\n  Item$1\n    cost -> 23.45\n  count -> 9007199254740993\n  ref -> Node$0",
  );
  const [r] = C.parseData(raw, [
    "Asset",
    "Asset.Item",
    "Asset.Item.cost",
    "Asset.count",
    "Asset.ref",
  ]);
  assert.deepEqual(r.values["Asset.Item.cost"], ["19.99", "23.45"]);
  assert.equal(
    r.entities.filter((x) => x.path === "Asset.Item.cost").length,
    2,
  );
  assert.notEqual(r.entities[2].identity, r.entities[4].identity);
  assert.equal(r.values["Asset.count"], "9007199254740993");
  assert.equal(r.values["Asset.ref"], "Node$0");
  assert.equal(r.raw, raw);
  assert.equal(
    C.parseData(record('Asset\n  name -> string = "a=b -> c"'))[0].values[
      "Asset.name"
    ],
    '"a=b -> c"',
  );
  assert.throws(
    () => C.parseData(raw + "=== Instance 2 Begin ===\nAsset"),
    /Incomplete/,
  );
  assert.throws(
    () => C.parseData(record("Asset\n  injected -> 1"), ["Asset"]),
    /Unknown declaration/,
  );
  assert.throws(
    () => C.parseData(record("Alien"), ["Asset"]),
    /Unknown declaration/,
  );
});
// [utest->req~mock-exact-data~1]
test("legacy value filter is case-sensitive regex with semicolon alternatives", () => {
  assert.equal(C.valueMatches("Alpha", "^Al.*"), true);
  assert.equal(C.valueMatches("alpha", "^Al.*"), false);
  assert.equal(C.valueMatches("beta", "^Al.*;^be"), true);
  assert.throws(() => C.valueMatches("anything", "["));
});
// [utest->req~mock-chart-semantics~1]
test("spider preserves raw common scale and never reverses minimization", () => {
  const goals = [
    { path: "cost", op: "min" },
    { path: "gain", op: "max" },
    { path: "negative", op: "min" },
  ];
  const scale = C.spiderScale(
    [{ values: { cost: "100", gain: "20", negative: "-5" } }],
    goals,
  );
  assert.equal(scale.max, 100);
  assert.equal(scale.ratio("100"), 1);
  assert.equal(scale.ratio("20"), 0.2);
  assert.equal(scale.ratio("-5"), 0);
  assert.equal(
    C.spiderScale([{ values: { cost: "2", gain: "3", negative: "-1" } }], goals)
      .max,
    10,
  );
});
// [utest->req~mock-document-target~1]
test("active draft is the compilation input even when reference differs", () => {
  const s = { source: "Car", draft: "Bike with edits", sourceTab: "draft" };
  assert.equal(C.target(s), "Bike with edits");
  s.sourceTab = "reference";
  assert.equal(C.target(s), "Car");
  s.sourceTab = "draft";
  s.draft = "";
  assert.equal(C.target(s), "");
});
