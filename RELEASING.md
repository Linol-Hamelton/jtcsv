# Releasing JTCSV

This is the current release procedure for the six public packages in this
repository. It replaces historical 3.2/@jtcsv release instructions. Changing
versions, committing, publishing, tagging, deprecating or removing a release
requires an explicit operator decision; verification commands do none of these.

## Current State And Compatibility

All six packages were published on 7 December 2026: core6.0.0, codemod0.3.0,
engine4.4.0, Excel4.0.0 and React/Vue2.0.0. Each exact version is available from
the public registry and is its package's `latest` tag. The downloaded archives
match the reviewed local bytes; two registry signatures per package were verified.
Registry-only consumer checks passed with React18 and React19/patched Vue,
including external types, integrations and production audit0. Build provenance
metadata is absent; registry signatures are not build attestations.

Before choosing release versions, review the actual compatibility changes:

- Root conversion has no mandatory third-party runtime dependencies. The CLI's
  optional `tinyglobby` installs by default unless omitted.
- Previously accepted no-op options can now reject explicitly. Consult the
  runtime-options table and API tests rather than assuming every change is patch-safe.
- Vue's supported peer floor is now3.5.42 because older matching server-renderer
  versions trigger GHSA-g2v6-rqmx-r4w6. This is a breaking peer restriction.
- The Excel adapter has a direct exact dependency on the new local
  `jtcsv-exceljs@4.4.0`, not an automatically installed official ExcelJS peer.
  An application's separate official `exceljs` import is not the same module.
- Node18.17+ workbook/CSV/streaming APIs are preserved in the security backport;
  stale upstream browser `dist/*` bundles and arbitrary native-zlib controls are
  not supplied. Supported ZIP options and types are explicit.
- Deprecated aliases remain in6.0. No removal version is scheduled; a future
  major must announce a migration before removal.

Do not silently package these compatibility restrictions as an ordinary patch.
Local manifests identify the published cohort. Preparation notes preserved in
packaged changelogs describe the pre-publication snapshot; the current release
status is recorded here and in `audit.md`. The supported runtime matrix is
Node22/24/26, with Node18.17/20 retained as legacy compatibility checks. The
minimum `engines.node` remains >=18.17.0. Release tooling
uses Node24/npm11, independently of public runtime support.

## Public Package Boundaries

| Package | Role |
|---|---|
| `jtcsv` | Core, CLI, Node/browser entries and import inspection |
| `jtcsv-codemod` | Explicitly supported source migrations |
| `jtcsv-exceljs` | Source-provenanced Node ExcelJS security backport |
| `jtcsv-excel` | Excel integration using the exact backport dependency |
| `jtcsv-react` | Headless React helpers and checked import workflow |
| `jtcsv-vue` | Vue helpers, plugin/directive and checked import workflow |

Private `@jtcsv/*` workspaces are not public release targets. The `@jtcsv` npm
scope is not assumed to be owned by this project. Check actual ownership and
trusted-publisher configuration separately for every intended public package.

## Record And Review Release Intent

Record consumer-visible changes using the repository's Changesets configuration,
then review their bump levels and peer/dependency implications. Only run version
application, commits and publication after the operator has authorized them.

For the 7 December release, the six versions/changelogs and internal dependencies
have already been applied explicitly. There are no pending changesets. Do not
run `changeset version` or add duplicate bump intents merely to silence
`changeset status` while the worktree is dirty; that would create a different
release. Private workspaces remain excluded from publication, with peers aligned
to the staged core major for workspace graph validation.

`npm run release:version` applies version intents; it is a mutating release step,
not a validation command. After it runs, inspect versions, changelogs, exact
internal dependency versions and the planned dist-tag before building again.
Use the resulting exact version in post-publish verification, not an old example
number copied from documentation.

### Stable And Prerelease Channels

Stable versions use `latest`. This repository's explicit prerelease command
publishes to `next`, so active `.changeset/pre.json` must have `mode: "pre"`,
`tag: "next"`, and the version's first prerelease identifier must also be `next`.
For example, `6.0.0-next.0` belongs to that channel. Other prerelease identifiers
are still recognized as prereleases, but cannot silently use this `next` policy.

`npm run prerelease:check` rejects invalid SemVer, any prerelease without matching
state, stale/exit state, a stable version with lingering prerelease state, and a
mismatched tag. Build metadata alone, such as `5.0.1+build.2`, is not a prerelease.
It does not inspect or modify live npm dist-tags. Do not bypass the guard by
renaming a prerelease or weakening the allowed tag during publication.
Stable/beta commands additionally call the guard with `--channel=stable` or
`--channel=next` before building. Active Changesets pre mode supplies its own
`next` tag: do not also pass `changeset publish --tag next`, which Changesets
rejects while pre mode is active. The workflow's plain `changeset publish`
likewise derives its prerelease tag from the reviewed state.

## Build And Verify Before Publication

Install locked development dependencies and the pinned browser binaries. Do not
download or replace tools during a publish hook:

```bash
node node_modules/playwright/cli.js install chromium firefox webkit
npm run build
npm run prepublishOnly
npm run verify:p1
npm run examples:smoke
npm run site:build
```

CI installs browser system dependencies using Playwright's `--with-deps` option.
These commands verify/build locally; they do not publish. Registry or audit
transport failures fail closed. An offline artifact run does not replace audit.

### Immutable Build Checks

Build synchronizes CLI/browser version constants, generates declarations and
bundles, then records source/output fingerprints. `verify:build` rejects changed
inputs, missing/modified outputs, and linked sources/artifacts. The read-only
`verify:cli-version` rejects stale constants without repairing them during publish.

Publish hooks never clean or rebuild shared `dist`: Changesets may launch package
publishes concurrently. Each companion delegates its prepublish hook to root
validation, using `test:types:built` rather than declaration emission. Tests use
isolated temporary paths. Do not edit/build the workspace during publication.
Packaging respects npm9's prepare/ignore-scripts behavior and does not install
Git hooks or change Git configuration. A stale build requires an explicit rebuild.

### Installed Tarball Gate

CI also runs `node scripts/verify-registry-packages.js` on every Node matrix
entry, plus `--frameworks=react19-vue35` on Node26. This gate installs actual
published packages from the public registry outside the workspace and checks
registry signatures, pinned integrity, entrypoints, CJS/ESM/CLI/workers,
integrations, strict external types and production audit. Registry failures
fail the gate. It complements local tarball checks.

The published cohort is pinned in `scripts/fixtures/published-packages.json`;
update it only after verifying a future publication. An unpublished workspace
version bump does not change the pinned cohort automatically. Documentation/CI
changes do not require another npm release. In particular, the README's Node26
claim is newer than the immutable 6.0.0 tarball: exact local-vs-published archive
comparison must use the matching release checkout (`169b335` for this cohort),
while the registry consumer gate verifies the pinned published packages directly.

`npm run verify:packages -- --audit` packs all six public packages with lifecycle
scripts disabled and installs their tarballs together outside the monorepo. It
rejects workspace links, missing targets/assets, substituted packages and legacy
Excel dependency nodes. It checks CJS/ESM calls, CLI, real Node/browser workers,
Excel streaming/ZIP64, actual framework hooks and strict external NodeNext types.
Build fingerprints are rechecked after consumers run.

Production audit includes public runtime/peer dependencies, not development
tooling. `--offline` is allowed for artifact checks only, never with `--audit`.
The alternate `--frameworks=react19-vue35` profile checks exact React19.3.1 and
minimum patched Vue3.5.42, separately from workspace React18.3.1. A successful
audit is a time-specific advisory check, not proof of no unknown vulnerabilities.

### Excel Backport Ownership

`verify:excel-backport` verifies175 source files against an immutable official
ExcelJS4.4.0 inventory, integrity and commit, plus five explicit patches and the
ZIP adapter hash/dependency manifest. The same check runs on the packed engine.
Archiver, UUID8 and stale compiled bundles are not hidden in the distribution;
ZIP uses pinned yazl and temporary files use patched tmp0.2.7.

Review changes to the backport before deliberately refreshing its manifest.
Never record arbitrary source changes merely to pass CI. Retain the MIT license,
upstream origin and patch provenance. Local source hashes are not npm build
attestations and do not establish registry ownership.

For the first separately authorized engine release, verify name access and choose
its prerelease/dist-tag policy explicitly. Ensure the exact engine dependency is
available before releasing its adapter. Local installation of all six tarballs
does not prove registry availability. Do not assume Changesets serializes every
publish or makes a new exact dependency available atomically.

### P1 And P2 Gates

`verify:p1` checks fingerprints, generated import/load workloads, real Chromium/
Firefox/WebKit and the alternate installed-framework audit. Missing engines,
console errors/warnings, failed cancellation/cleanup and stale results fail the
gate. The browser bundle is generated in memory and does not modify shared dist.

Load tests run actual built code under a128MiB Node heap; the larger bounded
profile is `npm run verify:import:load -- --input-mib=128 --iterations=200`.
Sampled RSS/heap and short repeatable soak are not an RSS ceiling or a guarantee
for hours-long production workloads, physical devices or every browser version.

`test:packages` begins with strict/noEmit adapter source checks. External installed
declarations are checked independently; test transpilation cannot replace either.
`examples:smoke` executes all documented embeds as well as typed recipes. Browser
worker examples are distinct from Node worker_threads/file examples.

Performance changes additionally require equivalent checked output and retained
memory ownership. Use `BENCHMARKS.md` and preserved before/after artifact hashes;
do not compare compact arrays with objects or omit validation to improve a score.

## Prepare Immutable Publication Files

After all quality/audit gates pass, create the ignored local staging parent and
run `npm run release:prepare`. The output is `artifacts/npm-release` by default;
its parent must exist, and the target must not already exist. Use a new explicit
`--output=<local-path>` rather than overwriting previously reviewed artifacts.

This command never publishes, installs or runs package lifecycle scripts. It
packs the six built stable packages, checks tarball integrity and content manifests,
rechecks source/build/backport identity and writes `release-plan.json` atomically
with SHA-512/SHA-256/SHA-1 hashes and deterministic dependency order. Publication
argv in that JSON is data for a separately authorized operator, not executed code.
Validate the exact staged archives, not a second independently packed set:
`npm run verify:packages -- --release-dir=artifacts/npm-release --audit`.
The gate checks plan/build/tarball/file hashes before and after the isolated
consumer, then exercises the same runtime/types/worker/framework checks.
The dirty worktree/source commit is recorded honestly; a commit hash alone does
not identify uncommitted changes. Preserve the staged tarballs and recorded hashes.
The previous reviewed candidate is in `artifacts/npm-release-6.0.0`; its QA record
is `artifacts/npm-release-6.0.0-checks.json`. The documentation refresh on 7 December
uses `artifacts/npm-release-6.0.0-20261207` and a matching `-checks.json` record.
The final published set is `artifacts/npm-release-6.0.0-publish-20261207`;
its plan SHA256 is `75b80a74163466d17b82860161f16ca2ae53e8b4610a8eafb84019b9a43255b7`.
`artifacts/npm-publication-20261207.json` records exact archive verification,
registry signatures and registry-only consumer results. These local records
are not signed provenance attestations. Never republish the released versions.
The unversioned paths above are defaults for a new preparation, not aliases for
these directories. If packaged documentation changes, prepare a new uniquely
named directory and verify those exact archives; retain the old set and evidence.
Record checks separately, tied to the exact release-plan hash; preparation does
not create that QA record automatically. It records successful checks
and outstanding registry/authentication conditions; it is not a signed attestation
and is deliberately outside the immutable six-tarball staging directory.

Publish prerequisites must be available in the registry before dependents:

1. Publish and verify `jtcsv@6.0.0`; codemod0.3.0 is independent.
2. Publish and verify the first `jtcsv-exceljs@4.4.0`.
3. Only then publish Excel4.0.0 and React/Vue2.0.0 against their exact reviewed
   dependency/peer versions. Preserve the deterministic order in the plan.

`npm run release:registry` is a read-only barrier before ordinary multi-package
publication. It requires exact core/engine versions, repository and artifact
metadata to exist at the public registry. It now passes for the published core6
and engine4.4 prerequisites. Local installation of all six
tarballs cannot satisfy this network requirement. First-release publication is
sequential and separately authorized; do not rely on Changesets `Promise.all`.

Staging does not prove registry version/name availability, package ownership,
authentication, 2FA, trusted-publisher permissions or provenance. Local npm
`whoami` initially returned ENEEDAUTH during preparation. The operator then
authenticated as `fomenkoruslan` and completed the release with npm's browser
confirmations. This does not establish trusted-publisher/OIDC configuration.

A successful publish can return HTTP202 before metadata, the tarball and `latest`
are publicly available. The 7 December release observed all three stages. Do not
resubmit a version simply because an immediate GET returns404. Record accepted
uploads, wait with a bounded deadline, then verify archive identity and tags before
publishing dependents. A wait timeout is an unconfirmed outcome, not permission
to republish. Integrity/signature failures remain fatal.

## Publication And CI

The release workflow requests provenance and runs gates before Changesets. Pushes
may prepare version PRs, but actual publication now requires an explicit manual
workflow dispatch with `publish:true`, after reviewing the prepared versions.
A version PR or release workflow remains a consequential external action.
`release:publish` and `release:publish:beta` execute actual npm publication after
their checks; they are not smoke-test commands. First engine publication may
require a staged operator procedure rather than the ordinary multi-package path.

Set up npm trusted publishing for the correct repository/workflow/package and
check the npm runtime supports it. Current npm documentation requires
Node>=22.14 and npm>=11.5.1; the workflow uses Node24/npm11. Configure all six
packages including the new engine, and explicitly verify direct `npm publish`
permission: newly configured publishers may be stage-only and expire if their
first successful publish does not occur within the registry's documented window.
Do not treat a public404 or maintainer listing as authority to create a name.
Token authentication and provenance are
different mechanisms: do not infer missing/present provenance solely from the
authentication fallback. Never display tokens or add them to source/commands.

The six 7 December releases have no `dist.attestations` metadata;
registry signatures are a separate claim. A configured workflow does not prove
the next release received an attestation. Verify actual metadata and attestation
cryptography after publication before using provenance claims.

## Verify The Published Artifact

After a separately authorized publication, from the exact versioned source and
fresh matching build:

```bash
npm run verify:release
node scripts/verify-release.js 6.0.0-next.0
```

The explicit version must match local package/CLI/browser constants and changelog.
The verifier obtains exact registry metadata, verifies downloaded tarball integrity
and npm registry signatures, and compares packed local/remote contents by path,
file bytes and executable mode, not approximate counts or sizes. It rejects
unsafe paths/links/duplicates and bounded archive/transport violations, and never
executes remote lifecycle scripts. Tar/gzip timestamps are not content identity.

`--require-provenance` requires supported provenance metadata; **metadata presence
is not cryptographic attestation verification**. Registry ECDSA verification does
not replace an independent Sigstore/SLSA verification for the intended build and
repository. Treat the two results separately in release records.

The 6.0.0 tree differs from historical published5.0.0, so comparing those two
must fail. The matching 6.0.0 source and published archive pass. Do not weaken the verifier, bump
metadata in memory or declare a release successful because shapes happen to match.
Run consumer smoke/audit as well; exact archive identity alone does not establish
correct functionality. Verify every published companion by its intended release
procedure; the root post-publish command is not an all-packages publication report.

## Handling A Failed Verification

Stop announcements and further publication, preserve the registry metadata,
artifact hashes and logs, and identify whether the failure is network/auth,
integrity/content mismatch, unsupported evidence or incorrect runtime behavior.
A network failure is not proof of a bad release; a content mismatch is not fixed
by accepting a size tolerance. Never execute an unexpected tarball to inspect it.

For consumer-visible defects, prefer a reviewed fixed version and an explicit
deprecation notice when appropriate. npm publication/deprecation/dist-tag changes,
unpublish, Git tag deletion and release deletion are consequential external
actions requiring separate authorization. Do not automatically unpublish or try
to republish an immutable version, including during any72-hour policy window.

For beta graduation, first choose the intended stable version and migration
policy, then exit prerelease mode through Changesets, apply its version step,
review the resulting state and rebuild. Verify `latest` and `next` after the
authorized registry operation; no local script here silently repairs dist-tags.
