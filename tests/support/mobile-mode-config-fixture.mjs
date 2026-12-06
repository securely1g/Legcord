import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const options = JSON.parse(process.argv[2]);
Object.defineProperty(process, "platform", { value: options.platform });

const profile = mkdtempSync(join(tmpdir(), "legcord-mobile-default-"));
const storage = join(profile, "storage");
const settings = join(storage, "settings.json");
const windowState = join(storage, "window.json");
const managed = typeof options.managedMobileMode === "boolean";

const electron = `
    export const app = {
        getPath: () => ${JSON.stringify(profile)},
        getVersion: () => ${JSON.stringify(options.version)},
    };
    export const dialog = {showErrorBox: () => {throw Error("Unexpected config reset")}};
`;
const managedPolicy = `
    export const getManagedExternalUrlPolicy = () => ({managed: false});
    export const getManagedSettingsPolicy = () => ({
        managed: ${managed},
        settings: ${JSON.stringify(managed ? { mobileMode: options.managedMobileMode } : {})},
        language: "en-US",
    });
`;
registerHooks({
    resolve(specifier, context, nextResolve) {
        const mocks = {
            electron,
            "./lang.js": "export const getLang = key => key;",
            "./managedExternalUrlPolicy.js": managedPolicy,
            "./windowState.js": `export const getWindowStateLocation = () => ${JSON.stringify(windowState)};`,
        };
        if (context.parentURL?.endsWith("/src/common/config.ts") && Object.hasOwn(mocks, specifier)) {
            return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
        }
        return nextResolve(specifier, context);
    },
});

try {
    if (options.saved) {
        mkdirSync(storage);
        writeFileSync(settings, JSON.stringify(options.saved));
    }
    const config = await import("../../src/common/config.ts");
    config.checkIfConfigExists();
    writeFileSync(windowState, "{}");
    config.checkIfConfigIsBroken();
    assert.equal(config.getConfig("mobileMode"), options.expected);
    if (managed) {
        assert.equal(config.firstRun, false);
        assert.equal(existsSync(settings), false);
    } else {
        const result = JSON.parse(readFileSync(settings, "utf8"));
        assert.equal(result.mobileMode, options.expected);
        assert.equal(result.doneSetup, options.saved?.doneSetup ?? false);
    }
} finally {
    rmSync(profile, { recursive: true, force: true });
}
