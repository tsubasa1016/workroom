# Workroom release kits

[简体中文](RELEASE.zh-CN.md)

WR-PKG-001 produces source/build kits from one reviewed integration commit containing the Workroom app, company deployment under `deploy/company`, and fictional demo deployment under `deploy/demo`. Run the packer from a trusted checkout using Git, Node.js 24 or later, GNU tar and gzip.

```sh
node tools/release/assemble.mjs . <full-commit-id> <new-output-directory>
cd <new-output-directory>
sha256sum -c SHA256SUMS
```

Supply the full commit ID approved for release. Both archives use explicit file allowlists and include the same Git archive commit metadata. The packer reads committed blobs, verifies the archived files against those blobs, and uses gzip without a filename or timestamp header. Use consistent Git and gzip versions for cross-host byte comparisons. A missing allowlisted file aborts assembly before the output directory is created. Update the allowlist when an integration change adds or renames required files.

| Kit | Entry point |
| --- | --- |
| `workroom-<commit>-clean.tar.gz` | [`deploy/company/README.md`](deploy/company/README.md) for company deployment |
| `workroom-<commit>-demo.tar.gz` | [`deploy/demo/README.md`](deploy/demo/README.md) for the opt-in, disposable localhost demo |

The clean kit carries the account-free realm template because company bootstrap uses it. The demo launcher generates all installation credentials at runtime. The allowlists exclude tests, repository metadata, dependencies, runtime directories, database copies, backups and credential files.

Run the archive checks from the repository. The full-kit test skips unless `WR_RELEASE_TEST_COMMIT` is set. Use a reviewed commit containing `app/` to exercise both complete archives and verify their hashes, exact contents and provenance.

```sh
WR_RELEASE_TEST_COMMIT=<full-commit-id> node --test --test-isolation=none tools/release/assemble.test.mjs
```

The [demo guide](deploy/demo/README.md) contains the separate runtime acceptance plan. Release approval should cite the tested commit and its `SHA256SUMS`.
