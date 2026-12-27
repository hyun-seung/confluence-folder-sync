# Contributing to Confluence Folder Sync

[한국어](CONTRIBUTING.ko.md) · [Report a bug or suggest a feature](https://github.com/hyun-seung/confluence-folder-sync/issues/new/choose) · [Report a security issue privately](SECURITY.md)

English and Korean are welcome. For a sync bug, a short example with two fictional notes is more useful than a vault export. Tell us which side changed, what you selected and what happened on each side. For a feature request, describe the task you want to finish.

## Run the plugin checks

Fork the repository, clone your fork and create a branch from the current `main`. Run these commands at the repository root with **Node.js 26** and npm. The tests use synthetic notes and responses. You do not need Confluence credentials.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run test:functional
```

Edit the source in `src/`. The test command rebuilds the plugin and runs the portable checks. For example, to iterate on upgrades after building, run `node --test testing/upgrade.test.cjs`. Add a regression case for a bug fix. For a sync change, check that unrelated notes and pending local edits survive.

| If you change | Also check |
| --- | --- |
| Request counts or performance | Run `npm test` on Linux to include the full request budgets. |
| UI, Markdown or Mermaid | After building, run `npm ci --ignore-scripts --prefix testing --no-audit --no-fund` and `npm test --prefix testing`. See [browser and desktop checks](testing/README.md). |
| Packaging | Run `python3 -m unittest discover -s tools -p 'test_*.py' -v`. |
| Documentation | Check links and keep the English and Korean instructions consistent. |

## Open a pull request

1. For runtime changes, run `npm run build`. Include any resulting changes to `main.js` and `THIRD_PARTY_NOTICES.txt`. The [CI workflow](.github/workflows/ci.yml) checks that rebuilding reproduces these files.
2. Review your diff. Use a disposable vault with invented content for screenshots. Remove tokens, emails, site URLs, private paths, note contents and backups.
3. Push to your fork and open a PR against `hyun-seung/confluence-folder-sync:main`. Explain what changed for the user, include any related issue and list the checks you ran and anything you could not test.

See the [MIT license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.txt).
