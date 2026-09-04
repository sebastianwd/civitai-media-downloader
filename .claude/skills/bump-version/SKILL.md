---
name: bump-version
description: Bump the extension version, build distribution zips for Chrome and Firefox, and create the GitHub release. Use when the user asks to bump version, release, ship, publish, or prepare a new version of the extension.
---

# Bump Version

Releasing a new version of the extension. `package.json` is the single source of truth — WXT auto-reads it for `manifest.version`.

Determine the GitHub repo from `gh repo view --json nameWithOwner -q .nameWithOwner` — never hardcode repo names in this skill.

Determine the package name and current version from `package.json` — use it to derive expected zip filenames.

## Steps

Given a target version `X.Y.Z` (semver — patch for bug fixes, minor for features):

1. **Verify clean tree** — releases should ship from a clean working tree on master/main.
2. **Bump `package.json`** — update the `"version"` field. That's the only file to touch.
3. **Verify nothing else hardcodes the old version** — quick sanity grep:
   ```
   Grep pattern="<previous-version>" path=<repo> (excluding node_modules, pnpm-lock.yaml, .output)
   ```
   Ignore version strings that appear inside dependency versions in lockfiles.
4. **Commit** with message `X.Y.Z` (bare version number).
5. **Push** directly to the current branch (no PR needed unless the user asks for one).
6. **Build zips:**
   ```
   pnpm zip          # Chrome
   pnpm zip:firefox  # Firefox + sources.zip
   ```
7. **Confirm filenames** include the new version. If WXT emits an old version in the zip name, the bump didn't take — recheck `package.json`.
8. **Create GitHub release** — attach all produced zips:
   ```
   gh release create vX.Y.Z -R <repo> \
     --title "X.Y.Z" \
     --notes "<release notes>" \
     <zip files...>
   ```
9. **Report the zip paths and release URL** to the user — they upload to Chrome Web Store + AMO manually.

## Verification before reporting "done"

- [ ] `package.json` shows new version
- [ ] Chrome zip exists with new version in filename
- [ ] Firefox zip exists with new version in filename
- [ ] Sources zip exists (Mozilla requires this for source review)
- [ ] GitHub release created with all assets attached

## Notes

- **`wxt.config.ts` does NOT specify `version`** — WXT auto-reads it from `package.json`. If you ever feel the urge to add `version:` to the manifest config, don't.
- **Pre-release suffixes:** WXT handles `1.3.0-alpha2` style versions correctly — strips the suffix into `version_name` and uses the clean number for `version`. Use this for beta releases if needed.
- **No version bump requested:** if the user says to just publish/release the current version, skip steps 2–5 and go straight to building zips and creating the release.
