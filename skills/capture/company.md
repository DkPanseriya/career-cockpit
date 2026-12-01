# A company, or a list of companies

1. Take every company the item names. For a long list, keep all of them; do not choose for the user.
2. For each one, using only what the source or the company's own site states:

   ```bash
   capture row companies --name "..." --link "<company site or careers page>" --line "<one line: what they do, where, and why it may matter to the user>" --item <id>
   ```

   No site found: leave out `--link`. Nothing known beyond the name: leave out `--line`.
3. **For the one or two companies that stand out** (or the only one), write a company brief and look for people there worth a message, as "The company and the people there" in [the lead skill](../lead/SKILL.md) says: the company's own site only, each fact with the page it was read on, "Not stated." where it says nothing, at most three people from its own team, about or careers pages, none when it names none, never a people-search site or a social network's search. With the Cockpit: `cockpit brief set --company "..." --file <brief> --json` and `cockpit person add ... --status Identified --brief briefs/<company-slug>.md`. Without it: the brief in `<dataDir>/briefs/<company-slug>.md`, the people with `capture row people ... --brief briefs/<company-slug>.md --item <id>`.
4. `capture done <id> --kind company --verdict "<how many companies, and the one or two that stand out for this user>" --next "<e.g. look at the careers pages of X and Y>" --result "companies-seen.tsv (<n> rows), briefs/<slug>.md, people.tsv <ids>"`.

If a careers page shows an open job that fits the user's note, mention it in the verdict; take it through [job.md](job.md) only when the note asks for jobs.
