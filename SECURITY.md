# Security Policy

## Supported versions

| Version | Status |
| ------- | ------ |
| 6.0.0   | Current published core release, verified on 7 December 2026 |
| 5.x     | Previous core line; does not receive the 6.0 fixes automatically; review migration notes |
| 4.x and earlier | Not covered by the current validation matrix; no maintained backport promise |

Security fixes should preserve compatibility where feasible, but a change that
narrows supported peers or removes unsafe behavior may require a migration and
appropriate version decision. Core6.0.0 and the five companion releases were
verified against their exact published archives and installed from the public
registry. Their production consumer audits found0 vulnerabilities at that time.
These checks do not certify historical5.0.0 or prove the absence of unknown
vulnerabilities. See `CHANGELOG.md` and `RELEASING.md`.

Runtime compatibility is tested on Node22/24/26, with Node18.17/20 retained as
legacy compatibility checks. This does not extend Node.js upstream security
support for EOL runtimes. The package's minimum remains >=18.17.0; deployments
should use a currently supported LTS line.

## Reporting a vulnerability

**Do not** open a public GitHub issue or pull request for security bugs.

We accept reports through three channels, in order of preference:

1. **GitHub Private Vulnerability Reporting** — preferred.
   [Open a draft advisory](https://github.com/Linol-Hamelton/jtcsv/security/advisories/new).
   This creates a private report for the maintainer; access and transport are
   governed by GitHub. It is not described here as end-to-end encryption.

2. **Email** — `feldhausthorsen@gmail.com`. Subject must start with
   `[jtcsv-security]`. Encrypted email (PGP) is welcome but not required;
   we will respond from the same address and rotate to GitHub PVR for
   subsequent messages.

3. **OSV / Snyk / Sonatype** disclosure pipelines forward to the same
   inbox. If you discovered the issue through one of those programs,
   include their reference ID in your report.

Please include:

- a minimal reproducer (a few lines of CSV/JSON and the `jtcsv` call
  that triggers the issue);
- the `jtcsv` and Node.js versions you used;
- what behaviour you expected versus what happened;
- impact estimate (data leak? code execution? DoS? formula injection
  reaching a spreadsheet?);
- any suggested fix or mitigation.

### Response SLA

| Severity     | Acknowledgement | Patch target | Public disclosure |
| ------------ | --------------- | ------------ | ----------------- |
| Critical (RCE / data exfiltration) | 24 h | 7 days | within 30 days of patch |
| High (DoS, auth bypass, supply-chain) | 48 h | 14 days | within 45 days |
| Medium (logic bug with security implication) | 72 h | 30 days | next minor release |
| Low (hardening, defence-in-depth) | 7 days | next minor | with release notes |

The maintainer is a single person; SLA targets are best-effort, not
contractual. If 72 hours pass without acknowledgement, please ping via
GitHub PVR — the inbox may be missed but the advisory thread will not.

We follow [coordinated disclosure][cd]: we will work with you on the
disclosure timing and credit you in release notes and the advisory
unless you ask to remain anonymous.

[cd]: https://en.wikipedia.org/wiki/Coordinated_vulnerability_disclosure

## Built-in security defaults

Use the exact API's options and documented limits. The following are safeguards,
not guarantees that arbitrary input is safe without application policy:

| Default                  | Protects against            |
| ------------------------ | --------------------------- |
| CSV writer `preventCsvInjection: true` | Neutralizes recognized formula prefixes in spreadsheet-bound exports; not incoming-data sanitization |
| File-path validation | Rejects known traversal/UNC/extension patterns; does not authorize users or prevent filesystem races/symlinks |
| Explicit row/record/field/preview/error budgets | Limits applicable work/storage; check support on the selected runtime/API |
| `strict:true` CSV import | Rejects duplicate effective headers and mismatched field counts; does not validate all business rules |
| Quoting and dialect controls | Preserves CSV syntax; normalization is optional and is not a security sandbox |
| Structured error types | Enables explicit recovery; error context may contain sensitive input and must not be logged indiscriminately |
| Core without mandatory third-party runtime dependencies | Reduces a dependency boundary; does not prove absence of supply-chain or implementation risks |

Node writer quote normalization defaults to false; browser defaults differ.
Consult the README runtime-options table. Schema patterns in the current local
source have bounded execution; this is not permission to execute untrusted
JavaScript transforms/plugins. See `docs/THREAT_MODEL.md` for further boundaries.

## Threat model boundaries

`jtcsv` treats the following as **untrusted by default**:

- the CSV/JSON/NDJSON/TSV content itself;
- column headers (used as object keys — they will not influence path
  resolution);
- file paths supplied by an end user.

We treat as **trusted**:

- the JavaScript / TypeScript source calling `jtcsv` (we assume the
  application code is not adversarial);
- the Node.js runtime and its built-ins;
- the local filesystem at the paths the calling code chose to operate
  on (we validate the path string but cannot reason about the
  filesystem's state).

Out of scope:

- denial-of-service from an attacker who controls input *and* memory
  policy (use `maxRows`/`maxRecords` + a process manager);
- malicious npm packages between you and the user (use `npm audit
  signatures` and lockfile-lint);
- timing or side-channel attacks against your application.

See [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md) for the full STRIDE-style
breakdown, including ADR-001 on the transform-loader and ADR-002 on the
dev web-server.

## Hardening checklist for consumers

When you depend on `jtcsv` in a security-sensitive context:

Verify the installed dependency closure separately from runtime application checks:

```bash
npm audit --omit=dev
npm audit signatures
```

Use a reviewed dependency range/lockfile and validate the actual installed release.
Registry signatures and verified build provenance are different evidence.

```js
import path from 'node:path';
import { csvToJson, saveAsCsv } from 'jtcsv';

const data = csvToJson(untrusted, {
  delimiter: ',',
  strict: true,
  maxRows: 100_000,             // record budget, not an absolute heap/RSS cap
  parseNumbers: false,          // preserve identifier semantics
});

// EXPORTS_DIR and randomId are application-owned, not user-supplied paths.
await saveAsCsv(data, path.join(EXPORTS_DIR, randomId() + '.csv'), {
  preventCsvInjection: true
});
```

For streamed inspection use `jtcsv/import/stream` with appropriate quotas and an
AbortSignal. Its `data` is only a bounded preview, not the full imported dataset.
Do not upload user files or add telemetry without explicit consent.

## Supply chain

- The workflow requests provenance, but verify actual attestations before
  claiming it exists. Published5.0.0 had registry signatures but no provenance
  metadata when checked in December2026.
- `verify:packages -- --audit` checks actual local tarballs and public peers;
  post-publish verification compares bytes/paths/modes, not approximate shape.
  Neither result by itself establishes Sigstore/SLSA build provenance.
- Core conversion has no mandatory third-party runtime dependencies. The CLI's
  `tinyglobby` optional dependency installs by default unless omitted.
- The separate local Excel adapter uses the reviewed `jtcsv-exceljs` backport
  with its own exact dependencies, MIT source provenance and maintenance duties.
  The core does not automatically install it. No first publication is implied.
- Development tooling has a separate audit surface. A zero production audit
  must not be represented as a clean audit of the entire development monorepo.
- No per-release SBOM or tag-to-artifact identity is claimed without generated,
  verified evidence. Keep release logs, hashes and source revision when publishing.

## Past advisories

None published as of this release. Advisories will appear under
[GitHub Security Advisories][adv].

[adv]: https://github.com/Linol-Hamelton/jtcsv/security/advisories

## References

- [OWASP CSV Injection](https://owasp.org/www-community/attacks/CSV_Injection)
- [Node.js Security Best Practices](https://nodejs.org/en/learn/getting-started/security-best-practices)
- [Coordinated Vulnerability Disclosure](https://www.cisa.gov/coordinated-vulnerability-disclosure-process)
