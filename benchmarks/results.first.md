# Benchmark results, first run (2026-11-23)

Method committed before the run: [PREREGISTRATION.md](PREREGISTRATION.md). Raw numbers: `results.first.json`. Reproduce: `node benchmarks/tamper.js`.
Node v24.18.1, Windows 11, one machine.

## 1. Tamper detection: 200 of 200 caught

| Edit | Caught |
|---|---|
| change a verdict | 21 / 21 |
| edit a comment | 24 / 24 |
| change the plan hash | 26 / 26 |
| delete a middle receipt | 29 / 29 |
| delete the newest receipt(s), head left alone | 20 / 20 |
| insert a forged receipt | 29 / 29 |
| swap two receipts | 25 / 25 |
| replace the key | 26 / 26 |

**Out of scope, measured so the limit is a number:** an attacker with the private key who re-signs the whole chain and the head pointer: **0 of 20 caught.** That is the stated limit. The key lives on the same machine as the receipts, so this is tamper-evidence for you, not protection against anything that can act as you. Anchoring the head somewhere the attacker cannot reach (a witness) is the upgrade, and is not built.

## 2. Overhead

| Measure | Target | Result |
|---|---|---|
| Hook start to review URL printed | under 250 ms | **104 ms** median, 134 ms worst (20 runs) |
| Writing one receipt | under 50 ms median | **54.7 ms** median, 130.9 ms worst (200 writes). **Target missed**: lock, directory read and two atomic writes on Windows. Not tuned, so this is the number. |

## 3. Server refusals

Pass/fail, from `tests/hook.test.js`: no token, wrong token, foreign `Host` (DNS rebinding), foreign Origin, missing Origin, wrong content type, bad verdict, oversize body, unknown path, a second decision are all refused; the page's CSP is `default-src 'none'` with a nonce for its own script and style; a `</script>` in a plan stays an escaped string inside the JSON data block. All pass.

## Deviations from the pre-registration

- The plan said HMAC-SHA-256 with a local key. The build uses **Ed25519** (built into Node), which costs no more code and lets an exported proof be checked with only a public key. The tamper numbers are for Ed25519.
- `verifyChain` also checks a signed head pointer (added after the plan), which is why deleting the newest receipts is caught at 20 of 20 rather than needing a witness.
- A race in first-time key creation (two writers each made a key) was found by the concurrency test before this run and fixed; the benchmark ran on the fixed code.

## Not measured

Cross-check accuracy against real sessions (no real hook-issued receipts exist yet), live behaviour inside Claude Code, any comparison with other tools. See PREREGISTRATION.md section 4.
