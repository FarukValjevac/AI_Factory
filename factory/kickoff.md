# Kickoff

Formalities the owner settled before the first job. `factory kickoff` asks what is still open;
jobs do not start until every question in `factory/templates/kickoff.yml` has an answer here.

- **purpose** · What is the product, and who is it for? → A multi-agent factory that builds any kind of software with best practices, for the owner; decisions reach the owner on Telegram; results are verifiable _(2026-12-18, session)_
- **stack** · Which tech stack? → TypeScript on Node.js, Claude Code agents, hooks and skills _(2026-12-18, session)_
- **platforms** · Which platforms? → Command-line tool or library (plus a Claude Code plugin) _(2026-12-18, session)_
- **hosting** · Where does it run? → Local, and GitHub Actions for hands-off jobs _(2026-12-18, session)_
- **login** · How do users log in? → No login _(2026-12-18, session)_
- **privacy** · Which level of data protection? → No personal data in issues, commits, PRs or recorded output; only the owner's Telegram ID is allowlisted _(2026-12-18, session)_
- **languages** · Which interface languages? → English only _(2026-12-18, session)_
- **money** · Does it handle money or units? → Not relevant (API-equivalent cost figures only) _(2026-12-18, session)_
- **design** · How should it look? → Bare minimum _(2026-12-18, session)_
- **budget** · How much usage may it spend? → As set in factory/activation.yml _(2026-12-18, session)_
- **quality** · What must a pull request pass to merge? → CI + Reviewer + tests on critical logic; agent and skill changes also need an eval scorecard and the owner's approval _(2026-12-18, session)_
- **approvals** · What needs your approval? → Merges and product choices, as listed in factory/decisions.yml _(2026-12-18, session)_
- **license** · Which license? → MIT, public repository _(2026-12-25, repository)_
