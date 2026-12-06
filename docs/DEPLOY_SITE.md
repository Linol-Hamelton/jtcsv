---
title: Deploying jtcsv.online
description: Build, deploy and verify the existing GitHub Pages documentation site.
---

# Deploying jtcsv.online

The documentation site is live at [jtcsv.online](https://jtcsv.online/).
GitHub Pages and the custom domain are already configured. This page describes
routine updates and recovery; it does not request DNS or repository-setting changes.

## Current configuration

| Piece | Configuration |
|---|---|
| Source | `/docs`, VitePress and generated TypeDoc |
| Deployment | GitHub Actions, `.github/workflows/docs.yml` |
| Trigger | Matching documentation/source changes pushed to `main`, or manual dispatch |
| Custom domain | `docs/public/CNAME` contains `jtcsv.online` |
| Site root and sitemap | `https://jtcsv.online/` |
| Benchmark history | Optional `gh-pages` branch; absent when checked on 7 December 2026 |

The Pages build generates TypeDoc into `docs/.typedoc`, builds VitePress into
`docs/.vitepress/dist`, then copies the generated API reference under `/api/`.
The four hand-authored `docs/api/*.md` pages are preserved. Do not generate
TypeDoc directly into `docs/api`: its output cleanup would remove those sources.

## Verify an update locally

```bash
npm ci
npm run docs
npm run site:build
npm run site:preview
```

VitePress checks internal links during the build. Build outputs are ignored by
Git and must not be committed. Review changes in the site preview, including
release-state notices, API links, source includes and the social image.

For source build and npm preparation, see the repository's
[build guide](https://github.com/Linol-Hamelton/jtcsv/blob/main/docs/BUILD_INSTRUCTIONS.md)
and [release procedure](https://github.com/Linol-Hamelton/jtcsv/blob/main/RELEASING.md).
Deploying documentation does not publish an npm version.

## Deploy and check the live result

Push the reviewed changes to `main` and wait for **Deploy docs to GitHub Pages**
to finish both its build and deploy jobs. A successful build alone does not
confirm deployment. For an update outside the workflow's path filters, dispatch
that workflow manually against the reviewed `main` commit.

Verify that `/`, `/GETTING_STARTED`, `/api/`, `/api/csv.html`, `/DEPLOY_SITE`
and `/og-image.png` respond successfully over HTTPS. Check the actual changed
text as well as HTTP status, and record the commit and Actions run in the audit.
Keep the domain and CNAME unchanged during routine content updates.

## Optional benchmark history

The benchmark workflow stores revision 2 charts at `gh-pages:/dev/bench-v2`;
older `/dev/bench` results use a different methodology. The docs workflow mirrors
both directories when they exist. Their absence does not prevent documentation
deployment. Raw benchmark artifacts and job summaries remain available through
Actions without a `gh-pages` branch.

Creating the optional history branch is a separate repository operation. If
enabled later, use the existing benchmark workflow and verify
`https://jtcsv.online/dev/bench-v2/` after a subsequent docs deployment. Do not
merge revision 2 results into the old history or claim that a chart exists before
checking it. See [benchmark methodology](/BENCHMARKS).

## Recovery

If the site fails, inspect the Pages build/deploy logs, then check domain settings,
DNS and HTTPS. The repository's Pages source must be **GitHub Actions** for
`actions/deploy-pages`; branch-based Pages is a different deployment mode.
Reconfigure DNS only after confirming a DNS failure, using GitHub's current
[custom-domain documentation](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site).
Do not treat a stale CDN response or a failed build as evidence that DNS needs changing.
