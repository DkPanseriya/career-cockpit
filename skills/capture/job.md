# A job posting

**career-ops is set** (`careerOps` is not null in `capture config --json`):

1. `capture send-job <id>`; when the saved item is a post that names the posting, `capture send-job <id> --link <posting URL>` (without `--link` it refuses a post link and lists the links in the text). It hands the link, with the user's note, to career-ops' own inbox and checks that it arrived. If it fails, stop on this item and tell the user what it printed.
2. Do not evaluate the job yourself and do not imitate career-ops' report. career-ops evaluates it when its inbox is processed.
3. `capture done <id> --kind job --verdict "Handed to career-ops for a full evaluation." --next "Open career-ops in Claude Code and ask it to work through its inbox; the report follows." --result "career-ops inbox"`. If the user's note asks something the posting answers plainly (a deadline, a city), add it to the verdict.

**career-ops is not set:**

1. Read the posting. If `cv` is set, read the CV file once per session.
2. Give a short, honest verdict: does it fit, the strongest match, the biggest gap, and anything that rules it out (place, language, level, deadline). Two sentences at most. Without a CV, describe the role and say that a CV file would allow a fit verdict (`capture config set cv <file>`).
3. Next step: apply (by when), ask someone something, or skip and why.
4. `capture done <id> --kind job --verdict "..." --next "..."`.

A posting that is closed or gone: say so in the verdict; next step "None, the posting is closed".
