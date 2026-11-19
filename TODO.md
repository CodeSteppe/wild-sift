# TODO

- [ ] Review and safely upgrade vulnerable development/build dependencies; `npm audit fix` currently proposes breaking changes.
- [x] Add CI workflows for unit, E2E, Python, and target-OS package builds.
- [x] Configure macOS notarization and Windows code signing for public releases; provide signing credentials through the release environment.
- [ ] Evaluate reducing installer size by separating optional model assets and improving renderer chunking.
