"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../assets/plan.js");

/* All names, rooms and papers here are made up. */
const RULES = { title: "Test", reach: "all", samePaper: true, sameClass: true, ownPaper: true, perInvigilator: "20", minPerRoom: "1" };
const SLOT = "slot,date,start,end\nS1,2027-03-08,09:30,12:30\n";
const raw = (o) => ({ ...RULES, slots: SLOT, rooms: "", staff: "", candidates: "", ...o });
function people(groups, slot = "S1", from = 1) {   // [[class, paper, n], ...]
  let i = from, out = "";
  for (const [cls, paper, n] of groups) for (let k = 0; k < n; k++, i++) out += `R${i},Name ${i},${cls},${paper},${slot}\n`;
  return out;
}
const HEAD = "roll,name,class,paper,slot\n";
function make(o) {
  const r = P.readInput(raw(o));
  assert.deepEqual(r.errors, []);
  const g = P.generate(r.input);
  assert.deepEqual(g.errors, []);
  return g.plan;
}
const dice = (seed) => (n) => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) >>> 8) % n;   // repeatable random numbers
const fails = (o, re) => assert.match(P.readInput(raw(o)).errors.join("\n"), re);
const ROOM = "room,rows,columns,max,unusable seats,not in slots\n";

/* Brute force over every pair of seats: shares no code with the engine's neighbour tables. */
function bruteConflicts(plan) {
  const who = new Map(plan.input.candidates.map((c) => [c.slot + "/" + c.roll, c])), R = plan.input.rules;
  let n = 0;
  plan.seats.forEach((a, i) => plan.seats.slice(i + 1).forEach((b) => {
    if (a.slot !== b.slot || a.room !== b.room) return;
    const dr = Math.abs(a.r - b.r), dc = Math.abs(a.c - b.c);
    const near = R.reach === "side" ? dr === 0 && dc === 1 : R.reach === "cross" ? dr + dc === 1 : Math.max(dr, dc) === 1;
    const x = who.get(a.slot + "/" + a.roll), y = who.get(b.slot + "/" + b.roll);
    if (near && (R.samePaper && x.paper === y.paper || R.sameClass && x.cls === y.cls)) n++;
  }));
  return n;
}

/* ---- 1. "No conflicts" must be true, and never claimed when it is not ---- */
test("a solvable day comes out with no conflicts under each neighbour rule, by an independent count", () => {
  for (const [reach, groups] of [
    ["side", [["10A", "Maths", 18], ["11A", "Physics", 18]]],
    ["cross", [["10A", "Maths", 18], ["11A", "Physics", 18]]],
    ["all", [["9", "Eng", 9], ["10", "Maths", 9], ["11", "Phy", 9], ["12", "Chem", 9]]],
  ]) {
    const plan = make({ reach, rooms: ROOM + "H,6,6,,,\n", candidates: HEAD + people(groups) });
    assert.equal(bruteConflicts(plan), 0, reach);
    assert.equal(P.check(plan).conflicts.length, 0, reach);
    assert.deepEqual(P.check(plan).faults, []);
  }
});
test("the checker agrees with a brute-force count on random crowded plans", () => {
  const rnd = dice(5);
  let dirty = 0;
  for (let k = 0; k < 40; k++) {
    const g = Array.from({ length: 2 + rnd(3) }, (_, i) => ["C" + rnd(3) + i % 2, "P" + rnd(3), 3 + rnd(8)]);
    const plan = make({ reach: ["side", "cross", "all"][k % 3], sameClass: k % 2 === 0, rooms: ROOM + "A,4,5,,A1;B2,\nB,5,5,20,,\n", candidates: HEAD + people(g) });
    const c = P.check(plan);
    assert.equal(c.conflicts.length, bruteConflicts(plan));
    assert.deepEqual(c.faults, []);
    if (c.conflicts.length) dirty++;
  }
  assert.ok(dirty > 0 && dirty < 40, "the sample needs both clean and dirty plans, got " + dirty);
});
test("one paper in a full room is planned, reported as conflicts, and proved impossible", () => {
  const plan = make({ reach: "cross", rooms: ROOM + "H,3,3,,,\n", candidates: HEAD + people([["10A", "Maths", 9]]) });
  const c = P.check(plan);
  assert.equal(c.conflicts.length, 12);                                  // every pair in a 3x3 grid
  assert.deepEqual(c.impossible.find((g) => g.kind === "paper"), { kind: "paper", label: "Maths", n: 9, most: 5, slot: "S1" });
});
test("the impossibility proof is never raised for a group that does fit", () => {
  for (const [reach, n] of [["side", 6], ["cross", 5], ["all", 4]]) {
    const at = (k) => P.check(make({ reach, rooms: ROOM + "H,3,3,,,\n", candidates: HEAD + people([["10A", "Maths", k]]) }));
    assert.equal(at(n).conflicts.length, 0, reach); assert.equal(at(n).impossible.length, 0, reach);
    assert.ok(at(n + 1).conflicts.length > 0); assert.ok(at(n + 1).impossible.length > 0, reach);
  }
});
test("same class sitting different papers still counts, unless that rule is off", () => {
  const o = { reach: "side", rooms: ROOM + "H,1,2,,,\n", candidates: HEAD + people([["10A", "Maths", 1], ["10A", "Art", 1]]) };
  assert.equal(P.check(make(o)).conflicts[0].why, "class 10A");
  assert.equal(P.check(make({ ...o, sameClass: false })).conflicts.length, 0);
});
test("with both rules off nothing is checked, and the rule text is empty so the page cannot claim it", () => {
  const plan = make({ samePaper: false, sameClass: false, rooms: ROOM + "H,2,2,,,\n", candidates: HEAD + people([["10A", "Maths", 4]]) });
  assert.equal(P.check(plan).pairs, 0);
  assert.equal(P.ruleText(plan.input.rules), "");
});
test("a second room opens only when the first cannot hold a clean plan", () => {
  const two = ROOM + "H1,4,4,,,\nH2,4,4,,,\n";
  const used = (n) => new Set(make({ reach: "side", rooms: two, candidates: HEAD + people([["10A", "Maths", n]]) }).seats.map((s) => s.room)).size;
  assert.equal(used(8), 1);
  assert.equal(used(9), 2);
});

/* ---- 2. Nobody dropped, nobody squeezed in ---- */
test("too few places refuses the plan and says by how many", () => {
  const r = P.readInput(raw({ rooms: ROOM + "H,3,3,8,,\nX,9,9,,,S1\n", candidates: HEAD + people([["10A", "Maths", 9]]) }));
  const g = P.generate(r.input);
  assert.equal(g.plan, null);
  assert.match(g.errors[0], /9 candidates but the rooms hold 8\. Short by 1/);
});
test("max, unusable seats and rooms closed for a slot are honoured", () => {
  const plan = make({ rooms: ROOM + "Shut,9,9,,,S1\nH1,3,3,5,A1;b2,\nH2,3,3,,,\n", candidates: HEAD + people([["10A", "Maths", 5], ["11A", "Art", 5]]) });
  const c = P.check(plan);
  assert.deepEqual(c.faults, []);
  assert.equal(plan.seats.length, 10);
  assert.ok(plan.seats.every((s) => s.room !== "Shut"));
  assert.ok(plan.seats.filter((s) => s.room === "H1").length <= 5);
  assert.ok(!plan.seats.some((s) => s.room === "H1" && ["A1", "B2"].includes(P.seatName(s.r, s.c))));
});
test("the checker catches a plan that was tampered with or badly made", () => {
  const good = make({ rooms: ROOM + "H,4,4,,D4,\n", staff: "code,name,own papers,not in slots\nT1,Uma,,\nT2,Bo,Maths,\n", candidates: HEAD + people([["10A", "Maths", 3], ["11A", "Art", 3]]) });
  assert.deepEqual(P.check(good).faults, []);
  const broken = (f) => { const p = structuredClone(good); f(p); return P.check(p).faults.join("\n"); };
  assert.match(broken((p) => p.seats.pop()), /has no seat/);
  assert.match(broken((p) => { p.seats[1].r = p.seats[0].r; p.seats[1].c = p.seats[0].c; }), /given to two candidates/);
  assert.match(broken((p) => { p.seats[0].r = 3; p.seats[0].c = 3; }), /not a usable seat/);
  assert.match(broken((p) => p.duties.push(p.duties[0])), /two duties/);
  assert.match(broken((p) => { p.duties[0].staff = "T2"; }), /own paper/);
});
test("bad rows stop the import by line number instead of being skipped", () => {
  const rooms = ROOM + "H,5,5,,,\n";
  fails({ rooms, candidates: HEAD + "1,A,10A,Maths,S1\n1,A,10A,Art,S1\n" }, /line 3: roll 1 is already in slot S1 on line 2/);
  fails({ rooms, candidates: HEAD + "1,Rao, Uma,10A,Maths,S1\n" }, /line 2: has 6 cells but there are 5 headings/);
  fails({ rooms, candidates: HEAD + "1,A,10A,,S1\n" }, /line 2: no paper/);
  fails({ rooms, candidates: HEAD + "1,A,10A,Maths,S9\n" }, /slot “S9” is not in your slots/);
  fails({ rooms, candidates: HEAD + "1.23E+11,A,10A,Maths,S1\n" }, /digits are lost/);
  fails({ rooms, candidates: HEAD + '1,"A,10A,Maths,S1\n2,B,10A,Maths,S1\n' }, /line 2: a quotation mark is opened/);
  fails({ rooms, candidates: "1,A,10A,Maths,S1\n" }, /first row must be the headings/);
  fails({ rooms, slots: SLOT + "S2,2027-03-09,09:30,12:30\n", candidates: HEAD + "1,A,10A,Maths,S1\n1,B,10A,Art,S2\n" }, /roll 1 is “B, 10A” here but “A, 10A” on line 2/);
});
test("quotes, tabs, a byte-order mark, Windows line ends and Devanagari names all read", () => {
  const r = P.readInput(raw({ rooms: ROOM + "H,5,5,,,\n", candidates: '\uFEFFRoll No\tName\tClass\tSubject\tSession\tHouse\r\n1\t"Rao, Uma"\t10A\tMaths\ts1\tRed\r\n2\tउमा\t10A\tMaths\tS1\tRed\r\n' }));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.input.candidates.map((c) => c.name), ["Rao, Uma", "उमा"]);
  assert.match(r.warnings.join(), /not used: House/);
});

/* ---- 3. Two spellings of one paper must not hide a conflict ---- */
test("case and spacing are ignored; other look-alikes are named to the user", () => {
  const cand = HEAD + "1,A,10A,Maths,S1\n2,B,11A, maths ,S1\n";
  assert.equal(P.check(make({ reach: "side", rooms: ROOM + "H,1,2,,,\n", candidates: cand })).conflicts[0].why, "paper Maths");
  const w = P.readInput(raw({ rooms: ROOM + "H,5,5,,,\n", candidates: HEAD + "1,A,10-A,Maths,S1\n2,B,10A,Mathematics,S1\n3,C,10B,Art,S1\n" })).warnings.join("\n");
  assert.match(w, /papers are treated as different.*“Maths” and “Mathematics”/);
  assert.match(w, /classes are treated as different.*“10-A” and “10A”/);
  assert.doesNotMatch(w, /10B/);
  const short = P.readInput(raw({ rooms: ROOM + "H,5,5,,,\n", candidates: HEAD + "1,A,9,Phy,S1\n2,B,10,Physics,S1\n3,C,11,Eng.,S1\n4,D,12,English,S1\n5,E,8,Business Studies,S1\n6,F,7,Business Maths,S1\n" })).warnings.join("\n");
  assert.match(short, /“Phy” and “Physics”/); assert.match(short, /“Eng\.” and “English”/); assert.doesNotMatch(short, /Business/);
});
test("one room typed two ways is pointed out, because it would be filled twice", () => {
  const cand = HEAD + people([["10A", "Maths", 2]]);
  assert.match(P.readInput(raw({ rooms: ROOM + "Room 1,5,5,,,\nRoom1,5,5,,,\n", candidates: cand })).warnings.join(), /“Room 1” and “Room1” may be one room/);
  assert.deepEqual(P.readInput(raw({ rooms: ROOM + "Room 1,5,5,,,\nRoom 2,5,5,,,\n", candidates: cand })).warnings, []);
});
test("a roll such as 7E11 (class 7E) is a roll, and rolls that restart in each class are explained", () => {
  assert.deepEqual(P.readInput(raw({ rooms: ROOM + "H,5,5,,,\n", candidates: HEAD + "7E11,A,7E,Maths,S1\n" })).errors, []);
  fails({ rooms: ROOM + "H,5,5,,,\n", candidates: HEAD + "1,A,10A,Maths,S1\n1,B,11B,Physics,S1\n" }, /rolls restart in each class, put the class in front, like 11B-1/);
});

/* ---- 4. Dates, times and overlapping slots ---- */
test("ambiguous dates, 12-hour times and overlapping slots are refused", () => {
  const S = "slot,date,start,end\n";
  fails({ slots: S + "S1,03/08/2027,09:30,12:30\n" }, /could be read two ways/);
  fails({ slots: S + "S1,2027-02-30,09:30,12:30\n" }, /not a date/);
  fails({ slots: S + "S1,2027-03-08,11:00,2:00\n" }, /ends at or before it starts/);
  fails({ slots: S + "S1,2027-03-08,09:30,12:30\nS2,2027-03-08,12:00,13:00\n" }, /overlap/);
  assert.doesNotMatch(P.readInput(raw({ slots: S + "S1,2027-03-08,09:30,12:30\nS2,2027-03-08,12:30,13:00\n" })).errors.join(), /overlap/);
});

/* ---- 5. Invigilators ---- */
const STAFF = "code,name,own papers,not in slots\n";
test("need is the larger of the room minimum and one per so many candidates, rounded up", () => {
  const need = (n, per, min) => P.check(make({ reach: "side", samePaper: false, sameClass: false, perInvigilator: per, minPerRoom: min, rooms: ROOM + "H,9,9,,,\n", candidates: HEAD + people([["10A", "Maths", n]]) })).rooms[0].need;
  assert.equal(need(24, "12", "2"), 2); assert.equal(need(25, "12", "2"), 3); assert.equal(need(3, "12", "2"), 2); assert.equal(need(40, "20", "1"), 2);
});
test("a shortage is a named gap: nobody is doubled up or given their own paper to fill it", () => {
  const plan = make({ rooms: ROOM + "H1,2,2,,,\nH2,2,2,,,\n", samePaper: false, sameClass: false, staff: STAFF + "T1,Uma,maths,\nT2,Bo,,S1\nT3,Cy,,\n", candidates: HEAD + people([["10A", "Maths", 8]]) });
  const c = P.check(plan);
  assert.deepEqual(plan.duties.map((d) => d.staff), ["T3"]);
  assert.deepEqual(c.short, [{ slot: "S1", room: "H2", need: 1, have: 0 }]);
  assert.deepEqual(c.faults, []);
});
test("someone who can only take one room gets it, even when listed last", () => {
  const plan = make({ reach: "side", sameClass: false, samePaper: false, rooms: ROOM + "H1,1,1,,,\nH2,1,1,,,\n", staff: STAFF + "T1,Uma,,\nT2,Bo,Art,\n", candidates: HEAD + people([["10A", "Art", 1], ["11A", "Bio", 1]]) });
  assert.equal(P.check(plan).short.length, 0);
});
test("a shortage leaves rooms thin before it leaves one empty", () => {
  const plan = make({ minPerRoom: "2", samePaper: false, sameClass: false, rooms: ROOM + "H1,2,2,,,\nH2,2,2,,,\nH3,2,2,,,\n", staff: STAFF + "T1,Uma,,\nT2,Bo,,\nT3,Cy,,\nT4,Di,,\n", candidates: HEAD + people([["10A", "Maths", 12]]) });
  assert.deepEqual(P.check(plan).rooms.map((r) => r.staff.length), [2, 1, 1]);
});
test("people move round the rooms instead of keeping one", () => {
  const slots = "slot,date,start,end\n" + [1, 2, 3].map((d) => `S${d},2027-03-0${d},09:00,10:00`).join("\n");
  const plan = make({ slots, samePaper: false, sameClass: false, rooms: ROOM + "H1,1,2,,,\nH2,1,2,,,\nH3,1,2,,,\n", staff: STAFF + "T1,Uma,,\nT2,Bo,,\nT3,Cy,,\n", candidates: HEAD + [1, 2, 3].map((d) => people([["10A", "Maths", 6]], "S" + d)).join("") });
  assert.equal(new Set(plan.duties.map((d) => d.staff + d.room)).size, 9);
});
test("duty is balanced on minutes, not on the number of duties", () => {
  const slots = "slot,date,start,end\nL,2027-03-08,09:00,12:00\nM1,2027-03-09,09:00,10:30\nM2,2027-03-10,09:00,10:30\n";
  const candidates = HEAD + ["L", "M1", "M2"].map((s) => people([["10A", "Maths", 4]], s)).join("");
  const load = P.check(make({ slots, candidates, rooms: ROOM + "H,4,4,,,\n", staff: STAFF + "T1,Uma,,\nT2,Bo,,\n" })).load;
  assert.deepEqual(load.map((l) => l.minutes), [180, 180]);
  assert.deepEqual(load.map((l) => l.duties.length).sort(), [1, 2]);
});
test("on small rosters the balance matches the best that trying every roster finds", () => {
  const rnd = dice(9);
  let checked = 0;
  for (let k = 0; k < 60; k++) {
    const len = [60, 90, 120, 180], slots = "slot,date,start,end\n" + [0, 1, 2, 3].map((i) => `S${i},2027-03-0${i + 1},09:00,${10 + len[rnd(4)] / 60 - 1 | 0}:00`.replace(/,(\d):/, ",0$1:")).join("\n");
    const off = [0, 1, 2, 3].map(() => [0, 1, 2, 3].filter(() => rnd(4) === 0).map((s) => "S" + s));
    const plan = make({ slots, perInvigilator: "9", rooms: ROOM + "H1,1,2,,,\nH2,1,2,,,\n", samePaper: false, sameClass: false, staff: STAFF + off.map((o, i) => `T${i},N${i},,${o.join(";")}`).join("\n"), candidates: HEAD + [0, 1, 2, 3].map((s) => people([["10A", "Maths", 4]], "S" + s)).join("") });
    const c = P.check(plan), minutes = plan.input.slots.map((s) => s.minutes);
    let best = Infinity;
    (function go(s, load) {
      if (s === 4) { best = Math.min(best, load.reduce((t, x) => t + x * x, 0)); return; }
      const free = [0, 1, 2, 3].filter((p) => !off[p].includes(plan.input.slots[s].code)), n = Math.min(2, free.length);
      for (let m = 0; m < 16; m++) { const set = free.filter((p) => m >> p & 1); if (set.length === n && m === set.reduce((t, p) => t | 1 << p, 0)) go(s + 1, load.map((x, p) => x + (set.includes(p) ? minutes[s] : 0))); }
    })(0, [0, 0, 0, 0]);
    const got = c.load.reduce((t, l) => t + l.minutes * l.minutes, 0);
    assert.ok(got >= best); if (got === best) checked++;
  }
  assert.ok(checked >= 57, "best roster found in only " + checked + " of 60");
});
test("own papers that match nothing, and one name under two codes, are pointed out", () => {
  const w = P.readInput(raw({ rooms: ROOM + "H,4,4,,,\n", staff: STAFF + "T1,Uma,Mathss,\nT2,uma,,\n", candidates: HEAD + people([["10A", "Maths", 2]]) })).warnings.join("\n");
  assert.match(w, /keep nobody out of a room: Mathss/); assert.match(w, /“uma” appears under codes T1 and T2/);
  fails({ staff: STAFF + "T1,Uma,,S7\n" }, /“S7” in “not in slots” is not one of your slots/);
});

/* ---- 6. Out-of-date print-outs ---- */
test("any change to the lists or rules makes the plan stale; the same lists give the same plan and code", () => {
  const o = { rooms: ROOM + "H,6,6,,,\n", staff: STAFF + "T1,Uma,,\n", candidates: HEAD + people([["10A", "Maths", 5], ["11A", "Art", 5]]) };
  const plan = make(o), read = (x) => P.readInput(raw({ ...o, ...x })).input;
  assert.equal(P.isStale(plan, read({})), false);
  assert.deepEqual(make(o), plan);
  assert.equal(P.isStale(JSON.parse(JSON.stringify(plan)), read({})), false);
  for (const x of [{ candidates: o.candidates + "R99,New,10A,Maths,S1\n" }, { rooms: ROOM + "H,6,5,,,\n" }, { staff: STAFF + "T1,Uma,Art,\n" }, { reach: "side" }, { title: "Other" }]) assert.equal(P.isStale(plan, read(x)), true);
  assert.notEqual(make({ ...o, reach: "side", rooms: ROOM + "H,5,6,,,\n" }).code, plan.code);
});

test("a big centre (1,500 candidates, 45 rooms) plans cleanly in reasonable time", () => {
  const rooms = ROOM + Array.from({ length: 45 }, (_, i) => `R${i + 1},7,6,,,`).join("\n");
  const groups = Array.from({ length: 10 }, (_, i) => ["C" + i, "P" + (i % 5), 150]);
  const t = Date.now(), plan = make({ reach: "cross", rooms, candidates: HEAD + people(groups) });
  assert.equal(P.check(plan).conflicts.length, 0);
  assert.ok(Date.now() - t < 15000, Date.now() - t + " ms");
});

test("a clean plan that is known to exist is found, even in full rooms", () => {
  const rnd = dice(11);
  for (let i = 0; i < 60; i++) {
    const reach = ["side", "cross", "all"][i % 3], R = 3 + rnd(5), C = 3 + rnd(5), K = 1 + rnd(4);
    let candidates = HEAD, n = 0;
    for (let k = 0; k < K; k++) for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      const g = [c % 2, (r + c) % 2, (r % 2) * 2 + c % 2][i % 3];
      candidates += `${++n},N,C${g}${rnd(2)},P${g},S1\n`;
    }
    const c = P.check(make({ reach, rooms: ROOM + Array.from({ length: K }, (_, k) => `H${k},${R},${C},,,`).join("\n"), candidates }));
    assert.equal(c.conflicts.length, 0, reach + " " + R + "x" + C + "x" + K); assert.equal(c.impossible.length, 0);
  }
});
test("the worked example on the page gives exactly the figures the page states", () => {
  const html = require("node:fs").readFileSync(require("node:path").join(__dirname, "../index.html"), "utf8");
  const ex = (id) => new RegExp(`<pre id="ex-${id}"[^>]*>([^<]*)</pre>`).exec(html)[1];
  const c = P.check(make({ slots: ex("slots"), rooms: ex("rooms"), candidates: ex("candidates"), staff: ex("staff"), reach: "cross", perInvigilator: "4", minPerRoom: "2" }));
  assert.equal(c.conflicts.length + c.faults.length + c.short.length, 0);
  const s1 = c.rooms.find((r) => r.slot.code === "S1");
  assert.equal(s1.seats.length, 8);
  assert.deepEqual(s1.staff.map((s) => s.code).sort(), ["T2", "T3"]);
  assert.deepEqual(c.load.map((l) => l.minutes).sort((a, b) => a - b), [120, 180, 300]);
  assert.equal(c.load[0].could, 1);
});
