/* exam-seating-plan-invigilation-roster: the engine. Pure functions: no DOM, no storage, no network.
 *
 *   readInput(raw)  four pasted tables + rules  -> { input, errors, warnings, summary }
 *   generate(input)                             -> { plan, errors }
 *   check(plan)     re-reads a finished plan from its seats and duties alone, sharing no state with
 *                   the search, so "no conflicts" is a finding and not the generator's own opinion.
 *
 * Loaded as a browser global (window.Plan) and as a CommonJS module for node --test.
 */
(function (root) {
  "use strict";

  /* ---- text ------------------------------------------------------------------------------- */
  function clean(s) { return String(s == null ? "" : s).normalize("NFKC").trim().replace(/\s+/g, " "); }
  function norm(s) { return clean(s).toLowerCase(); }
  function byText(a, b) { return a.localeCompare(b, "en", { numeric: true }) || (a < b ? -1 : a > b ? 1 : 0); }
  function list(s) { return clean(s).split(";").map(clean).filter(Boolean); }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many || one + "s"); }

  /* ---- tables ------------------------------------------------------------------------------ */
  var TABLES = {
    candidates: {
      label: "Candidates", header: "roll,name,class,paper,slot",
      fields: { roll: ["roll", "roll no", "roll number"], name: ["name", "candidate", "candidate name", "student name"], cls: ["class", "batch", "grade"], paper: ["paper", "subject"], slot: ["slot", "session"] },
      required: ["roll", "cls", "paper", "slot"], names: { cls: "class" }
    },
    slots: {
      label: "Slots", header: "slot,date,start,end",
      fields: { slot: ["slot", "session"], date: ["date"], start: ["start", "start time"], end: ["end", "end time"] },
      required: ["slot", "date", "start", "end"], names: {}
    },
    rooms: {
      label: "Rooms", header: "room,rows,columns,max,unusable seats,not in slots",
      fields: { room: ["room", "hall"], rows: ["rows"], cols: ["columns", "cols"], max: ["max", "max candidates"], blocked: ["unusable seats", "unusable"], off: ["not in slots"] },
      required: ["room", "rows", "cols"], names: { cols: "columns", blocked: "unusable seats", off: "not in slots" }
    },
    staff: {
      label: "Invigilators", header: "code,name,own papers,not in slots",
      fields: { code: ["code", "staff code", "employee code"], name: ["name", "invigilator"], papers: ["own papers", "own paper"], off: ["not in slots"] },
      required: ["code", "name"], names: { papers: "own papers", off: "not in slots" }
    }
  };

  /* CSV or tab-separated text -> [{ line, cells }]. Quotes may hold the separator, "" and newlines. */
  function parseCells(text) {
    text = String(text || "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    var sep = text.replace(/^\s+/, "").split("\n")[0].indexOf("\t") >= 0 ? "\t" : ",";
    var rows = [], cells = [], cur = "", quoted = false, line = 1, start = 1;
    function endCell() { cells.push(clean(cur)); cur = ""; }
    function endRow() {
      endCell();
      if (cells.some(Boolean)) rows.push({ line: start, cells: cells });
      cells = [];
    }
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (ch === "\n") line++;
      if (quoted) {
        if (ch !== '"') cur += ch;
        else if (text[i + 1] === '"') { cur += '"'; i++; }
        else quoted = false;
      } else if (ch === '"' && !cur.trim()) { quoted = true; cur = ""; }
      else if (ch === sep) endCell();
      else if (ch === "\n") { endRow(); start = line; }
      else cur += ch;
    }
    endRow();
    return { rows: rows, openQuote: quoted ? start : 0 };
  }

  function parseTable(kind, text, errors, warnings) {
    var spec = TABLES[kind], parsed = parseCells(text), rows = parsed.rows, out = [];
    function err(line, msg) { errors.push(spec.label + (line ? ", line " + line : "") + ": " + msg); }
    if (parsed.openQuote) { err(parsed.openQuote, "a quotation mark is opened and never closed, so the rows after it cannot be read."); return out; }
    if (!rows.length) return out;
    var at = {}, head = rows[0].cells.map(norm), ignored = [], bad = false;
    head.forEach(function (h, i) {
      var f = Object.keys(spec.fields).find(function (k) { return spec.fields[k].indexOf(h) >= 0; });
      if (!f) { ignored.push(rows[0].cells[i] || "(column " + (i + 1) + " has no heading)"); return; }
      if (f in at) { err(rows[0].line, "two columns both read as “" + (spec.names[f] || f) + "”. Keep one."); bad = true; }
      at[f] = i;
    });
    var missing = spec.required.filter(function (f) { return !(f in at); }).map(function (f) { return spec.names[f] || f; });
    if (missing.length) {
      err(rows[0].line, "the first row must be the headings. Missing: " + missing.join(", ") + ". Expected: " + spec.header);
      bad = true;
    }
    if (bad) return out;
    if (ignored.length) warnings.push(spec.label + ": these columns are not used: " + ignored.join(", ") + ".");
    rows.slice(1).forEach(function (r) {
      if (r.cells.slice(head.length).some(Boolean)) {
        err(r.line, "has " + r.cells.length + " cells but there are " + head.length + " headings. A comma inside a name needs quotation marks round the name.");
        return;
      }
      var o = { line: r.line }, gaps = [];
      Object.keys(spec.fields).forEach(function (f) { o[f] = f in at ? r.cells[at[f]] || "" : ""; });
      spec.required.forEach(function (f) { if (!o[f]) gaps.push(spec.names[f] || f); });
      if (gaps.length) err(r.line, "no " + gaps.join(", no ") + ".");
      else out.push(o);
    });
    return out;
  }

  /* ---- seats, dates ------------------------------------------------------------------------ */
  function rowName(r) { var s = ""; for (r += 1; r > 0; r = Math.floor((r - 1) / 26)) s = String.fromCharCode(65 + (r - 1) % 26) + s; return s; }
  function seatName(r, c) { return rowName(r) + (c + 1); }
  function whole(s) { return /^\d{1,5}$/.test(s) ? Number(s) : NaN; }
  function minutesOf(s) { var m = /^(\d{1,2}):(\d{2})$/.exec(s); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : NaN; }
  function clock(m) { return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); }
  function realDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    return !!m && new Date(Date.UTC(+m[1], m[2] - 1, +m[3])).toISOString().slice(0, 10) === s;
  }

  /* Two labels that may be one thing typed two ways. A missed match would hide a real conflict. */
  function lookAlike(a, b) {
    var x = norm(a), y = norm(b), bare = /[^\p{L}\p{M}\p{N}]/gu;
    if (x.replace(bare, "") === y.replace(bare, "")) return true;
    /* single words: Maths / Mathematics, Phy / Physics, Eng. / English */
    var word = /^\p{L}+\.?$/u, n = Math.min(4, x.replace(".", "").length, y.replace(".", "").length);
    return word.test(x) && word.test(y) && n >= 3 && x.slice(0, n) === y.slice(0, n);
  }

  /* ---- reading the input -------------------------------------------------------------------- */
  /* Joined keys below use a newline: clean() has removed every newline from the values. */
  function readInput(raw) {
    var errors = [], warnings = [];
    var t = {};
    Object.keys(TABLES).forEach(function (k) { t[k] = parseTable(k, raw[k], errors, warnings); });

    /* spelling(map, text): the first spelling seen stands for every later one */
    function spelling(map, s) { var k = norm(s); if (!map.has(k)) map.set(k, s); return map.get(k); }

    var slotNames = new Map(), slots = [];
    t.slots.forEach(function (s) {
      var a = minutesOf(s.start), b = minutesOf(s.end), at = "Slots, line " + s.line + ": ";
      if (slotNames.has(norm(s.slot))) { errors.push(at + "slot “" + s.slot + "” is listed twice."); return; }
      slotNames.set(norm(s.slot), s.slot);
      if (!realDate(s.date)) errors.push(at + "write the date as year-month-day, like 2027-03-08. “" + s.date + "” could be read two ways or is not a date.");
      if (isNaN(a) || isNaN(b)) errors.push(at + "write times on the 24-hour clock, like 09:30 and 14:00.");
      else if (b <= a) errors.push(at + "the slot ends at or before it starts. Use the 24-hour clock (2 pm is 14:00).");
      slots.push({ code: s.slot, date: s.date, start: clock(a || 0), end: clock(b || 0), minutes: b - a });
    });
    slots.sort(function (a, b) { return byText(a.date + a.start, b.date + b.start); });
    for (var i = 1; i < slots.length; i++) {
      for (var j = 0; j < i; j++) {
        if (slots[j].date === slots[i].date && slots[i].start < slots[j].end && slots[j].start < slots[i].end) {
          errors.push("Slots “" + slots[j].code + "” and “" + slots[i].code + "” overlap, so a room or a person could be used twice at once. Put papers that run at the same time in one slot.");
        }
      }
    }
    function offSlots(s, at) {
      return list(s).filter(function (x) {
        if (slotNames.has(norm(x))) return true;
        errors.push(at + "“" + x + "” in “not in slots” is not one of your slots."); return false;
      }).map(function (x) { return slotNames.get(norm(x)); });
    }

    var roomNames = new Set(), rooms = [];
    t.rooms.forEach(function (r) {
      var at = "Rooms, line " + r.line + ": ", rows = whole(r.rows), cols = whole(r.cols), max = r.max ? whole(r.max) : null;
      if (roomNames.has(norm(r.room))) { errors.push(at + "room “" + r.room + "” is listed twice."); return; }
      roomNames.add(norm(r.room));
      if (!(rows >= 1 && rows <= 60 && cols >= 1 && cols <= 60)) { errors.push(at + "rows and columns must be whole numbers from 1 to 60."); return; }
      if (max !== null && !(max >= 1)) { errors.push(at + "max must be a whole number of 1 or more, or left empty."); return; }
      var known = new Set();
      for (var a = 0; a < rows; a++) for (var b = 0; b < cols; b++) known.add(seatName(a, b));
      var blocked = Array.from(new Set(list(r.blocked).map(function (x) { return x.toUpperCase(); })));
      blocked.forEach(function (x) { if (!known.has(x)) errors.push(at + "unusable seat “" + x + "” is not in this room (A1 to " + seatName(rows - 1, cols - 1) + "). Separate seats with ;"); });
      rooms.forEach(function (x) { if (lookAlike(x.name, r.room)) warnings.push("Rooms “" + x.name + "” and “" + r.room + "” may be one room listed twice. If they are, delete one line, or two candidates can be sent to the same seat."); });
      rooms.push({ name: r.room, rows: rows, cols: cols, max: max, blocked: blocked, off: offSlots(r.off, at) });
    });

    var papers = new Map(), classes = new Map(), people = new Map(), seen = new Map(), candidates = [], unnamed = 0;
    t.candidates.forEach(function (c) {
      var at = "Candidates, line " + c.line + ": ", key = norm(c.roll);
      if (/^\d(\.\d+)?e\+\d+$/i.test(c.roll)) { errors.push(at + "roll “" + c.roll + "” was shortened by the spreadsheet and digits are lost. Format the column as text and export again."); return; }
      if (!slotNames.has(norm(c.slot))) { errors.push(at + "slot “" + c.slot + "” is not in your slots list."); return; }
      var slot = slotNames.get(norm(c.slot)), cls = spelling(classes, c.cls), paper = spelling(papers, c.paper), who = people.get(key);
      if (!who) people.set(key, who = { roll: c.roll, name: c.name, cls: cls, line: c.line });
      else if (norm(who.name) !== norm(c.name) || who.cls !== cls) {
        errors.push(at + "roll " + c.roll + " is “" + c.name + ", " + cls + "” here but “" + who.name + ", " + who.cls + "” on line " + who.line + "." + (who.cls === cls ? "" : " One roll must be one person. If rolls restart in each class, put the class in front, like " + cls + "-" + c.roll + ".")); return;
      }
      if (seen.has(key + "\n" + slot)) { errors.push(at + "roll " + c.roll + " is already in slot " + slot + " on line " + seen.get(key + "\n" + slot) + ". Nobody can sit two papers at once."); return; }
      seen.set(key + "\n" + slot, c.line);
      if (!c.name) unnamed++;
      candidates.push({ roll: who.roll, name: who.name, cls: cls, paper: paper, slot: slot });
    });
    if (unnamed && unnamed < candidates.length) warnings.push(plural(unnamed, "candidate row has", "candidate rows have") + " no name. They will print with the roll only.");

    var codes = new Set(), staff = [], strangers = new Set(), names = new Map();
    t.staff.forEach(function (s) {
      var at = "Invigilators, line " + s.line + ": ";
      if (codes.has(norm(s.code))) { errors.push(at + "code “" + s.code + "” is listed twice. The same person would be given two rooms at once."); return; }
      codes.add(norm(s.code));
      if (names.has(norm(s.name))) warnings.push("Invigilators: “" + s.name + "” appears under codes " + names.get(norm(s.name)) + " and " + s.code + ". If that is one person, delete one line, or they can be given two rooms at once.");
      names.set(norm(s.name), s.code);
      var own = list(s.papers).map(function (p) { if (!papers.has(norm(p))) strangers.add(p); return papers.get(norm(p)) || p; });
      staff.push({ code: s.code, name: s.name, papers: own, off: offSlots(s.off, at) });
    });
    if (strangers.size) warnings.push("Own papers that match no paper in the candidate list, so they keep nobody out of a room: " + Array.from(strangers).join(", ") + ". Check the spelling.");

    [["papers", papers], ["classes", classes]].forEach(function (g) {
      var v = Array.from(g[1].values()), hits = [];
      v.forEach(function (a, i) { v.slice(i + 1).forEach(function (b) { if (lookAlike(a, b)) hits.push("“" + a + "” and “" + b + "”"); }); });
      if (hits.length) warnings.push("These " + g[0] + " are treated as different, so they may sit side by side: " + hits.slice(0, 8).join("; ") + (hits.length > 8 ? "; and " + (hits.length - 8) + " more" : "") + ". If they are the same, correct the spelling.");
    });
    slots.forEach(function (s) { if (!candidates.some(function (c) { return c.slot === s.code; })) warnings.push("Slot “" + s.code + "” has no candidates."); });

    if (!candidates.length) errors.push("No candidates have been read yet.");
    if (!slots.length) errors.push("No slots have been read yet.");
    if (!rooms.length) errors.push("No rooms have been read yet.");
    var per = whole(clean(raw.perInvigilator)), min = whole(clean(raw.minPerRoom));
    if (!(per >= 1)) errors.push("Rules: enter how many candidates one invigilator may watch.");
    if (!(min >= 1)) errors.push("Rules: enter the fewest invigilators a room may have.");
    if (!REACH[raw.reach]) errors.push("Rules: choose which seats count as neighbours.");

    return {
      errors: errors, warnings: warnings,
      input: {
        title: clean(raw.title), slots: slots, rooms: rooms, candidates: candidates, staff: staff,
        rules: { reach: raw.reach, samePaper: !!raw.samePaper, sameClass: !!raw.sameClass, ownPaper: !!raw.ownPaper, perInvigilator: per, minPerRoom: min }
      },
      summary: slots.map(function (s) {
        var here = candidates.filter(function (c) { return c.slot === s.code; });
        return { slot: s, count: here.length, papers: tally(here, "paper"), classes: tally(here, "cls") };
      })
    };
  }
  function tally(rows, key) {
    var m = new Map();
    rows.forEach(function (r) { m.set(r[key], (m.get(r[key]) || 0) + 1); });
    return Array.from(m, function (e) { return { label: e[0], n: e[1] }; }).sort(function (a, b) { return b.n - a.n || byText(a.label, b.label); });
  }

  /* ---- neighbours ----------------------------------------------------------------------------
   * steps: half of the neighbour offsets (the other half are the same pairs seen from the far seat).
   * colours: ways to colour the seats (row, column, room number) so that one colour never touches
 *        itself. The search starts by filling colour after colour. The first has the largest single
 *        colour, the others have even colours, which suits full rooms.
   * block: groups of seats that are all neighbours of each other, so each can hold at most one
   *        candidate of a given paper or class. Counting blocks proves when a plan is impossible. */
  var REACH = {
    side: {
      label: "beside each other", steps: [[0, 1]],
      colours: [function (r, c) { return c % 2; }, function (r, c, k) { return (r + c + k) % 2; }],
      block: function (r, c) { return r + "/" + (c >> 1); }
    },
    cross: {
      label: "beside, in front of or behind each other", steps: [[0, 1], [1, 0]],
      colours: [function (r, c) { return (r + c) % 2; }, function (r, c, k) { return (r + c + k) % 2; }],
      block: function (r, c, cols) { return c < cols - cols % 2 ? r + "/" + (c >> 1) : (r >> 1) + "/end"; }
    },
    all: {
      label: "beside, in front of, behind or diagonal to each other", steps: [[0, 1], [1, 0], [1, 1], [1, -1]],
      colours: [
        function (r, c) { return (r % 2) * 2 + c % 2; },
        function (r, c, k) { return (r % 2) * 2 + (c + (r >> 1) + k) % 2; },
        function (r, c, k) { return (c % 2) * 2 + (r + (c >> 1) + k) % 2; }
      ],
      block: function (r, c) { return (r >> 1) + "/" + (c >> 1); }
    }
  };
  function ruleText(rules) {
    var what = [rules.samePaper && "paper", rules.sameClass && "class"].filter(Boolean).join(" or the same ");
    return what ? "no two candidates sitting " + REACH[rules.reach].label + " have the same " + what : "";
  }
  function usable(room) {
    var out = [], off = new Set(room.blocked);
    for (var r = 0; r < room.rows; r++) for (var c = 0; c < room.cols; c++) if (!off.has(seatName(r, c))) out.push([r, c]);
    return out;
  }
  function places(room) { var n = usable(room).length; return room.max === null ? n : Math.min(n, room.max); }
  function sum(a, f) { return a.reduce(function (t, x) { return t + f(x); }, 0); }

  /* Groups too big to be kept apart in these rooms, whatever the arrangement. Empty proves nothing. */
  function tooBig(groups, rooms, reach) {
    var most = sum(rooms, function (room) {
      var blocks = new Set(usable(room).map(function (s) { return REACH[reach].block(s[0], s[1], room.cols); }));
      return Math.min(blocks.size, places(room));
    });
    return groups.filter(function (g) { return g.n > most; }).map(function (g) { return { kind: g.kind, label: g.label, n: g.n, most: most }; });
  }
  function groupsOf(rows, rules) {
    function g(on, key, kind) { return on ? tally(rows, key).map(function (x) { return { kind: kind, label: x.label, n: x.n }; }) : []; }
    return g(rules.samePaper, "paper", "paper").concat(g(rules.sameClass, "cls", "class"));
  }

  /* ---- the seating search ------------------------------------------------------------------- */
  function random(seed) { /* mulberry32: the same lists must always give the same plan */
    return function () {
      seed = seed + 0x6D2B79F5 | 0;
      var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /* types: [{ cls, paper, n }]. Returns the type index in each seat (-1 = empty) and the clashes left. */
  function arrange(types, rooms, rules) {
    var reach = REACH[rules.reach], seats = [], index = new Map(), rnd = random(714);
    rooms.forEach(function (room, k) { usable(room).forEach(function (s) { index.set(k + "/" + s[0] + "/" + s[1], seats.length); seats.push({ k: k, r: s[0], c: s[1], nb: [] }); }); });
    seats.forEach(function (s, i) {
      reach.steps.forEach(function (d) {
        var j = index.get(s.k + "/" + (s.r + d[0]) + "/" + (s.c + d[1]));
        if (j !== undefined) { s.nb.push(j); seats[j].nb.push(i); }
      });
    });
    var clash = types.map(function (a) { return types.map(function (b) { return rules.samePaper && a.paper === b.paper || rules.sameClass && a.cls === b.cls; }); });
    var cap = rooms.map(places), orders = reach.colours.map(function (f) {
      var hue = seats.map(function (s) { return f(s.r, s.c, s.k); });
      var size = [0, 0, 0, 0]; /* biggest colour first, to meet the biggest group */
      hue.forEach(function (h) { size[h]++; });
      return seats.map(function (_, i) { return i; }).sort(function (a, b) { return size[hue[b]] - size[hue[a]] || hue[a] - hue[b] || a - b; });
    });
    var paperN = new Map(), classN = new Map();
    types.forEach(function (t) { paperN.set(t.paper, (paperN.get(t.paper) || 0) + t.n); classN.set(t.cls, (classN.get(t.cls) || 0) + t.n); });
    var ids = types.map(function (_, i) { return i; });
    function ranked(f) { return ids.slice().sort(function (a, b) { return f(types[a], types[b]) || types[b].n - types[a].n || a - b; }); }
    var lines = [
      ranked(function (a, b) { return paperN.get(b.paper) - paperN.get(a.paper) || byText(a.paper, b.paper); }),
      ranked(function (a, b) { return classN.get(b.cls) - classN.get(a.cls) || byText(a.cls, b.cls); }),
      ranked(function () { return 0; })
    ].map(function (rank) { return [].concat.apply([], rank.map(function (i) { return new Array(types[i].n).fill(i); })); });
    var starts = [];
    lines.forEach(function (line) { orders.forEach(function (order) { starts.push(place(line, order)); }); });
    starts.sort(function (a, b) { return a.clashes - b.clashes; });
    var best = starts[0];
    for (var s = 0; s < 4 && best.clashes; s++) improve(starts[s].in);
    return { seats: seats, in: best.in, clashes: best.clashes };

    function place(line, order) {
      var at = new Array(seats.length).fill(-1), used = cap.map(function () { return 0; }), p = 0, n = 0;
      order.forEach(function (i) { if (p < line.length && used[seats[i].k] < cap[seats[i].k]) { at[i] = line[p++]; used[seats[i].k]++; } });
      seats.forEach(function (s, i) { if (at[i] >= 0) s.nb.forEach(function (q) { if (at[q] >= 0 && clash[at[i]][at[q]]) n++; }); });
      return { in: at, clashes: n / 2 };
    }
    function improve(from) {
      var T = types.length, at = from.slice(), used = cap.map(function () { return 0; });
      at.forEach(function (t, i) { if (t >= 0) used[seats[i].k]++; });
      /* near[i * T + t]: how many neighbours of seat i would clash with type t */
      var near = new Int32Array(seats.length * T);
      function count(i, sign) { if (at[i] >= 0) seats[i].nb.forEach(function (q) { for (var t = 0; t < T; t++) if (clash[at[i]][t]) near[q * T + t] += sign; }); }
      function cost(i, t) { return t < 0 ? 0 : near[i * T + t]; }
      function hot() { var h = []; for (var i = 0; i < at.length; i++) if (cost(i, at[i])) h.push(i); return h; }
      for (var i = 0; i < at.length; i++) count(i, 1);
      var now = 0, tabu = new Int32Array(seats.length), since = 0;
      for (i = 0; i < at.length; i++) now += cost(i, at[i]) / 2;
      /* shortcut: a bounded swap search, it can miss a plan that exists (the page says so); a real solver if centres hit that */
      for (var step = 1; now > 0 && since < 1200 && step < 12000; step++, since++) {
        var h = hot(), a = h[Math.floor(rnd() * h.length)], x = at[a], pick = -1, low = Infinity, ties = 0;
        for (var b = 0; b < at.length; b++) {
          var y = at[b];
          if (y === x || tabu[b] > step) continue;
          if (y < 0 && seats[b].k !== seats[a].k && used[seats[b].k] >= cap[seats[b].k]) continue;
          var d = cost(a, y) + cost(b, x) - cost(a, x) - cost(b, y);
          /* neighbours swapping: each count above still sees the other's old occupant, of its own type */
          if (seats[a].nb.indexOf(b) >= 0) d += y < 0 ? -1 : 2 * clash[x][y] - 2;
          if (d < low) { low = d; pick = b; ties = 1; } else if (d === low && rnd() * ++ties < 1) pick = b;
        }
        if (pick < 0) continue;
        if (at[pick] < 0) { used[seats[a].k]--; used[seats[pick].k]++; }
        count(a, -1); count(pick, -1);
        at[a] = at[pick]; at[pick] = x;
        count(a, 1); count(pick, 1);
        now += low; tabu[a] = tabu[pick] = step + 4 + Math.floor(rnd() * 6);
        if (now < best.clashes) { best = { in: at.slice(), clashes: now }; since = 0; }
      }
    }
  }

  /* One slot: rooms open in the listed order, and another opens only when the ones so far cannot do it. */
  function seatSlot(slot, input, seatsOut) {
    var rows = input.candidates.filter(function (c) { return c.slot === slot.code; });
    var rooms = input.rooms.filter(function (r) { return r.off.indexOf(slot.code) < 0; });
    var types = [], byType = new Map(), groups = groupsOf(rows, input.rules);
    rows.slice().sort(function (a, b) { return byText(a.roll, b.roll); }).forEach(function (c) {
      var k = JSON.stringify([c.cls, c.paper]);
      if (!byType.has(k)) { byType.set(k, types.length); types.push({ cls: c.cls, paper: c.paper, n: 0, rolls: [] }); }
      var t = types[byType.get(k)]; t.n++; t.rolls.push(c.roll);
    });
    var first = 1, best = null, hopeless = tooBig(groups, rooms, input.rules.reach).length > 0;
    while (sum(rooms.slice(0, first), places) < rows.length) first++;
    for (var k = hopeless ? rooms.length : first; k <= rooms.length; k++) {
      var some = rooms.slice(0, k);
      if (k < rooms.length && tooBig(groups, some, input.rules.reach).length) continue;
      var a = arrange(types, some, input.rules);
      if (!best || a.clashes < best.clashes) best = a;
      if (!best.clashes) break;
    }
    var next = types.map(function () { return 0; });
    best.seats.forEach(function (s, i) {
      var t = best.in[i];
      if (t >= 0) seatsOut.push({ slot: slot.code, room: rooms[s.k].name, r: s.r, c: s.c, roll: types[t].rolls[next[t]++] });
    });
  }

  /* ---- the duty roster ---------------------------------------------------------------------- */
  function needed(n, rules) { return Math.max(rules.minPerRoom, Math.ceil(n / rules.perInvigilator)); }

  function allocate(input, seats) {
    var staff = input.staff, load = staff.map(function () { return 0; }), visits = staff.map(function () { return new Map(); });
    var bySlot = new Map();
    seats.forEach(function (s) { if (!bySlot.has(s.slot)) bySlot.set(s.slot, new Map()); var m = bySlot.get(s.slot); if (!m.has(s.room)) m.set(s.room, []); m.get(s.room).push(s.roll); });
    var paperOf = new Map(input.candidates.map(function (c) { return [c.slot + "\n" + c.roll, c.paper]; }));
    var jobs = input.slots.filter(function (s) { return bySlot.has(s.code); }).map(function (s) {
      var units = [];
      bySlot.get(s.code).forEach(function (rolls, room) {
        var papers = new Set(rolls.map(function (r) { return paperOf.get(s.code + "\n" + r); }));
        for (var n = 0; n < needed(rolls.length, input.rules); n++) units.push({ room: room, papers: papers, nth: n });
      });
      return {
        slot: s, units: units, on: new Set(),
        may: staff.map(function (p) {
          if (p.off.indexOf(s.code) >= 0) return [];
          return units.map(function (_, u) { return u; }).filter(function (u) { return !input.rules.ownPaper || !p.papers.some(function (x) { return units[u].papers.has(x); }); });
        })
      };
    });
    /* add one person to a slot, moving others between rooms if that is what it takes (Kuhn's matching) */
    function add(job, who, taken) {
      var tried = new Set();
      return (function go(p) {
        var us = job.may[p];
        for (var i = 0; i < us.length; i++) {
          var u = us[i];
          if (tried.has(u)) continue;
          tried.add(u);
          if (taken[u] === undefined || go(taken[u])) { taken[u] = p; return true; }
        }
        return false;
      })(who);
    }
    function fits(job, set) { var taken = []; return Array.from(set).every(function (p) { return add(job, p, taken); }); }

    /* Scarcest slot first; within it the least-loaded people first. That fills every duty that can be filled. */
    jobs.slice().sort(function (a, b) { return spare(a) - spare(b); }).forEach(function (job) {
      var taken = [];
      staff.map(function (_, i) { return i; }).sort(function (a, b) { return load[a] - load[b] || a - b; }).forEach(function (p) {
        if (job.on.size < job.units.length && add(job, p, taken)) { job.on.add(p); load[p] += job.slot.minutes; }
      });
    });
    function spare(job) { return job.may.filter(function (m) { return m.length; }).length - job.units.length; }

    /* Then hand duties over, directly, as a swap, or through one other person, while that evens out the minutes. */
    function trade(job, out, inn) { var s = new Set(job.on); s.delete(out); s.add(inn); return fits(job, s) ? s : null; }
    function better() {
      for (var a = 0; a < jobs.length; a++) for (var x of jobs[a].on) for (var z = 0; z < staff.length; z++) {
        if (jobs[a].on.has(z) || !jobs[a].may[z].length) continue;
        var d = jobs[a].slot.minutes, one = null;
        if (load[x] - load[z] > d) {
          one = trade(jobs[a], x, z);
          if (one) { jobs[a].on = one; load[x] -= d; load[z] += d; return true; }
        }
        for (var b = 0; b < jobs.length; b++) {
          if (b === a || !jobs[b].on.has(z)) continue;
          var e = jobs[b].slot.minutes;
          for (var y = 0; y < staff.length; y++) {
            if (jobs[b].on.has(y) || !jobs[b].may[y].length) continue;
            var gain = sq(load[z]) - sq(load[z] + d - e) + (y === x ? sq(load[x]) - sq(load[x] - d + e)
              : sq(load[x]) - sq(load[x] - d) + sq(load[y]) - sq(load[y] + e));
            if (gain <= 0) continue;
            if (one === null) one = trade(jobs[a], x, z) || false;
            if (!one) break;
            var two = trade(jobs[b], z, y);
            if (two) { jobs[a].on = one; jobs[b].on = two; load[x] -= d; load[z] += d - e; load[y] += e; return true; }
          }
        }
      }
      return false;
    }
    function sq(n) { return n * n; }
    while (better()) { /* each trade lowers the sum of squares, so this ends */ }

    /* Who goes to which room: every room gets its first person before any gets a second, so a shortage
     * leaves rooms thin before it leaves one empty. People are sent to the rooms they have seen least. */
    var duties = [];
    jobs.forEach(function (job) {
      var where = new Map(); /* person -> unit */
      function seek(u, tried) {
        function been(p) { return visits[p].get(job.units[u].room) || 0; }
        return Array.from(job.on).filter(function (p) { return job.may[p].indexOf(u) >= 0; }).sort(function (a, b) { return been(a) - been(b) || a - b; }).some(function (p) {
          if (tried.has(p)) return false;
          tried.add(p);
          if (where.has(p) && !seek(where.get(p), tried)) return false;
          where.set(p, u); return true;
        });
      }
      job.units.map(function (_, u) { return u; }).sort(function (a, b) { return job.units[a].nth - job.units[b].nth || a - b; }).forEach(function (u) { seek(u, new Set()); });
      Array.from(where).sort(function (a, b) { return job.units[a[1]].room === job.units[b[1]].room ? a[0] - b[0] : a[1] - b[1]; }).forEach(function (e) {
        var room = job.units[e[1]].room;
        visits[e[0]].set(room, (visits[e[0]].get(room) || 0) + 1);
        duties.push({ slot: job.slot.code, room: room, staff: staff[e[0]].code });
      });
    });
    return duties;
  }

  /* ---- making a plan ------------------------------------------------------------------------ */
  function code(text) { /* FNV-1a, six characters: tells two print-outs apart, it is not a security seal */
    var h = 0x811c9dc5;
    for (var i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    var s = "";
    for (var k = 0; k < 6; k++) { s += "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"[h & 31]; h = h >>> 5; }
    return s;
  }

  function generate(input) {
    var errors = [], seats = [];
    input.slots.forEach(function (s) {
      var n = input.candidates.filter(function (c) { return c.slot === s.code; }).length;
      var room = sum(input.rooms.filter(function (r) { return r.off.indexOf(s.code) < 0; }), places);
      if (n > room) errors.push("Slot " + s.code + " has " + plural(n, "candidate") + " but the rooms hold " + room + ". Short by " + (n - room) + ". No plan was made.");
    });
    if (errors.length) return { plan: null, errors: errors };
    input.slots.forEach(function (s) { if (input.candidates.some(function (c) { return c.slot === s.code; })) seatSlot(s, input, seats); });
    var plan = { version: 1, input: input, seats: seats, duties: allocate(input, seats) };
    plan.code = code(JSON.stringify(plan));
    return { plan: plan, errors: [] };
  }

  /* ---- checking a plan ---------------------------------------------------------------------- */
  function check(plan) {
    var input = plan.input, rules = input.rules, faults = [], conflicts = [], pairs = 0, rooms = [], short = [], impossible = [];
    var room = new Map(input.rooms.map(function (r) { return [r.name, r]; }));
    var cand = new Map(input.candidates.map(function (c) { return [c.slot + "\n" + c.roll, c]; }));
    var staff = new Map(input.staff.map(function (s) { return [s.code, s]; }));
    var slotOf = new Map(input.slots.map(function (s) { return [s.code, s]; }));
    var seated = new Set(), at = new Map(), cells = new Map();
    plan.seats.forEach(function (s) {
      var c = cand.get(s.slot + "\n" + s.roll), r = room.get(s.room), here = s.slot + "\n" + s.room, spot = here + "\n" + s.r + "\n" + s.c, name = s.room + " " + seatName(s.r, s.c) + " in slot " + s.slot;
      if (!c || !r) { faults.push(name + " holds somebody or some room that is not in the lists."); return; }
      if (seated.has(s.slot + "\n" + s.roll)) faults.push("Roll " + s.roll + " has two seats in slot " + s.slot + ".");
      if (at.has(spot)) faults.push(name + " is given to two candidates.");
      if (s.r < 0 || s.c < 0 || s.r >= r.rows || s.c >= r.cols || r.blocked.indexOf(seatName(s.r, s.c)) >= 0) faults.push(name + " is not a usable seat.");
      if (r.off.indexOf(s.slot) >= 0) faults.push(s.room + " is not available in slot " + s.slot + ".");
      seated.add(s.slot + "\n" + s.roll); at.set(spot, c);
      if (!cells.has(here)) cells.set(here, []);
      cells.get(here).push({ r: s.r, c: s.c, who: c });
    });
    cand.forEach(function (c, k) { if (!seated.has(k)) faults.push("Roll " + c.roll + " has no seat in slot " + c.slot + "."); });

    var on = new Map(), busy = new Set(), load = new Map(input.staff.map(function (s) { return [s.code, { staff: s, duties: [], minutes: 0 }]; }));
    plan.duties.forEach(function (d) {
      var s = staff.get(d.staff), here = cells.get(d.slot + "\n" + d.room), slot = slotOf.get(d.slot);
      if (!s || !here || !slot) { faults.push("A duty names a person, room or slot that is not in the plan."); return; }
      if (busy.has(d.slot + "\n" + d.staff)) faults.push(s.name + " has two duties in slot " + d.slot + ".");
      if (s.off.indexOf(d.slot) >= 0) faults.push(s.name + " is not available in slot " + d.slot + ".");
      if (rules.ownPaper && here.some(function (x) { return s.papers.indexOf(x.who.paper) >= 0; })) faults.push(s.name + " is watching their own paper in " + d.room + ", slot " + d.slot + ".");
      busy.add(d.slot + "\n" + d.staff);
      if (!on.has(d.slot + "\n" + d.room)) on.set(d.slot + "\n" + d.room, []);
      on.get(d.slot + "\n" + d.room).push(s);
      var l = load.get(d.staff); l.duties.push(d); l.minutes += slot.minutes;
    });

    input.slots.forEach(function (slot) {
      var rows = input.candidates.filter(function (c) { return c.slot === slot.code; });
      if (!rows.length) return;
      tooBig(groupsOf(rows, rules), input.rooms.filter(function (r) { return r.off.indexOf(slot.code) < 0; }), rules.reach).forEach(function (g) { g.slot = slot.code; impossible.push(g); });
      input.rooms.forEach(function (r) {
        var key = slot.code + "\n" + r.name, here = cells.get(key);
        if (!here) return;
        if (here.length > places(r)) faults.push(r.name + " holds " + here.length + " in slot " + slot.code + " but has " + places(r) + " places.");
        here.sort(function (a, b) { return a.r - b.r || a.c - b.c; });
        here.forEach(function (x) {
          REACH[rules.reach].steps.forEach(function (d) {
            var other = at.get(key + "\n" + (x.r + d[0]) + "\n" + (x.c + d[1]));
            if (!other || !(rules.samePaper || rules.sameClass)) return;
            pairs++;
            var why = [rules.samePaper && other.paper === x.who.paper && "paper " + other.paper, rules.sameClass && other.cls === x.who.cls && "class " + other.cls].filter(Boolean);
            if (why.length) conflicts.push({ slot: slot.code, room: r.name, a: { seat: seatName(x.r, x.c), who: x.who }, b: { seat: seatName(x.r + d[0], x.c + d[1]), who: other }, why: why.join(", ") });
          });
        });
        var want = needed(here.length, rules), have = on.get(key) || [];
        if (have.length < want) short.push({ slot: slot.code, room: r.name, need: want, have: have.length });
        rooms.push({ slot: slot, room: r, places: places(r), seats: here, need: want, staff: have });
      });
    });
    /* how many of the slots each person could have worked at all: the reason a low total is not unfair */
    var held = new Set(rooms.map(function (x) { return x.slot.code; }));
    load.forEach(function (l) {
      l.could = new Set(rooms.filter(function (x) {
        return l.staff.off.indexOf(x.slot.code) < 0 && !(rules.ownPaper && x.seats.some(function (y) { return l.staff.papers.indexOf(y.who.paper) >= 0; }));
      }).map(function (x) { return x.slot.code; })).size;
    });
    return { slots: held.size, faults: faults, conflicts: conflicts, pairs: pairs, impossible: impossible, short: short, rooms: rooms, load: Array.from(load.values()) };
  }

  /* The plan is only good for the lists it was made from. */
  function isStale(plan, input) { return JSON.stringify(plan.input) !== JSON.stringify(input); }

  function hours(m) { return (m >= 60 ? Math.floor(m / 60) + " h" : "") + (m % 60 || !m ? (m >= 60 ? " " : "") + m % 60 + " min" : ""); }

  var api = { TABLES: TABLES, REACH: REACH, readInput: readInput, generate: generate, check: check, isStale: isStale, ruleText: ruleText, seatName: seatName, rowName: rowName, hours: hours, plural: plural, byText: byText };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.Plan = api;
})(typeof self !== "undefined" ? self : this);
