import { describe, expect, it } from "bun:test";
import { join } from "node:path";

import { loadAdmxCatalog } from "../server/admx-loader";
import { buildExportBundle, createDefaultDraft } from "./policy-utils";

describe("buildExportBundle", () => {
  it("renders combined registry, PowerShell, and Intune exports for configured policies", async () => {
    const catalog = await loadAdmxCatalog(join(process.cwd(), "admx"));
    const template = catalog.getTemplate("VSCode", "en-us");

    expect(template).toBeDefined();

    const browserTools = template?.policies.find(
      (policy) => policy.name === "BrowserChatTools",
    );
    const allowedExtensions = template?.policies.find(
      (policy) => policy.name === "AllowedExtensions",
    );

    expect(browserTools).toBeDefined();
    expect(allowedExtensions).toBeDefined();

    const browserDraft = createDefaultDraft(browserTools!);
    browserDraft.state = "enabled";
    browserDraft.values.BrowserChatTools = true;

    const allowedDraft = createDefaultDraft(allowedExtensions!);
    allowedDraft.state = "enabled";
    allowedDraft.values.AllowedExtensions = ["ms-python.python", "ms-vscode.cpptools"];

    const bundle = buildExportBundle(
      [
        {
          id: `machine:${browserTools!.id}`,
          policy: browserTools!,
          viewScope: "machine",
          draft: browserDraft,
        },
        {
          id: `machine:${allowedExtensions!.id}`,
          policy: allowedExtensions!,
          viewScope: "machine",
          draft: allowedDraft,
        },
      ],
      "VSCode",
    );

    expect(bundle.reg).toContain("Windows Registry Editor Version 5.00");
    expect(bundle.reg).toContain('"BrowserChatTools"=dword:00000001');
    expect(bundle.reg).toContain('"AllowedExtensions"=hex(7):');

    expect(bundle.powershell).toContain("Set-ItemProperty");
    expect(bundle.powershell).toContain("'BrowserChatTools'");
    expect(bundle.powershell).toContain("'AllowedExtensions'");

    expect(bundle.intune.length).toBe(2);
    expect(bundle.intune[0]?.omaUri).toContain("./Device/Vendor/MSFT/Policy/Config/VSCode~Policy");
    expect(bundle.intune[0]?.payload).toContain("<enabled/>");
    expect(bundle.intune[1]?.payload).toContain("<data id=\"AllowedExtensions\"");
  });
});
