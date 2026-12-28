# Supported browsers

| Browser | Oldest supported version | How it is checked |
|---|---|---|
| Chrome, Edge and other Chromium browsers | 119 | Browser tests on every change, at desktop and phone sizes. A failure blocks the release |
| Safari on iPhone, iPad and Mac | 17.4 | The same desktop tests in WebKit (Safari's engine), as a report that does not block a release |
| Firefox | 121 | The same desktop tests in Firefox, as a report that does not block a release |

The tests run in current versions of each engine, not in the oldest supported ones. Opening a PDF, seeing its pages and
exporting it were tried by hand in Chrome 119 and Firefox 136 for 1.35.1, after 1.27.0 to 1.35.0 did not work in either.
Safari 17.4 and Firefox 121 have not been tried. `tests/oldBrowsers.test.ts` keeps the PDF reader on its build for older
browsers.

Real phones, low-memory devices, and the app installed on an iPhone's home screen are not covered by automatic tests.
[tests/README.md](../tests/README.md) lists everything that isn't. What Cornerfold itself can't do is under
[Known limits](../README.md#known-limits) in the README.
