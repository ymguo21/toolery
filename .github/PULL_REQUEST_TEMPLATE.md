<!-- Adding your tool to docs/community-tools.md? Only the first section and the tool checklist apply. -->

## What and why

<!-- What this changes and why. Link the issue it addresses. -->

## How it was tested

<!-- Tests added or changed, and what you ran by hand (development host, app). -->

## Checklist

- [ ] `npm run typecheck` and `npm test` pass
- [ ] For app changes: `swift build` and `swift test` pass in `apps/macos`
- [ ] Behaviour changes come with tests
- [ ] Docs and READMEs affected by the change are updated

For a community tool listing:

- [ ] `toolery check` reports no problems and `toolery build` succeeds
- [ ] The tool's repository has a README that explains what it does and the actions it declares
- [ ] The tool declares only the actions its view uses
