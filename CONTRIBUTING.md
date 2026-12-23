# Contributing to Cornerfold

Thank you for wanting to help. Bug reports, ideas and fixes are all welcome.

## The rule every change follows

Files, and anything made from them, never leave the device, and Cornerfold keeps no copy of them. Passwords and
signatures are never stored. No feature is worth weakening that, not even as a setting someone can turn on. If an
idea can't work within it, find a design that can, or leave it out. Two examples: signatures are saved as a file the
person keeps, not by the app; and there is no entry in a phone's share menu, because that sends the file as a web
request.

## Licence

Cornerfold is free software under the [GNU Affero General Public License v3.0 or later](LICENSE). In short: you
may use, study, change and share it, including running it as a service, but if you share a changed version, or let
people use one over a network, you must offer them its source under the same licence.

A different, commercial licence for uses that do not fit the AGPL can be arranged. Write to
[hello@cornerfold.org](mailto:hello@cornerfold.org).

## AI-written code

Most of Cornerfold is written by an AI model (Claude) and reviewed by KnightShift Labs. Contributions written with AI help are welcome too; say so in the pull request and make sure you understand and can license what you send.

## Code you send in

To keep that option open, the copyright holder needs the right to license contributed code both ways. So by
opening a pull request you confirm that:

1. you wrote the code, or have the right to submit it, and
2. you license your contribution to the project under the AGPL-3.0-or-later **and** grant KnightShift Labs the
   right to also license it under other terms, including commercial ones.

If that doesn't suit you, open an issue describing the change instead; we're glad to write it ourselves.

## Before you send a change

- `npm test` and `npm run build` must pass. Every bug fix gets a regression test.
- Add a plain-language line under `## [Unreleased]` in `CHANGELOG.md` for anything a user would notice.
- Security problems: do not open a public issue. See [SECURITY.md](SECURITY.md).
- Work on a branch and open a pull request into `main`; don't commit to `main` directly. CI must pass before it is merged. The maintainer reviews every pull request (`.github/CODEOWNERS`).
