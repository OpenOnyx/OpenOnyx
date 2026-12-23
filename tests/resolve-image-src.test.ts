import { describe, expect, it } from "vitest";
import { formatShortImageSrc, resolveVaultImageSrc } from "../src/utils/resolveImageSrc";

describe("resolveVaultImageSrc", () => {
  it("returns empty values unchanged", () => {
    expect(resolveVaultImageSrc("")).toBe("");
  });

  it("keeps remote, data, file, and vault urls", () => {
    expect(resolveVaultImageSrc("https://example.com/a.png")).toBe("https://example.com/a.png");
    expect(resolveVaultImageSrc("file:///tmp/a.png")).toBe("file:///tmp/a.png");
    expect(resolveVaultImageSrc("vault://local/a.png")).toBe("vault://local/a.png");
    expect(resolveVaultImageSrc("data:image/png;base64,abc")).toBe("data:image/png;base64,abc");
  });

  it("repairs missing data: prefixes on base64 strings", () => {
    expect(resolveVaultImageSrc("drata:image/jpeg;base64,qqq")).toBe("data:image/jpeg;base64,qqq");
  });

  it("maps vault-relative paths to vault:// and encodes spaces", () => {
    expect(resolveVaultImageSrc("attachments/my photo.png")).toBe(
      "vault://local/attachments/my%20photo.png",
    );
    expect(resolveVaultImageSrc("/attachments/a.png")).toBe("vault://local/attachments/a.png");
    expect(resolveVaultImageSrc("./attachments/a.png")).toBe("vault://local/attachments/a.png");
  });
});

describe("formatShortImageSrc", () => {
  it("shortens data URIs, long remote URLs, and deep local paths", () => {
    const data = `data:image/png;base64,${"A".repeat(4000)}`;
    expect(formatShortImageSrc(data)).toBe("data:image/png (~3 KB)");

    const longUrl = "https://cdn.example.com/org/assets/2026/12/very-long-folder-name/diagram.png?token=abcdef";
    const shortRemote = formatShortImageSrc(longUrl);
    expect(shortRemote.length).toBeLessThanOrEqual(42);
    expect(shortRemote).toContain("cdn.example.com");
    expect(shortRemote).toContain("diagram.png");

    const deepLocal = "assets/screenshots/project/2026/december/architecture-overview.png";
    const shortLocal = formatShortImageSrc(deepLocal);
    expect(shortLocal.length).toBeLessThanOrEqual(42);
    expect(shortLocal).toContain("assets/");
    expect(shortLocal).toContain("architecture-overview.png");
  });
});
