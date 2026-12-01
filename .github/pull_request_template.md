## Summary

<!-- Briefly describe what this PR changes and why. -->

## Compliance & Verification Checklist

- [ ] Zero external npm dependencies added (pure Node.js `>= 22.5` ESM)
- [ ] Strictly read-only & zero outbound network (no CloudCode proxy, no OAuth/account switching, no CDP injection, no CLI `settings.json` writes)
- [ ] Any modified files relative to `upstream/v1.5.5` include the GPL-3.0 §5(a) modification header
- [ ] `cd sidecars/panel && npm run build` ran and updated `app.js` / `styles.css` cleanly
- [ ] `cd sidecars/panel && npm test` passed (100% green)
- [ ] `cd sidecars/panel && npm run test:overlay` passed
- [ ] `cd sidecars/panel && npm run audit:oss` passed (all 8 gates green)
- [ ] `cd sidecars/panel && npm run pack:release` succeeded
