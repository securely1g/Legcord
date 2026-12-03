import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import { isDiscordConnectionFailure } from "../src/discord/discordConnection.ts";

function pageScript(relativePath: string) {
    const html = readFileSync(new URL(relativePath, import.meta.url), "utf8");
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
    assert.ok(scripts.length, `Expected a page script in ${relativePath}`);
    return scripts.map((match) => match[1]).join("\n");
}

describe("startup splash", () => {
    for (const { scenario, onLine, version, expectedFetches } of [
        { scenario: "offline startup", onLine: false, version: "1.3.1-omarchy.9", expectedFetches: 0 },
        { scenario: "online mobile startup", onLine: true, version: "1.3.1-omarchy.9", expectedFetches: 0 },
        { scenario: "unavailable update server", onLine: true, version: "1.3.1", expectedFetches: 1 },
    ]) {
        it(`hands off once without restarting during ${scenario}`, async () => {
            const actions: string[] = [];
            const delays: number[] = [];
            let fetches = 0;
            const window = {
                navigator: { onLine },
                internal: {
                    installState: "none",
                    version,
                    getLang: async (key: string) => key,
                    splashEnd: () => actions.push("show main window"),
                    restart: () => actions.push("restart"),
                },
            };
            runInNewContext(pageScript("../src/splash/splash.html"), {
                window,
                ...window,
                document: { getElementById: () => ({}) },
                AbortSignal,
                fetch: async () => {
                    fetches++;
                    throw new Error("Network unavailable");
                },
                setTimeout: (callback: () => void, delay: number) => {
                    delays.push(delay);
                    queueMicrotask(callback);
                },
            });
            await setImmediate();
            assert.deepEqual(actions, ["show main window"]);
            assert.equal(fetches, expectedFetches);
            if (!onLine) assert.deepEqual(delays, []);
        });
    }
});

function waitingPage(onLine: boolean, channel: string, localization = Promise.resolve("Localized connection message")) {
    const events = new EventTarget();
    const timers = new Map<number, () => void>();
    const navigations: string[] = [];
    let nextTimer = 0;
    const message = { textContent: "" };
    const window = {
        location: {
            hash: `#${new URLSearchParams({ channel, message: "Untrusted fragment text" })}`,
            replace: (url: string) => navigations.push(String(url)),
        },
        navigator: { onLine },
        legcord: {
            getLang: async (key: string) => {
                assert.equal(key, "waiting_for_discord");
                return localization;
            },
        },
        addEventListener: events.addEventListener.bind(events),
        removeEventListener: events.removeEventListener.bind(events),
        setTimeout: (callback: () => void, delay: number) => {
            assert.ok(delay > 0, "avoid an immediate retry loop while DNS is unavailable");
            timers.set(++nextTimer, callback);
            return nextTimer;
        },
        clearTimeout: (id: number) => timers.delete(id),
    };
    runInNewContext(pageScript("../src/discord/offline.html"), {
        window,
        ...window,
        URLSearchParams,
        URL,
        document: { getElementById: () => message },
    });
    return {
        navigations,
        message,
        connect() {
            window.navigator.onLine = true;
            events.dispatchEvent(new Event("online"));
        },
        advanceTimers() {
            for (const [id, callback] of [...timers]) {
                if (timers.delete(id)) callback();
            }
        },
    };
}

describe("Discord connection recovery", () => {
    it("loads the packaged offline HTML file even when the navigation URL carries a channel", async () => {
        const electron = `data:text/javascript,${encodeURIComponent(`
            export const routes = new Map();
            export const app = { whenReady: () => Promise.resolve() };
            export const protocol = { registerSchemesAsPrivileged() {}, handle: (name, fn) => routes.set(name, fn) };
            export const net = { fetch: url => url };
        `)}`;
        const hook = registerHooks({
            resolve(specifier, context, nextResolve) {
                if (specifier === "electron" && context.parentURL?.endsWith("/src/protocol.ts")) {
                    return { url: electron, shortCircuit: true };
                }
                return nextResolve(specifier, context);
            },
        });
        try {
            await import("../src/protocol.ts");
            const { routes } = await import(electron);
            const resource = await routes.get("legcord")({ url: "legcord://html/offline.html#channel=ptb" });
            assert.equal(resource, new URL("../src/html/offline.html", import.meta.url).href);
        } finally {
            hook.deregister();
        }
    });

    it("reconnects while waiting for the localized message", () => {
        const page = waitingPage(false, "ptb", new Promise<string>(() => {}));
        page.connect();
        assert.deepEqual(page.navigations, ["https://ptb.discord.com/app"]);
    });

    it("keeps an offline window and retries once after reconnection", async () => {
        const page = waitingPage(false, "stable");
        await setImmediate();
        assert.equal(page.message.textContent, "Localized connection message");
        page.advanceTimers();
        assert.deepEqual(page.navigations, []);
        page.connect();
        page.connect();
        page.advanceTimers();
        assert.deepEqual(page.navigations, ["https://discord.com/app"]);
    });

    for (const [channel, host] of [
        ["ptb", "ptb.discord.com"],
        ["canary", "canary.discord.com"],
        ["https://example.org", "discord.com"],
        ["constructor", "discord.com"],
    ]) {
        it(`retries a transient failure on a connected link against ${host} (setting: ${channel})`, () => {
            const page = waitingPage(true, channel);
            assert.deepEqual(page.navigations, []);
            page.advanceTimers();
            page.connect();
            page.advanceTimers();
            assert.deepEqual(page.navigations, [`https://${host}/app`]);
        });
    }

    it("handles a failed main-frame Discord connection and preserves other failures", () => {
        const app = "https://ptb.discord.com/app";
        assert.equal(isDiscordConnectionFailure(app, app, -106, true), true); // Disconnected
        assert.equal(isDiscordConnectionFailure(app, app, -105, true), true); // DNS lookup failed
        assert.equal(isDiscordConnectionFailure(app, app, -106, false), false); // Embedded resource
        assert.equal(isDiscordConnectionFailure(app, app, -3, true), false); // Aborted navigation
        assert.equal(isDiscordConnectionFailure(app, app, -202, true), false); // Certificate error
        assert.equal(isDiscordConnectionFailure(app, "https://ptb.discord.com.example.org/app", -105, true), false);
        assert.equal(isDiscordConnectionFailure(app, "legcord://html/offline.html", -105, true), false);
        assert.equal(isDiscordConnectionFailure(app, "blob:https://ptb.discord.com/placeholder", -105, true), false);
        assert.equal(isDiscordConnectionFailure(app, "https://user@ptb.discord.com/app", -105, true), false);
        assert.equal(isDiscordConnectionFailure(app, "https://:pass@ptb.discord.com/app", -105, true), false);
    });
});
