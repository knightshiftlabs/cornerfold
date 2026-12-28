# Supported browsers

| Browser | Oldest supported version | How it is checked |
|---|---|---|
| Chrome, Edge and other Chromium browsers | 119 | Browser tests on every change, at desktop and phone sizes. A failure blocks the release |
| Safari on iPhone, iPad and Mac | 17.4 | The same desktop tests in WebKit (Safari's engine), as a report that does not block a release |
| Firefox | 121 | The same desktop tests in Firefox, as a report that does not block a release |

The tests run in current versions of each engine, not in the oldest supported ones.

Real phones, low-memory devices, and the app installed on an iPhone's home screen are not covered by automatic tests.
[tests/README.md](../tests/README.md) lists everything that isn't. What Cornerfold itself can't do is under
[Known limits](../README.md#known-limits) in the README.
