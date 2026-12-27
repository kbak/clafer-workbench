/* Pure prototype behavior; no compiler or solver execution. */
(function (root) {
  "use strict";
  // [impl->req~mock-exact-data~1]
  function rational(value) {
    const s = String(value).trim();
    const ratio = s.match(/^([+-]?\d+)\s*\/\s*([+-]?\d+)$/);
    if (ratio) {
      let n = BigInt(ratio[1]),
        d = BigInt(ratio[2]);
      if (!d) return null;
      if (d < 0n) {
        n = -n;
        d = -d;
      }
      return [n, d];
    }
    const m = s.match(/^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/);
    if (!m || !(m[2] || m[3])) return null;
    const exponent = Number(m[4] || 0) - (m[3] || "").length;
    if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 10000)
      return null;
    let n = BigInt((m[1] === "-" ? "-" : "") + (m[2] || "0") + (m[3] || ""));
    return exponent >= 0
      ? [n * 10n ** BigInt(exponent), 1n]
      : [n, 10n ** BigInt(-exponent)];
  }
  function compare(a, b) {
    const x = rational(a),
      y = rational(b);
    if (!x || !y) return String(a ?? "").localeCompare(String(b ?? ""));
    const delta = x[0] * y[1] - y[0] * x[1];
    return delta < 0n ? -1 : delta > 0n ? 1 : 0;
  }
  function approximate(value) {
    const r = rational(value);
    return r ? Number(r[0]) / Number(r[1]) : NaN;
  }
  function valueMatches(value, pattern) {
    return pattern
      .split(";")
      .some((part) => new RegExp(part).test(String(value ?? "")));
  }
  function canonical(name) {
    return name
      .replace(/\$\d+$/, "")
      .split("__")
      .at(-1)
      .replace(/^c\d+_/, "");
  }
  // [impl->req~mock-exact-data~1]
  function parseData(text, knownPaths) {
    const records = [],
      re = /=== Instance (\d+) Begin ===\s*([\s\S]*?)--- Instance \1 End ---/g;
    let match,
      last = 0;
    while ((match = re.exec(text))) {
      if (text.slice(last, match.index).trim())
        throw Error(
          "Unexpected or incomplete data before an instance. Nothing was imported.",
        );
      last = re.lastIndex;
      const values = {},
        tokens = {},
        entities = [],
        stack = [];
      for (const line of match[2].split("\n")) {
        if (!line.trim()) continue;
        const depth = line.match(/^\s*/)[0].replace(/\t/g, "    ").length;
        const t = line.trim();
        if (/^[+~−-]\s/.test(t))
          throw Error("Use full instance records, not Diff output.");
        const rawName = t.split(/\s*(?:->|:|=)\s*/)[0],
          name = canonical(rawName);
        while (stack.length && stack.at(-1).depth >= depth) stack.pop();
        const path = stack
          .map((s) => s.name)
          .concat(name)
          .join(".");
        const identity = stack
          .map((s) => s.rawName)
          .concat(rawName)
          .join("/");
        const arrow = t.indexOf("->"),
          tail = arrow >= 0 ? t.slice(arrow + 2).trim() : null;
        const typed = tail?.match(/^[A-Za-z_]\w*\s*=\s*([\s\S]*)$/);
        const legacy =
          arrow < 0 ? t.match(/:\s*[^=]+?\s*=\s*([\s\S]*)$/) : null;
        const value =
          tail !== null ? (typed ? typed[1] : tail) : legacy ? legacy[1] : true;
        if (Object.hasOwn(values, path))
          values[path] = [].concat(values[path], value);
        else values[path] = value;
        tokens[path] = tokens[path] ? tokens[path] + "\n" + t : t;
        entities.push({ identity, path, value, token: t });
        if (value === true) stack.push({ name, rawName, depth });
      }
      if (
        knownPaths &&
        Object.keys(values).some((path) => !knownPaths.includes(path))
      )
        throw Error(
          "Unknown declaration paths: load the matching model first. Nothing was imported.",
        );
      records.push({
        id: Number(match[1]),
        values,
        tokens,
        entities,
        raw: match[0] + "\n",
        origin: "imported",
      });
    }
    if (!records.length || text.slice(last).trim())
      throw Error(
        "Incomplete or unrecognized instance data. Nothing was imported.",
      );
    return records;
  }
  // [impl->req~mock-chart-semantics~1]
  function spiderScale(rows, goals) {
    const max = Math.max(
      10,
      ...rows
        .flatMap((row) => goals.map((g) => approximate(row.values[g.path])))
        .filter(Number.isFinite),
    );
    return { max, ratio: (value) => Math.max(0, approximate(value)) / max };
  }
  // [impl->req~mock-document-target~1]
  function target(snapshot) {
    return snapshot.sourceTab === "draft" && snapshot.draft !== null
      ? snapshot.draft
      : snapshot.source;
  }
  const api = {
    rational,
    compare,
    approximate,
    valueMatches,
    canonical,
    parseData,
    spiderScale,
    target,
  };
  if (typeof module !== "undefined") module.exports = api;
  else root.WorkbenchCore = api;
})(globalThis);
