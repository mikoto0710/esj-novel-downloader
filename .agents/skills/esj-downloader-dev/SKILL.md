---
name: esj-downloader-dev
description: Develop, debug, review, test, document, or release ESJ Novel Downloader. Use for this repository's chapter downloads, cache ownership, TXT/HTML/EPUB exports, mapping fonts, glyph libraries, and localization.
---

# ESJ Project Workflow

Check the requested scope, branch, and worktree. Preserve unrelated edits. Keep reviews, proposals, and release assessments read-only unless changes are also requested. Builds may regenerate ignored artifacts in `dist/`. Compare exact fetched commits when asked for current upstream source.

Follow [Contributing](../../../CONTRIBUTING.md) for branches, commits, and PRs. The repository maintainer owns versioning and publication. Keep commits, pushes, tags, and releases within the user's authorization. Leave `dist/` untracked.

## Project tasks

Read [代码与注释](../../../CONTRIBUTING.md#代码与注释) before editing or reviewing source, tests, UI text, or templates. Use [Architecture](../../../docs/architecture.md) to locate the owning module, then trace callers and exit paths. For persisted data changes, explain how existing records are read, migrated, or invalidated.

- **Development and debugging.** Reuse existing code where it fits. Tie new abstractions, compatibility paths, and safeguards to a concrete need. Preserve cache write ownership, the distinction between saving and discarding on cancellation, and export isolation across tasks.
- **Review.** For each defect, identify the trigger, impact, and supporting code or test. Separate optional simplifications from defects.
- **Verification.** Select focused tests, stress tests, and browser or export checks from [Testing](../../../docs/testing.md). Run `npm run build` for script changes. For offline replay, select an allowed browser explicitly and use a temporary profile. Distinguish replay from live-site tests, simulated GM callbacks from native userscript-manager behavior, and file structure checks from reader rendering.
- **Documentation.** Verify claims against the implementation. Check both READMEs for user-visible changes. When editing this skill, preserve its name and discovery settings. Validate its YAML front matter, relative links, and [Codex configuration](agents/openai.yaml). Exercise changed workflows.
- **Glyph library.** Leave script and library versions and `src/storage/glyph-release.ts` unchanged in contributor PRs. The library has its own sequence starting at `v1` (stored as `"1"`). Keep previously verified libraries such as `1.5.4` usable offline. Test the affected index, matcher, Worker, or installation behavior.

## Maintainer release tasks

Follow [发布验收](../../../docs/testing.md#发布验收) only when the maintainer requests release work. A candidate version alone does not authorize a release.

1. Establish the exact candidate, clean worktree, package/lockfile version, and relevant remote state. Read `.github/workflows/release.yml`, `script-meta.js`, and `rollup.config.js` to verify tag policy and artifact provenance. A future tag need not exist during assessment.
2. Follow [构建发行字库](../../../resources/README.md#构建发行字库). Script-only changes preserve the library number, bytes, and original URL. Verify tags and publication status before changing the pin. Use `--draft` only for a never-published library, including a skipped candidate tag. Increment once with `--version N` for intentional changes to a published archive. Investigate unexpected digest changes. Run `npm run build:glyph -- --check` and the builds, tests, and acceptance checks in the testing guide.
3. Report readiness, supporting evidence, and any outstanding checks. Missing required acceptance checks block publication.
4. For authorized publication, inspect existing runs/releases before retrying. Pushing a `v*` tag triggers release creation. Verify tag SHA/ancestry, workflow outcome, prerelease status, and userscript header/content. Only the first release of a library uploads its ZIP. Verify the version, size, and SHA-256 at the pinned URL, which may refer to an older tag. Preserve referenced releases and assets. Report installation or upgrade checks separately.

## Delivery

For changes, review the scoped diff and run `git diff --check`. Report the result, checks actually run, unverified scope, and commit or publication state. Keep run-specific evidence in the task or PR.
