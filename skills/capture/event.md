# An event

1. Find the organiser's own page (the event site, the organiser's Luma or Meetup page). A shared post or a listing site is a pointer to it, not the source.
2. Check there: name, date, city (and venue), entry fee, who may enter (open, registration, application, invite only, students only, sold out), and the registration deadline.
3. Add the event:

   ```bash
   capture row events --name "..." --date <YYYY-MM-DD> --city "..." --fee "free | 25 EUR | ..." --entry "registration" --deadline <YYYY-MM-DD> --link "<organiser page>" --verified "organiser page" --item <id>
   ```

   - A fact you could only find on a third-party page: still record it, and set `--verified "unverified: <which page>"`.
   - A fact you found nowhere: leave that field out.
   - A programme or call with no further date to act on (closed, already over, no next round) must not sit as live. `capture row events` cannot set a status, so with the Cockpit, right after it run `cockpit event update <event id> --status Archived`. Without the Cockpit, say in the verdict that it is closed and that there is nothing to do. A programme the user could still apply to stays as it is (Watching).
   - The line it prints ends with the row's id ("as E3"; with `--json` it is `row.id`): keep it for the next step.
4. **With the Cockpit installed** (`cockpit state --json`, or `node "${CLAUDE_PLUGIN_ROOT}/cockpit/bin/cockpit.mjs" state --json`, answers without an error and its `dataDir` is the same folder as the `dataDir` of `capture config --json`), judge the same event as step 4 of [the events skill](../events/SKILL.md) describes, and store the score on the row from step 3:

   ```bash
   cockpit event score <event id> <1-10> --why "<the upside, and what holds it back>"
   ```

   Without the Cockpit, or when it answers with an error, skip this step.
5. **A programme or fellowship the user could apply to** (not a talk or a meetup to attend). The Cockpit counts as installed when `cockpit state --json` (or `node "${CLAUDE_PLUGIN_ROOT}/cockpit/bin/cockpit.mjs" state --json`) answers without an error and its `dataDir` is the same folder as the `dataDir` of `capture config --json`. Then write a short plan for the saved item itself (plan file in the scratchpad, any folder) and store it:

   ```markdown
   # <programme name>

   ## Action plan

   ### 1. Check eligibility and terms
   - When: now
   - Link: <organiser page>
   One line on who may apply and what the programme gives, as the page states it ("Not stated." where it says nothing).

   ### 2. Prepare the documents
   - When: by <D Mon YYYY>
   - Files: <what it asks for, e.g. CV; motivation letter; two references>

   ### 3. Submit the application
   - When: by <deadline as D Mon YYYY>
   ```

   ```bash
   cockpit lead plan set <id> --file <plan.md>
   ```

   The deadline must be a real date from the organiser's page, written as a day in a `When` line; the Cockpit then shows it as the lead's day on Today. Use the deadline for step 3 and a date of your own, a week or two before, for step 2. The first step is the user's own when it says `now`. Never write the application itself. Without the Cockpit, or when it answers with an error, skip this step: the deadline and the documents go in `--next`.
6. `capture done <id> --kind event --verdict "<what it is, when and where, and whether it is worth it for this user, given their note>" --next "<register by <date>, or skip>" --result "events.tsv"`. With the Cockpit, write `--result "events.tsv <event id>, score"` (and `, lead plan plans/<id>.md` when step 5 made one) and put the score in the verdict ("scored 7 of 10: ...").

Never register, buy a ticket or RSVP. The user does that.
