# Exam seating plan & invigilation roster

A free, single-page tool that turns a candidate list and a room list into a checked exam seating
plan and a balanced invigilator roster, then prints the sheets for exam morning. Part of the
**Open MSME** family of free tools for micro and small businesses in India and the Philippines.

## What it does

- **Reads four lists**, pasted from a spreadsheet or opened as CSV: slots (sittings), rooms,
  candidates and invigilators. A row it cannot read stops the plan and is named by line number.
  No row is skipped quietly.
- **Seats every candidate** so that neighbours do not share a paper or a class. You choose which
  seats count as neighbours: beside; beside, front and back; or all eight around. Room capacity, an
  optional maximum, unusable seats and closed rooms are honoured. Rooms open in your order, and
  another opens only when the ones so far cannot give a clean plan.
- **Checks the finished plan separately.** The check reads the seats back and looks at every
  neighbouring pair, so "no neighbour conflicts" does not rest on the search being right. If a paper
  is simply too big for the rooms, the tool shows the count that proves it.
- **Shares out invigilation** by total minutes on duty, not by number of duties. Nobody gets two
  rooms at once, a slot they cannot work, or (if the rule is on) a room where their own paper is
  being sat. A duty nobody can take is shown as **SHORT**, never filled by breaking a rule.
- **Prints** room charts, door lists, desk slips and the duty roster. Sheets with a known problem are
  stamped **DRAFT**. Change any list or rule and printing is blocked until you make the plan again.
  Every sheet carries the plan code, so sheets from two different plans can be told apart.

## Who it's for

Schools, colleges and coaching centres that run exams or mock tests on their own premises.

## The rules it uses

**No law or board rule is built in.** Seating and invigilation norms belong to the body whose exam
it is. The tool checks the rule you pick, and the two invigilator numbers start empty.

| Setting | Where it comes from | Published example, for reference only |
|---|---|---|
| Neighbours must not share a paper or class | Your choice | none quoted |
| Candidates per room (`max`) | You enter it | "A maximum of 24 candidates shall be allowed in a room" (DSSSB, below) |
| Invigilators per room | You enter two numbers | Two in each room of 24, and two for every 24 in larger halls (DSSSB). That is 12 per invigilator, at least 2 per room |
| Nobody watches their own paper | A tick box, on by default | "Subject teachers shall not be posted as invigilators" where their subject is being written (NITTTR, below) |

Sources, read on 22 December 2026:

- Delhi Subordinate Services Selection Board, *Instructions for Centre Superintendent*,
  F.55(1223)/DSSSB/Exam/2016, dated 2 March 2017. It was written for one recruitment exam.
  <https://dsssb.delhi.gov.in/sites/default/files/DSSSB/important-news/cent_supdt_new_instructions.pdf>
- NITTTR Chandigarh, guidelines for invigilators, undated. They apply to that institute's own exams.
  <https://nitttrchd.ac.in/studentcorner/roles_invigilator.php>

Neither binds your school. No Philippine source was found for these numbers. Check the current rules
of your board, university or school.

## Install and run

A static page: no build step, no dependencies, no network calls.

```sh
git clone https://github.com/sreenivas-sadhu-prabhakara/exam-seating-plan-invigilation-roster.git
cd exam-seating-plan-invigilation-roster
python3 -m http.server 20714
```

Open <http://127.0.0.1:20714/>. Run the tests with `node --test` (Node 18 or later).

## List formats

These headings are this tool's own. Columns can be in any order, and columns it does not use are
named on the page.

| List | Headings | Optional |
|---|---|---|
| Slots | `slot,date,start,end` | |
| Rooms | `room,rows,columns` | `max`, `unusable seats`, `not in slots` |
| Candidates | `roll,class,paper,slot` | `name` |
| Invigilators | `code,name` | `own papers`, `not in slots` |

Dates must be written 2027-03-08, because 03/08/2027 means March in one country and August in
another. Put several values in one cell with `;` between them. A worked example with made-up people
is on the page under **Example & limits**, and the tests hold its figures to the text.

## Scope and accuracy

- **"No neighbour conflicts" covers only the rule you chose.** It is not a finding that the exam meets
  your board's requirements.
- **The seating search is limited.** It found every one of several thousand test layouts known to have a
  clean plan, but those layouts were regular. In an awkward room it can miss one, and it says "one may
  exist". When conflicts remain, their number is not proved to be the lowest possible.
- **The duty balance is very good, not proved best.** On small rosters it matched an exhaustive search in
  almost every test. It does not know about duties in earlier exams.
- **Spelling matters.** "Maths" and "Mathematics" are two papers to the tool. Capitals and spaces are
  ignored and likely look-alikes are pointed out, but you must read the warning.
- **Seats are settled before duties.** A duty shown as SHORT because of the own-paper rule might be
  filled under a different seating. The tool does not go back and try one.
- **There is no backup file.** Keep your own spreadsheets: the browser copy can be cleared.
- **An aisle does not separate neighbours.** An empty or unusable seat does.
- **It does not** place one person in a chosen seat, plan extra time, check that two duties close
  together leave time to change rooms, name reserves, or run past midnight.
- **A changed list means a new plan,** and most seats can move. Finish the lists before printing.
- Slots may not overlap. Papers that run at the same time go in one slot, even if one ends earlier.
  Everyone in the slot is then counted as on duty until the slot ends.

## Where the lists live

In this browser's local storage, on this device. Nothing is sent and nothing syncs. Anyone who can use
this browser profile can read the names and rolls, and so can any other page served from the same web
address. Use **Clear all lists and the plan** on a shared computer. Door lists and room charts show names
in public: leave the name column out to print rolls only.

## Related Open MSME tools

- [Blueprint question-bank tagger and paper generator](https://sreenivas-sadhu-prabhakara.github.io/blueprint-question-bank-tagger-paper/)
- [Offline phone-camera OMR scanner and grader](https://sreenivas-sadhu-prabhakara.github.io/offline-phone-camera-omr-scanner-grader/)
- [All Open MSME tools](https://sreenivas-sadhu-prabhakara.github.io/openmsme/)

MIT licensed.
