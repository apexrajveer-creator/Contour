# Siidekick change log

Siidekick added these patches to your project, oldest first. Each one is saved as `.siidekick/<id>.patch`.
To undo a patch, run its revert command from the project root. Undo the newest first, because a later
patch can build on an earlier one.

## 1. Give workflow tokens read-only permissions

- Patch: `ci-security-1` from check `ci-security` (additive)
- Why: Adds a top-level permissions block so the GITHUB_TOKEN can only read the repo. A job that publishes, comments or pushes needs its own permissions block (for example contents: write) after this.
- Files: `.github/workflows/ci.yml`
- Revert: `git apply -R .siidekick/ci-security-1.patch`

## 2. Add security incident playbook

- Patch: `incident-playbook-1` from check `incident-playbook` (additive)
- Why: Adds SECURITY_PLAYBOOK.md with five headed response steps so the team knows what to do during a security incident.
- Files: `SECURITY_PLAYBOOK.md`
- Revert: `git apply -R .siidekick/incident-playbook-1.patch`
