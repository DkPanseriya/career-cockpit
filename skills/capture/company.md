# A company, or a list of companies

1. Take every company the item names. For a long list, keep all of them; do not choose for the user.
2. For each one, using only what the source or the company's own site states:

   ```bash
   capture row companies --name "..." --link "<company site or careers page>" --line "<one line: what they do, where, and why it may matter to the user>" --item <id>
   ```

   No site found: leave out `--link`. Nothing known beyond the name: leave out `--line`.
3. **For the one or two companies that stand out** (or the only one), write a company brief and look for people there worth a message, as "The company and the people there" in [the lead skill](../lead/SKILL.md) says: the company's own site only, each fact with the page it was read on, "Not stated." where it says nothing, at most three people from its own team, about or careers pages, none when it names none, never a people-search site or a social network's search. With the Cockpit: `cockpit brief set --company "..." --file <brief> --json` and `cockpit person add ... --status Identified --brief briefs/<company-slug>.md --item <id>` (`<id>` is the saved item: it joins every row to the lead in the Cockpit). Without it: the brief in `<dataDir>/briefs/<company-slug>.md`, the people with `capture row people ... --brief briefs/<company-slug>.md --item <id>`.
4. **With the Cockpit installed**, give the saved item a plan of its own. The Cockpit counts as installed when `cockpit state --json` (or `node "${CLAUDE_PLUGIN_ROOT}/cockpit/bin/cockpit.mjs" state --json`) answers without an error and its `dataDir` is the same folder as the `dataDir` of `capture config --json`. Write a short plan (a file in the scratchpad) and store it with `cockpit lead plan set <id> --file <plan.md>` (`<id>` is the item's id, like `c3`):
   - Step 1: who to contact first, by when (`When: by <D Mon YYYY>`, a week or so out), with the person's name and the page that names them; a company with no person named gets "Look at the careers page again" on a day a month out.
   - Step 2: what to send or check next, `When: day 7, if no reply` or a date.
   Steps are written as in [the lead skill](../lead/SKILL.md) step 5 and `cockpit/DATA.md` (plans/<name>.md). When a person was added with a plan of their own (`cockpit plan set`), the lead plan only covers what is not about that person: do not write the same steps twice. Without the Cockpit, or when it answers with an error, skip this step: the first contact and the day go in `--next`.
5. `capture done <id> --kind company --verdict "<how many companies, and the one or two that stand out for this user>" --next "<e.g. look at the careers pages of X and Y>" --result "companies-seen.tsv (<n> rows), briefs/<slug>.md, people.tsv <ids>"`. If step 4 made a lead plan, add `, lead plan plans/<id>.md` to `--result`.

If a careers page shows an open job that fits the user's note, mention it in the verdict; take it through [job.md](job.md) only when the note asks for jobs.
