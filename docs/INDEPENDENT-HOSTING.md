# Independent hosting review — 2026-12-11
- Existing V42 remains live. Source main and production Firebase unchanged.
- Candidate: ohyaksa/tripoh PR #12 e665745e038777487f519ff127698b0648c1cae5; prior CI 48721161752 success.
- New entry: https://ai-tripoh.github.io/ redirects to /lite/. Keep worker scoped to /lite/ and relative imports.
- Review workflow reads the exact public source revision. No PAT, no deployment rights, no production writes. Runtime-only package; exclude tests, docs, Rules and user data. Adapt OG image and Naver appname only.
- Old invite links remain valid at old site subject to their existing authorization. No forwarding bearer links or deleting old site.
- New origin needs fresh login/installation and explicit offline preparation. Do not copy old IndexedDB, tokens or caches.
- Before release: verify package; assess Rules diff and deployment compatibility; approved fixture tests; authorized real-device auth/maps test; pin approved release SHA; obtain approval before Pages publishing source changes and live deployment.
- Proposed release: manually triggered destination Pages workflow, pinned approved source revision; contents read plus Pages/OIDC permissions only in deploy job. No PAT. Current branch Pages build is not automatically triggered by GITHUB_TOKEN commits. Do not change publishing source now.
- Rollback: retain old V42 address; approved redeploy of previous package only. No Firebase Rules/IAM/data changes.
