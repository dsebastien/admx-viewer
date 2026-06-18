import { describe, expect, it } from "bun:test";
import { join } from "node:path";

import { loadAdmxCatalog } from "./admx-loader";

describe("loadAdmxCatalog", () => {
  it("loads the local VS Code template and exposes its languages", async () => {
    const catalog = await loadAdmxCatalog(join(process.cwd(), "admx"));

    expect(catalog.templates.length).toBe(1);
    expect(catalog.templates[0]?.id).toBe("VSCode");
    expect(catalog.templates[0]?.languages).toContain("en-us");
    expect(catalog.templates[0]?.languages).toContain("ru-ru");
    expect(catalog.templates[0]?.policyCount).toBe(35);
  });

  it("localizes policy metadata for a requested language", async () => {
    const catalog = await loadAdmxCatalog(join(process.cwd(), "admx"));
    const template = catalog.getTemplate("VSCode", "en-us");

    expect(template).toBeDefined();
    expect(template?.template.displayName).toBe("Visual Studio Code");

    const allowedExtensions = template?.policies.find(
      (policy) => policy.name === "AllowedExtensions",
    );

    expect(allowedExtensions?.displayName).toBe("AllowedExtensions");
    expect(allowedExtensions?.categoryLabels).toContain("Extensions");
    expect(allowedExtensions?.registry.key).toBe("Software\\Policies\\Microsoft\\VSCode");
  });

  it("falls back to the default language when a requested language is unavailable", async () => {
    const catalog = await loadAdmxCatalog(join(process.cwd(), "admx"));
    const template = catalog.getTemplate("VSCode", "xx-yy");

    expect(template).toBeDefined();
    expect(template?.language).toBe("en-us");
    expect(template?.template.defaultLanguage).toBe("en-us");
  });

  it("loads localized category labels from other ADML resources", async () => {
    const catalog = await loadAdmxCatalog(join(process.cwd(), "admx"));
    const template = catalog.getTemplate("VSCode", "ru-ru");

    expect(template).toBeDefined();

    const allowedExtensions = template?.policies.find(
      (policy) => policy.name === "AllowedExtensions",
    );

    expect(allowedExtensions?.categoryLabels).toContain("Расширения");
  });
});
