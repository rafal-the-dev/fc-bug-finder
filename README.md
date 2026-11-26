# FC Bug Finder

Find your next open-source contribution: discover the 10 newest unassigned bug reports across popular JavaScript and TypeScript repositories, with npm download statistics.

## Getting started

Requires Node.js 22+ and a GitHub token with read access to public repositories. Requires pnpm 10 (pinned to 10.11.0 in package.json). Enable Corepack with `corepack enable` if needed, then run `pnpm install --frozen-lockfile`. The project has no external runtime dependencies.

1. Copy `.env.example` to `.env`.
2. Set `GITHUB_TOKEN` in `.env` using a token from https://github.com/settings/tokens. Do not grant write permissions or commit the token.
3. Run `pnpm start`.

The terminal displays a summary and links. The full report is written to `bugs-report.json` in the working directory, including issue descriptions, labels, download periods, repository statistics and warnings.

## Default filters

| Filter | Default |
| --- | --- |
| Languages | JavaScript and TypeScript |
| GitHub stars | >= 1,000 |
| Forks | >= 100 |
| Weekly npm downloads | >= 10,000 |
| Open issues | Required |
| Unassigned | Required |
| Confirmation label | Not required |
| Recent activity | Push within 90 days |
| Candidate repositories | Top 50 by stars per language |
| Results | 10 newest, globally within scanned candidates |

Edit the exported `config` object in `src/index.mjs` to customize these settings.

## How it works

Searches GitHub public repositories, checks license metadata and npm package metadata against repository identity, verifies weekly downloads, then retrieves open issues and filters bug labels. The highest-download matching package is used as the repository's popularity signal. Results are sorted by issue creation time.

## Limitations

This is a bounded scan, not a global GitHub search. Results may be fewer than ten. License metadata does not independently establish OSI approval. Package discovery is heuristic (root and up to 30 directories under `packages/`); other layouts may be missed. Download counts are not unique users and may include CI traffic. Open/unassigned issues may already have a fix or linked PR; reproduction and maintainer confirmation are not verified. Label naming varies between repositories. API limits or failures can produce partial results; exit code 2 indicates warnings, 1 indicates a fatal error, 0 indicates completion without recorded warnings. No code from scanned repositories is executed.

## GitHub Actions

CI checks syntax and runs unit tests on pushes and pull requests. The **Scan open-source bugs** workflow can be started manually in the Actions tab and uploads the JSON report as an artifact. It uses the built-in read-only GitHub token; API or organization restrictions may affect coverage. Reports may contain public issue text from third parties; review before redistributing.

## Development

```sh
pnpm run check
pnpm test
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines. Licensed under [MIT](LICENSE).
