// Fields and lists sit on "paper" (cream in the dark theme). Their text must be dark ink on it, in every theme: a field
// that forgot to say so once showed pale text on cream, which could barely be read.
import { test, expect } from "./fixtures";

const look = (
  page: import("@playwright/test").Page,
  saved: Record<string, unknown>,
) =>
  page.addInitScript(
    ([k, v]) => localStorage.setItem(k as string, JSON.stringify(v)),
    ["cornerfold.look", saved],
  );

const TOOLS = [
  /^Save as text/,
  /Protect with password/,
  /Watermark/,
  /Header and footer/,
  /Page numbers/,
  /Clean up scans/,
  /Pages per sheet/,
  /Fill and sign/,
  /Document details/,
];

for (const theme of ["dark", "light", "midnight"] as const) {
  test(`text on paper is readable in the ${theme} theme`, async ({
    page,
    app,
  }) => {
    await look(page, { theme });
    await app.open();
    await app.add("report.pdf");
    await app.thumbnails(4);
    const checked: string[] = [];
    for (const name of TOOLS) {
      // Each tool is its own step, so a failure names the tool it happened in.
      await test.step(`${name}`, async () => {
        await app.tool(name);
        if (String(name) === String(/^Save as text/)) {
          await page.getByRole("button", { name: "Extract text" }).click();
          await expect(
            page.getByRole("status").filter({ hasText: "Text found" }),
          ).toBeVisible();
        }
        const bad = await page.evaluate(() => {
          const rgba = (c: string) => {
            const cv = document.createElement("canvas");
            cv.width = cv.height = 1;
            const cx = cv.getContext("2d")!;
            cx.fillStyle = c;
            cx.fillRect(0, 0, 1, 1);
            return [...cx.getImageData(0, 0, 1, 1).data];
          };
          const lum = ([r, g, b]: number[]) =>
            [r, g, b]
              .map((v) => v / 255)
              .map((v) =>
                v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
              )
              .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
          const out: string[] = [];
          let seen = 0;
          for (const el of document.querySelectorAll<HTMLElement>(
            ".bg-paper",
          )) {
            if (!el.offsetParent) continue;
            seen++;
            const s = getComputedStyle(el);
            const [a, b] = [lum(rgba(s.color)), lum(rgba(s.backgroundColor))];
            const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
            if (ratio < 4.5)
              out.push(
                `${el.tagName.toLowerCase()} ${el.getAttribute("aria-label") ?? el.id ?? ""}: ${s.color} on ${s.backgroundColor} (${ratio.toFixed(1)}:1)`,
              );
            for (const t of el.querySelectorAll<HTMLElement>(".text-muted")) {
              const [c, d] = [lum(rgba(getComputedStyle(t).color)), b];
              if ((Math.max(c, d) + 0.05) / (Math.min(c, d) + 0.05) < 4.5)
                out.push(
                  `muted text in ${el.tagName.toLowerCase()}: ${getComputedStyle(t).color}`,
                );
            }
          }
          return { seen, out };
        });
        checked.push(`${name}: ${bad.seen}`);
        expect(bad.out, `${name}`).toEqual([]);
        // Close the tool before opening the next. One Escape can land while the sheet is still settling (or while a field
        // holds it), so press until the sheet and its backdrop are gone.
        // Close the tool before opening the next: press Escape until no panel is open (one Escape can land while a panel
        // is still settling). WebKit once timed out on the next Tools click while a panel stayed open.
        await expect(async () => {
          await page.keyboard.press("Escape");
          await expect(page.getByRole("dialog")).toHaveCount(0, {
            timeout: 1000,
          });
          await expect(page.locator(".bg-scrim")).toHaveCount(0, {
            timeout: 1000,
          });
        }).toPass({ timeout: 15_000 });
      });
    }
    expect(checked.length).toBe(TOOLS.length);
  });
}
