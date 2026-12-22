/* exam-seating-plan-invigilation-roster: the page. DOM wiring and local storage only; every
 * judgement comes from plan.js. No network calls: the lists never leave this browser. */
(function () {
  "use strict";

  var P = window.Plan, LISTS = "omsme-exam-seating/v1/lists", PLAN = "omsme-exam-seating/v1/plan";
  var TABLES = ["slots", "rooms", "candidates", "staff"], TICKS = ["samePaper", "sameClass", "ownPaper"], VALUES = ["title", "reach", "perInvigilator", "minPerRoom"];
  var read = null, plan = null, found = null, planErrors = [], storeError = "";

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function clear(n) { n.replaceChildren(); return n; }
  function note(host, cls, title, lines) {
    var box = el("div", "note " + cls); box.appendChild(el("strong", null, title));
    if (lines && lines.length) {
      var ul = el("ul"); lines.slice(0, 30).forEach(function (x) { ul.appendChild(el("li", null, x)); });
      if (lines.length > 30) ul.appendChild(el("li", null, "and " + (lines.length - 30) + " more"));
      box.appendChild(ul);
    }
    host.appendChild(box);
  }
  function table(heads, rows) { /* a cell is text, or { t, c } with a class */
    var t = el("table", "tbl"), tr = t.createTHead().insertRow(), body = t.createTBody();
    heads.forEach(function (h) { var th = el("th", h.c, h.t || h); th.scope = "col"; tr.appendChild(th); });
    rows.forEach(function (r) { var line = body.insertRow(); r.forEach(function (c) { line.appendChild(el("td", c.c, c.t == null ? c : c.t)); }); });
    return t;
  }
  function scroll(label, child) { var d = el("div", "scroll"); d.tabIndex = 0; d.setAttribute("role", "region"); d.setAttribute("aria-label", label); d.appendChild(child); return d; }
  function num(n) { return { t: String(n), c: "num" }; }
  function day(s) { return new Date(s.date + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }); }
  function when(s) { return s.code + " · " + day(s) + " · " + s.start + " to " + s.end; }

  /* ---- storage ---------------------------------------------------------------------------- */
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); storeError = ""; }
    catch (e) { storeError = "This browser would not save your work (" + e.name + "). Print what you need before you close the page."; }
  }
  function load(key) {
    try { return JSON.parse(localStorage.getItem(key)); }
    catch (e) { storeError = "Saved work could not be read (" + e.name + "). Load your lists again."; return null; }
  }
  function raw() {
    var r = {};
    TABLES.forEach(function (k) { r[k] = $("t-" + k).value; });
    VALUES.forEach(function (k) { r[k] = $(k).value; });
    TICKS.forEach(function (k) { r[k] = $(k).checked; });
    return r;
  }
  function restore() {
    var r = load(LISTS) || {}, saved = load(PLAN);
    TABLES.forEach(function (k) { $("t-" + k).value = r[k] || P.TABLES[k].header + "\n"; });
    VALUES.forEach(function (k) { $(k).value = r[k] || (k === "reach" ? "all" : ""); });
    TICKS.forEach(function (k) { $(k).checked = r[k] !== false; });
    plan = found = null;
    if (saved) {
      try { found = P.check(saved); plan = saved; }
      catch (e) { storeError = "The saved plan could not be read. Make it again."; }
    }
    planErrors = [];
    refresh();
  }

  /* ---- state ------------------------------------------------------------------------------ */
  function stale() { return !!plan && (read.errors.length > 0 || P.isStale(plan, read.input)); }
  function refresh() { read = P.readInput(raw()); drawStatus(); drawLists(); drawPlan(); drawPrint(); }
  function changed() { planErrors = []; save(LISTS, raw()); refresh(); }

  function seatingIssues(slot) {
    var hits = found.conflicts.filter(function (c) { return !slot || c.slot === slot; }).length;
    if (found.faults.length) return "DRAFT: the plan failed its own check. Do not use it.";
    return hits ? "DRAFT: " + P.plural(hits, "neighbouring pair breaks", "neighbouring pairs break") + " the seating rule" + (slot ? " in this slot" : "") : "";
  }
  function dutyIssues(slot) {
    var gaps = found.short.filter(function (s) { return !slot || s.slot === slot; }).reduce(function (t, s) { return t + s.need - s.have; }, 0);
    if (found.faults.length) return "DRAFT: the plan failed its own check. Do not use it.";
    return gaps ? "DRAFT: " + P.plural(gaps, "duty has", "duties have") + " nobody" : "";
  }

  function drawStatus() {
    var s = $("status"), t;
    s.className = "note no-print bad";
    if (stale()) t = "Plan " + plan.code + " is out of date: the lists or rules have changed since it was made. Make the plan again before you print.";
    else if (!plan) { t = "No plan yet. Fill in the lists and rules, then make the plan."; s.className = "note no-print"; }
    else {
      t = [seatingIssues(), dutyIssues()].filter(Boolean).join(". ");
      if (t) t = "Plan " + plan.code + ". " + t + ".";
      else { t = "Plan " + plan.code + " matches the lists. " + verdict() + " Every duty is filled."; s.className = "note no-print " + (found.pairs && !read.warnings.length ? "good" : ""); }
      if (read.warnings.length) t += " Before you print, read the " + P.plural(read.warnings.length, "point") + " about your lists on the Plan tab.";
    }
    if (storeError) { t = storeError + " " + t; s.className = "note no-print bad"; }
    if (s.textContent !== t) s.textContent = t;
  }
  function verdict() {
    var rule = P.ruleText(plan.input.rules);
    if (!rule) return "No neighbour rule is switched on, so neighbours were not checked.";
    if (found.conflicts.length) return P.plural(found.conflicts.length, "neighbouring pair breaks", "neighbouring pairs break") + " the rule: " + rule + ".";
    return "No neighbour conflicts. Rule checked: " + rule + " (" + P.plural(found.pairs, "pair") + ").";
  }

  /* ---- lists ------------------------------------------------------------------------------ */
  function drawLists() {
    var host = clear($("problems"));
    if (read.errors.length) note(host, "bad", P.plural(read.errors.length, "thing") + " to put right before a plan can be made", read.errors);
    if (read.warnings.length) note(host, "", "Please check", read.warnings);
    var box = clear($("summary"));
    function groups(g) { return g.map(function (x) { return x.label + " " + x.n; }).join(", "); }
    box.appendChild(table(["Slot", { t: "Candidates", c: "num" }, "Papers", "Classes"], read.summary.map(function (s) {
      return [isNaN(s.slot.minutes) ? s.slot.code : s.slot.code + ", " + s.slot.date, num(s.count), groups(s.papers), groups(s.classes)];
    })));
    box.appendChild(el("p", "fine", P.plural(read.input.candidates.length, "candidate row") + ", " + P.plural(read.input.rooms.length, "room") + ", " + P.plural(read.input.staff.length, "invigilator") + " read" + (read.errors.length ? ". Rows with problems are not counted here." : ".")));
  }

  function openFile(kind, input) {
    var f = input.files[0];
    if (!f) return;
    f.arrayBuffer().then(function (b) {
      var text = new TextDecoder("utf-8", { fatal: true }).decode(b);
      if (text.indexOf("\0") >= 0) throw new Error("not text");
      $("t-" + kind).value = text;
      changed();
    }).catch(function () {
      clear($("problems"));
      note($("problems"), "bad", "“" + f.name + "” was not opened, and your list is unchanged. In the spreadsheet choose Save As, then “CSV UTF-8”, and open that file.");
      $("problems").scrollIntoView();
    }).finally(function () { input.value = ""; });
  }

  /* ---- plan ------------------------------------------------------------------------------- */
  function make() {
    var b = $("make");
    if (read.errors.length) { drawPlan(); return; }
    b.disabled = true; b.textContent = "Working…";
    setTimeout(function () {
      try {
        var g = P.generate(read.input);
        planErrors = g.errors;
        if (g.plan) { plan = g.plan; found = P.check(plan); save(PLAN, plan); }
      } catch (e) { planErrors = ["The plan could not be made: " + e.message]; }
      b.disabled = false; b.textContent = "Make the plan";
      refresh();
    }, 30);
  }

  function drawPlan() {
    var host = clear($("plan"));
    if (read.errors.length) { note(host, "bad", "The lists or rules still have problems, so no new plan can be made", read.errors); return; }
    if (planErrors.length) { note(host, "bad", "No plan was made", planErrors); return; }
    if (!plan) return;
    if (stale()) { note(host, "bad", "The plan below was hidden because the lists or rules have changed. Make the plan again."); return; }
    if (found.faults.length) note(host, "bad", "This plan failed its own check. Do not use it.", found.faults);
    if (read.warnings.length) note(host, "", "Check your lists before you print. The plan takes them exactly as typed.", read.warnings);
    note(host, found.conflicts.length ? "bad" : found.pairs ? "good" : "", verdict(), found.conflicts.map(function (c) {
      return c.slot + ", " + c.room + ": " + c.a.seat + " (" + c.a.who.roll + ") and " + c.b.seat + " (" + c.b.who.roll + "), same " + c.why;
    }));
    if (found.impossible.length) note(host, "", "Proved impossible with these rooms and this rule. Add rooms, or loosen the rule.", found.impossible.map(function (g) {
      return g.slot + ": " + g.kind + " " + g.label + " has " + g.n + " candidates, and these rooms can keep at most " + g.most + " of them apart.";
    }));
    var open = plan.input.slots.map(function (s) { return s.code; }).filter(function (s) { return found.conflicts.some(function (c) { return c.slot === s; }) && !found.impossible.some(function (g) { return g.slot === s; }); });
    if (open.length) note(host, "", "The search found no clean plan for " + open.join(", ") + ", though one may exist. Try another room or a looser rule.");
    if (found.short.length) note(host, "bad", "Some duties have nobody", found.short.map(function (s) { return s.slot + ", " + s.room + ": needs " + s.need + ", has " + s.have + "."; }).concat(plan.input.rules.ownPaper ? ["People are left out of rooms where their own paper is being sat. Add people, or change that rule."] : []));

    var c = el("section", "card"); c.appendChild(el("h2", null, "Rooms"));
    c.appendChild(scroll("Rooms", table(["Slot", "Room", { t: "Seated", c: "num" }, { t: "Places", c: "num" }, "Invigilators"], found.rooms.map(function (r) {
      return [r.slot.code, r.room.name, num(r.seats.length), num(r.places), duty(r)];
    }))));
    host.appendChild(c);

    var d = el("section", "card"); d.appendChild(el("h2", null, "Time on duty"));
    if (found.load.length) {
      var m = found.load.map(function (l) { return l.minutes; });
      d.appendChild(el("p", "fine", "From " + P.hours(Math.min.apply(null, m)) + " to " + P.hours(Math.max.apply(null, m)) + ". A lower total is usually someone who could work fewer slots: compare the last column. Earlier exams are not counted."));
      d.appendChild(scroll("Time on duty", loadTable()));
    } else d.appendChild(el("p", "fine", "No invigilators in the list."));
    host.appendChild(d);
  }
  function duty(r) {
    var gap = r.need - r.staff.length, names = r.staff.map(function (s) { return s.name + " (" + s.code + ")"; }).join(", ");
    return gap > 0 ? { t: (names ? names + ", " : "") + "SHORT OF " + gap, c: "gap" } : names;
  }
  function loadTable() {
    return table(["Invigilator", "Duties", { t: "Total", c: "num" }, { t: "Slots they could work", c: "num" }], found.load.map(function (l) {
      return [l.staff.name + " (" + l.staff.code + ")", l.duties.map(function (x) { return x.slot + " in " + x.room; }).join("; ") || "none", num(P.hours(l.minutes)), num(l.could + " of " + found.slots)];
    }));
  }

  /* ---- printed sheets ----------------------------------------------------------------------- */
  /* The heading sits in a table head because browsers repeat that on every printed page: page 2 of a long
   * list must still say which room, which plan and whether it is a draft. */
  function sheet(cls, title, meta, stamp, body) {
    var s = el("section", "sheet " + cls), t = el("table", "frame"), head = t.createTHead().insertRow().insertCell();
    t.setAttribute("role", "presentation");
    head.appendChild(el("h2", null, title));
    head.appendChild(el("p", "meta", [plan.input.title].concat(meta, "Plan " + plan.code).filter(Boolean).join(" · ")));
    if (stamp) head.appendChild(el("p", "stamp", stamp));
    t.createTBody().insertRow().insertCell().append.apply(t.tBodies[0].rows[0].cells[0], body);
    s.appendChild(t);
    return s;
  }

  function chart(r) {
    var t = el("table", "grid" + (r.room.cols > 8 ? " many" : "")), at = new Map(r.seats.map(function (x) { return [P.seatName(x.r, x.c), x.who]; })), body = t.createTBody();
    t.style.setProperty("--cols", r.room.cols);
    for (var i = 0; i < r.room.rows; i++) {
      var tr = body.insertRow();
      for (var j = 0; j < r.room.cols; j++) {
        var n = P.seatName(i, j), who = at.get(n), td = tr.insertCell();
        td.appendChild(el("span", "seat", n));
        if (!who) { var off = r.room.blocked.indexOf(n) >= 0; td.className = off ? "off" : "none"; td.appendChild(el("div", null, off ? "not usable" : "empty")); continue; }
        td.appendChild(el("b", null, who.roll));
        if (who.name) td.appendChild(el("div", null, who.name));
        td.appendChild(el("div", null, who.cls + " · " + who.paper));
      }
    }
    var wrap = el("div"); wrap.appendChild(el("p", "front", "FRONT OF ROOM (seen facing the board)")); wrap.appendChild(t);
    return sheet("chart", r.room.name + ": room chart", [when(r.slot), P.plural(r.seats.length, "candidate")], seatingIssues(r.slot.code), [scroll("Seats in " + r.room.name + ", " + r.slot.code, wrap)]);
  }
  function door(r) {
    var named = r.seats.some(function (x) { return x.who.name; });
    var body = scroll("Door list for " + r.room.name + ", " + r.slot.code, table(["Roll"].concat(named ? ["Name"] : [], ["Class", "Paper", "Seat"]), r.seats.slice().sort(function (a, b) { return P.byText(a.who.roll, b.who.roll); }).map(function (x) {
      return [x.who.roll].concat(named ? [x.who.name] : [], [x.who.cls, x.who.paper, P.seatName(x.r, x.c)]);
    })));
    return sheet("door", r.room.name, [when(r.slot), P.plural(r.seats.length, "candidate")], seatingIssues(r.slot.code), [body]);
  }
  function slips(r) {
    var stamp = seatingIssues(r.slot.code), g = el("div", "slips");
    r.seats.forEach(function (x) {
      var d = el("div", "slip");
      d.appendChild(el("div", "where", (stamp ? "DRAFT · " : "") + r.room.name + " · Seat " + P.seatName(x.r, x.c)));
      d.appendChild(el("b", null, x.who.roll));
      if (x.who.name) d.appendChild(el("div", null, x.who.name));
      d.appendChild(el("div", null, x.who.cls + " · " + x.who.paper));
      d.appendChild(el("div", null, when(r.slot)));
      d.appendChild(el("div", null, "Plan " + plan.code));
      g.appendChild(d);
    });
    return sheet("slipsheet", r.room.name + ": desk slips", [when(r.slot)], stamp, [g]);
  }
  function roster(slot) {
    var body = [scroll("Duties by slot", table(["Slot", "Room", { t: "Candidates", c: "num" }, "Invigilators"], found.rooms.filter(function (r) { return !slot || r.slot.code === slot; }).map(function (r) {
      return [when(r.slot), r.room.name, num(r.seats.length), duty(r)];
    })))];
    if (!slot && found.load.length) body.push(el("h3", null, "By person"), scroll("Duties by person", loadTable()));
    return sheet("roster", "Invigilation duty roster", [], dutyIssues(slot), body);
  }

  function drawPrint() {
    var host = clear($("sheets")), pick = $("slot"), was = pick.value, ready = !!plan && !stale();
    $("print").disabled = !ready;
    clear(pick);
    [{ v: "", t: "All slots" }].concat(ready ? plan.input.slots.map(function (s) { return { v: s.code, t: when(s) }; }) : []).forEach(function (o) { var n = el("option", null, o.t); n.value = o.v; pick.appendChild(n); });
    if (Array.from(pick.options).some(function (o) { return o.value === was; })) pick.value = was;
    if (!ready) { note(host, "bad", plan ? "Nothing to print: plan " + plan.code + " is out of date. Make the plan again." : "Nothing to print: no plan has been made."); return; }
    if ($("panel-print").hidden) return; /* thousands of slips: build them only when they are looked at */
    var doc = $("doc").value, slot = pick.value;
    if (doc === "roster") { host.appendChild(roster(slot)); return; }
    var rooms = found.rooms.filter(function (r) { return !slot || r.slot.code === slot; });
    rooms.forEach(function (r) { host.appendChild(doc === "chart" ? chart(r) : doc === "door" ? door(r) : slips(r)); });
    if (!rooms.length) note(host, "bad", "Nobody is seated in this slot, so there is nothing to print.");
  }

  /* ---- wiring ------------------------------------------------------------------------------- */
  document.querySelectorAll("[data-tab]").forEach(function (b, i, all) {
    b.addEventListener("click", function () {
      all.forEach(function (x) { x.setAttribute("aria-selected", String(x === b)); $("panel-" + x.dataset.tab).hidden = x !== b; });
      drawPrint();
    });
  });
  TABLES.forEach(function (k) {
    $("t-" + k).addEventListener("input", changed);
    $("f-" + k).addEventListener("change", function (e) { openFile(k, e.target); });
  });
  VALUES.concat(TICKS).forEach(function (k) { $(k).addEventListener("input", changed); });
  $("make").addEventListener("click", make);
  $("doc").addEventListener("change", drawPrint);
  $("slot").addEventListener("change", drawPrint);
  $("print").addEventListener("click", function () { window.print(); });
  $("wipe").addEventListener("click", function () {
    if (!confirm("Clear every list, the rules and the plan from this browser? This cannot be undone.")) return;
    try { localStorage.removeItem(LISTS); localStorage.removeItem(PLAN); storeError = ""; } catch (e) { storeError = "This browser would not clear the saved lists (" + e.name + ")."; }
    restore();
  });
  /* another window of this browser changed the lists: follow it, so two windows cannot print two plans */
  window.addEventListener("storage", function (e) { if (!e.key || e.key === LISTS || e.key === PLAN) restore(); });

  restore();
})();
