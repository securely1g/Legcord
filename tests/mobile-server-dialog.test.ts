import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const chrome =
    process.env.CHROME_BIN ??
    ["chromium", "chromium-browser", "google-chrome"].find((bin) => spawnSync(bin, ["--version"]).status === 0);

test("the mobile server picker fits its viewport without resizing other dialogs", {
    skip: !chrome && "Set CHROME_BIN to run the offline layout test",
}, () => {
    if (!chrome) return;
    const css = readFileSync(new URL("../assets/app/css/mobile.css", import.meta.url), "utf8");
    // Reproduce the two independent constraints seen on the phone. A wider dialog
    // alone still leaves the template list overflowing the short inner panel.
    const fixture = `<!doctype html><style>
        body { margin: 0; display: grid; height: 100dvh; place-items: center; }
        [role="dialog"] > div { height: 222px; max-height: 222px; display: flex; flex-direction: column; }
        header, footer { flex: none; height: 100px; }
        main { overflow-y: auto; }
        article { height: 500px; }
        ${css}
    </style>
    <section role="dialog" style="width:48px;height:222px"><div>
        <header>Create Your Server</header>
        <main class="templatesList_fixture"><article>Templates</article></main>
        <footer>Join a Server</footer>
    </div></section>`;
    const cases = [
        [320, 480, true, true],
        [320, 300, true, true],
        [480, 952, true, true],
        [600, 800, true, true],
        [601, 800, true, true],
        [480, 952, false, true],
        [480, 952, true, false],
    ] as const;
    const dir = mkdtempSync(join(tmpdir(), "legcord-dialog-"));
    try {
        const file = join(dir, "layout.html");
        // Use real CSS viewports independent of the host browser's minimum window size.
        writeFileSync(
            file,
            `<!doctype html><title></title><body><script>
            const results = [];
            for (const [width, height, mobile, picker] of ${JSON.stringify(cases)}) {
                const frame = document.body.appendChild(document.createElement("iframe"));
                frame.width = width;
                frame.height = height;
                const doc = frame.contentDocument;
                doc.open();
                doc.write(${JSON.stringify(fixture)});
                doc.close();
                doc.documentElement.dataset.legcordMobile = String(mobile);
                // Cover natural sizing and stale desktop dimensions after a viewport change.
                if (width === 600) doc.querySelector("section").removeAttribute("style");
                if (height === 300) doc.querySelector("section").style.cssText = "width:600px;height:700px";
                if (!picker) doc.querySelector("main").className = "messages_fixture";
                const rect = selector => doc.querySelector(selector).getBoundingClientRect();
                const dialog = rect("section");
                const panel = rect("section > div");
                results.push([dialog.width, dialog.height, panel.width, panel.height,
                    dialog.left >= 0 && dialog.right <= width && dialog.top >= 0 && dialog.bottom <= height,
                    rect("main").height > 0 && rect("footer").bottom <= dialog.bottom]);
            }
            document.title = JSON.stringify(results);
        </script>`,
        );
        const result = spawnSync(
            chrome,
            [
                "--headless",
                "--disable-background-networking",
                "--no-first-run",
                `--user-data-dir=${join(dir, "profile")}`,
                "--dump-dom",
                pathToFileURL(file).href,
            ],
            { encoding: "utf8", timeout: 20_000 },
        );
        assert.equal(result.status, 0, result.stderr || result.error?.message);
        const sizes = JSON.parse(result.stdout.match(/<title>(.*?)<\/title>/)?.[1] || "[]");
        assert.equal(sizes.length, cases.length);
        for (const [index, [width, height, mobile, picker]] of cases.entries()) {
            const [w, h] =
                mobile && picker && width <= 600 ? [Math.min(440, width - 32), Math.min(640, height - 48)] : [48, 222];
            assert.deepEqual(sizes[index], [w, h, w, h, true, true], JSON.stringify(cases[index]));
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
