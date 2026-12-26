---
name: esj-downloader-dev
description: Develop, debug, review, test, document, or release ESJ Novel Downloader. Use for this repository's chapter downloads, cache ownership, TXT/HTML/EPUB exports, mapping fonts, glyph libraries, and localization.
---

# ESJ Project Workflow

Check the requested scope, branch, and worktree. Preserve unrelated edits. Keep reviews, proposals, and release assessments read-only unless changes are also requested. Builds may regenerate ignored artifacts in `dist/`. Compare exact fetched commits when asked for current upstream source.

Follow [Contributing](../../../CONTRIBUTING.md) for branches, commits, PRs, and publication. Keep script version changes, commits, pushes, tags, and releases within the user's authorization. Leave `dist/` untracked.

## Project tasks

Read [代码与注释](../../../CONTRIBUTING.md#代码与注释) before editing or reviewing source, tests, UI text, or templates. Use [Architecture](../../../docs/architecture.md) to locate the owning module, then trace callers and exit paths. For persisted data changes, explain how existing records are read, migrated, or invalidated.

- **Development and debugging.** Reuse existing code where it fits. Tie new abstractions, compatibility paths, and safeguards to a concrete need. Preserve cache write ownership, the distinction between saving and discarding on cancellation, and export isolation across tasks.
- **Review.** For each defect, identify the trigger, impact, and supporting code or test. Separate optional simplifications from defects.
- **Verification.** Select focused tests, stress tests, and browser or export checks from [Testing](../../../docs/testing.md). Run `npm run build` for script changes. For offline replay, select an allowed browser explicitly and use a temporary profile. Distinguish replay from live-site tests, simulated GM callbacks from native userscript-manager behavior, and file structure checks from reader rendering.
- **Documentation.** Verify claims against the implementation. Check both READMEs for user-visible changes. For skill edits, follow [维护项目 Skill](../../../CONTRIBUTING.md#维护项目-skill).
- **Glyph library.** Follow [构建发行字库](../../../resources/README.md#构建发行字库). For a script-only version bump, run `npm run build:glyph` to refresh the tag URL and verify the ZIP is unchanged. For an intentional payload change, use `npm run build:glyph -- --version x.y.z` with a new library version. Investigate unexpected digest changes before assigning a version. Use `npm run build:glyph -- --check` for verification without rewriting the pin. Check offline reuse and failed upgrades against an existing installation.

## Release tasks

1. Establish the exact candidate, clean worktree, package/lockfile version, and relevant remote state. Read `.github/workflows/release.yml`, `script-meta.js`, and `rollup.config.js` to verify tag policy and artifact provenance. A future tag need not exist during assessment.
2. Rebuild the glyph ZIP against the candidate's pinned metadata with `npm run build:glyph -- --check`. Then run `npm run build` and `npm run test:stress`, plus applicable real-page, migration, and exported-file checks from the testing guide. Chrome + Tampermonkey is the active release combination. Record only verified combinations.
3. Report readiness, supporting evidence, and any outstanding checks. Missing required acceptance checks block publication.
4. For authorized publication, inspect existing runs/releases before retrying. Pushing a `v*` tag triggers release creation. Verify tag SHA/ancestry, workflow outcome, prerelease status, and userscript header/content. Fetch the ZIP from the pinned URL on that script tag and verify its library version, size, and SHA-256. Report installation or upgrade checks separately.

## Delivery

For changes, review the scoped diff and run `git diff --check`. Report the result, checks actually run, unverified scope, and commit or publication state. Keep run-specific evidence in the task or PR.
