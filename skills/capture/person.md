# A person, or a hiring post by a person

1. From the post or profile, take only what it states: name, role, company, what they are hiring for or working on. If `cv` is set, read the CV file once per session. Then look in `<dataDir>/people.tsv` for the same name at the same company. If the person is already there (saved twice, or under another link), add nothing new: no row, no draft, no plan. Finish the item with `capture done`, name the row it belongs to in `--result`, and put what is next for that person in `--next`. In the summary for the user, say it in plain words ("You already have Jonas from 27 November"), not by row id.
2. Write a first-message draft to `<dataDir>/drafts/<id>-<name-slug>.md`:
   - Under 100 words for a connection note or DM; plain, specific, in the user's voice.
   - Open with the concrete thing in the post (the role, the problem they named), then one or two facts from the CV that match it, then one small ask.
   - Never claim anything the CV does not say. No flattery, no hype words.
   - Above the draft, one line: where to send it (DM, connection note, email if the post gives one).
3. Add the person:

   ```bash
   capture row people --name "..." --role "..." --company "..." --link "<post or profile>" --why "<one line: why this person, for this user>" --next-step "Send the draft" --next-date <YYYY-MM-DD> --draft "drafts/<file>.md" --brief "briefs/<company-slug>.md" --item <id>
   ```

   Pick a next date within a few days unless the post gives a deadline; with the Cockpit it is recomputed at the first send from the plan, so write the follow-up step as `When: day 7, if no reply`. Leave out a field the post does not state. When redoing a sent-back item, add `--replace` so the new values win. The line it prints ends with the row's id ("as P7"; with `--json` it is `row.id`): keep it for the next step.
4. **With the Cockpit installed**, give the same person a step plan. The Cockpit counts as installed when `cockpit state --json` (or `node "${CLAUDE_PLUGIN_ROOT}/cockpit/bin/cockpit.mjs" state --json`) answers without an error and its `dataDir` is the same folder as the `dataDir` of `capture config --json`. Then:
   - Follow steps 5 to 7 of [the lead skill](../lead/SKILL.md) for the plan and the links, with the person from step 3: use its id everywhere, and leave out step 7's `cockpit person add` and its `person update --draft` (the row and the draft already exist; never add a second row for the same person). Set the status with `cockpit person update <id> --status Drafted`.
   - The plan's first step carries the draft from step 2 in its fence, word for word.
   - Without the Cockpit, or when it answers with an error, skip this step: the item ends with the row and the draft, as before.
5. **The company and the people there.** Follow "The company and the people there" in [the lead skill](../lead/SKILL.md): a company brief from the company's own site and the post, and up to three more people from the post and the company's own team, about or careers pages. With the Cockpit, store them with `cockpit brief set` and `cockpit person add ... --brief ... --item <id>`. Without it, write the brief to `<dataDir>/briefs/<company-slug>.md` (lower case, every run of other characters a hyphen) and add each person with `capture row people ... --brief briefs/<company-slug>.md --item <id>`. Write the brief before step 3, so the poster's row names it too.
6. **A PhD opening** (a doctoral position, a research-group call). The application is the lead, whoever the contact is. The Cockpit counts as installed when `cockpit state --json` (or `node "${CLAUDE_PLUGIN_ROOT}/cockpit/bin/cockpit.mjs" state --json`) answers without an error and its `dataDir` is the same folder as the `dataDir` of `capture config --json`. Write a plan for the saved item (a file in the scratchpad) and store it with `cockpit lead plan set <id> --file <plan.md>` (`<id>` is the item's id, like `c3`):
   - one step for the application deadline, `When: by <D Mon YYYY>`, a real date from the posting (a position with no deadline gets "Check the deadline with the group" and no date);
   - one step per document the posting asks for (CV, motivation letter, transcripts, references, a research statement), each `Files:` naming it, `When:` a date before the deadline;
   - a step to write to the professor or the coordinator, which is the person's own plan and not repeated here when step 4 made one.
   Never write a document for the user in this step. Two people named on one post are both kept: run `capture row people` (or `cockpit person add`) once for each, with the same link and their own names. Without the Cockpit, or when it answers with an error, skip this step: the deadline and the documents go in `--next`.
7. `capture done <id> --kind person --verdict "<who, and why they matter, one sentence>" --next "Review and send the draft in drafts/<file>.md" --result "people.tsv, drafts/<file>.md"`. With the Cockpit, write `--result "people.tsv <person id>, drafts/<file>.md, step plan"` (and `, lead plan plans/<id>.md` for a PhD opening) and say in `--next` that the plan is on the Cockpit's People view. Either way, `--result` also names the brief (`briefs/<company-slug>.md`) and every other person added (`people.tsv P8, P9`), and the verdict follows the four parts: company, people, plan, role.

Never send the message, connect, follow or comment. The user does that.

If the post links to job postings, also take each one through [job.md](job.md) (hand over the posting with `capture send-job <id> --link <posting URL>`: the item's own link is the post) as part of this item, and list them in `--result`: that is the fourth part, the role, handed to career-ops. Without a posting, the verdict says in one sentence what the role is and whether it fits.
