# Code signing policy

Leve is applying to the SignPath Foundation program for open source projects. **Current releases are not signed yet.** Once the project is accepted, releases will use free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

## Roles

- Authors, reviewers, and approvers: [Flavio Piccolo](https://github.com/flaviopiccolo-boop)

Changes from other contributors are reviewed in a pull request before they are merged. An approver manually approves every signing request.

## What is signed

`leve-editor.exe`, its uninstaller, and the installer, all built from this repository by the [release workflow](../.github/workflows/release.yml) on GitHub-hosted runners. Third-party components in the installer, such as the NSIS plugins, keep their original state.

## Privacy

This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it.

Git fetch, pull, and push contact the project's remote when you use them. Terminals, language servers, and ESLint run tools installed on your computer or in your project, which may use the network on their own. Leve displays its interface with Microsoft Edge WebView2, and the installer downloads it from Microsoft when it is missing. WebView2 follows the [Microsoft privacy statement](https://www.microsoft.com/privacy/privacystatement).

## Preparing a release

1. Update the version in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, and `src-tauri/tauri.conf.json`, then merge to `main`.
2. Push a matching tag, such as `v1.6.1`. The workflow builds and tests the installer.
3. With SignPath configured, approve the two signing requests in SignPath: first the app and uninstaller, then the installer that contains them. The workflow waits up to two and a half hours for each.
4. Review and publish the draft release.

SignPath needs these repository settings under **Settings → Secrets and variables → Actions**. Without `SIGNPATH_ORGANIZATION_ID`, the workflow prepares an unsigned release.

| Type | Name |
| --- | --- |
| Secret | `SIGNPATH_API_TOKEN` |
| Variable | `SIGNPATH_ORGANIZATION_ID` |
| Variable | `SIGNPATH_PROJECT_SLUG` |
| Variable | `SIGNPATH_SIGNING_POLICY_SLUG` |

In SignPath, create two artifact configurations with a `<zip-file>` root: `binaries`, containing `leve-editor.exe` and `uninstall.exe`, and `installer`, containing `Leve_*_x64-setup.exe`. Restrict the product name to `Leve` in both.
