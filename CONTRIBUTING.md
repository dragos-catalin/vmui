# Contributing

Vatra (vmui) is a self-hosted smart-home hub and multi-cloud VM control plane.
The source is public at <https://github.com/dragos-catalin/vmui> and the hub is
licensed under the GNU AGPL-3.0 (see [LICENSE](LICENSE)).

## Getting set up

Requires Node >= 24 and pnpm 12.

```powershell
pnpm install
pnpm keygen          # prints a VMUI_MASTER_KEY; copy it into .env (from .env.example)
pnpm dev             # http://127.0.0.1:3737
```

## Before you open a pull request

Run the same gates CI runs (`.github/workflows/ci.yml`):

```powershell
pnpm lint
pnpm typecheck       # tsgo --noEmit
pnpm test            # Vitest
pnpm test:e2e        # Playwright (spawns the dev server)
pnpm build           # must pass before a release
```

- Touched `messages/*.json`? Also run `node scripts/check-messages.mjs`
  (every key must exist in both `en` and `ro`).
- Added or bumped a dependency? Regenerate the notices with
  `node scripts/notice.mjs` — CI runs `node scripts/notice.mjs --check`.
- Regenerate the SBOM with `pnpm sbom:generate` if the dependency tree changed.

## Commits

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org)
(`feat:`, `fix:`, `docs:`, `chore:`, … with an optional scope, e.g.
`fix(devcloud): …`). The rule set lives in `commitlint.config.mjs`.

## Licences

By submitting a contribution you agree to license it under the project's licence
(AGPL-3.0). Do not add a dependency whose licence falls in the **Forbidden**
bucket of [docs/legal/license-policy.md](docs/legal/license-policy.md) without an
owner decision; a licence in the **Review** bucket needs one too.

## Security

Report vulnerabilities as described in [SECURITY.md](SECURITY.md), not in a
public issue.
