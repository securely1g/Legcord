import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const omarchy = { version: "1.3.1-omarchy.11", platform: "linux" };

for (const [name, options, expected] of [
    ["enables Mobile Mode on a fresh Omarchy Linux profile", omarchy, true],
    ["keeps the desktop layout on a fresh upstream Linux profile", { ...omarchy, version: "1.3.1" }, false],
    ["keeps the desktop layout on a fresh non-Linux profile", { ...omarchy, platform: "win32" }, false],
    [
        "fills in Mobile Mode when an older phone profile lacks the key",
        { ...omarchy, saved: { doneSetup: true } },
        true,
    ],
    ["preserves an existing off choice", { ...omarchy, saved: { doneSetup: true, mobileMode: false } }, false],
    [
        "preserves an off choice when unfinished setup is reopened",
        { ...omarchy, saved: { doneSetup: false, mobileMode: false } },
        false,
    ],
    [
        "keeps an administrator's explicit off choice on a fresh phone profile",
        { ...omarchy, managedMobileMode: false },
        false,
    ],
] as const) {
    test(name, () => {
        const result = spawnSync(
            process.execPath,
            [
                "--experimental-strip-types",
                "--import",
                "./tests/register-ts.mjs",
                "./tests/support/mobile-mode-config-fixture.mjs",
                JSON.stringify({ ...options, expected }),
            ],
            { encoding: "utf8", timeout: 10_000 },
        );
        assert.equal(result.status, 0, result.stderr || result.stdout);
    });
}
