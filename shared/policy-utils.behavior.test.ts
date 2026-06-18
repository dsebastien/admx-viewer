import { beforeAll, describe, expect, it } from "bun:test";
import { join } from "node:path";

import { loadAdmxCatalog } from "../server/admx-loader";
import type { ConfiguredPolicy, PolicyData, PolicyDraft, TemplateData } from "./admx-types";
import {
  buildCategoryTree,
  buildExportBundle,
  buildOperations,
  buildPolicyListEntries,
  coerceDraft,
  createDefaultDraft,
  getConfiguredPolicies,
  getDraftKey,
  parseSearchQuery,
  validateDraft,
} from "./policy-utils";

let template: TemplateData;

beforeAll(async () => {
  const catalog = await loadAdmxCatalog(join(process.cwd(), "admx"));
  const loaded = catalog.getTemplate("VSCode", "en-us");

  if (!loaded) {
    throw new Error("Expected VSCode template to be available.");
  }

  template = loaded;
});

function getPolicy(name: string): PolicyData {
  const policy = template.policies.find((candidate) => candidate.name === name);

  if (!policy) {
    throw new Error(`Expected policy ${name} to exist.`);
  }

  return policy;
}

describe("parseSearchQuery", () => {
  it("extracts filters, has-clauses, phrases, and free text", () => {
    const query = parseSearchQuery(
      'name:allowed class:machine has:elements "extension gallery" chat',
    );

    expect(query.filters).toEqual({
      name: "allowed",
      class: "machine",
    });
    expect(query.hasFilters).toEqual(["elements"]);
    expect(query.phrases).toEqual(["extension gallery"]);
    expect(query.freeText).toEqual(["chat"]);
  });
});

describe("buildPolicyListEntries", () => {
  it("returns both machine and user entries for dual-scope policies when searching", () => {
    const entries = buildPolicyListEntries(
      template,
      "machine",
      null,
      parseSearchQuery("name:allowedextensions has:elements"),
      "VS Code Policy",
    );

    expect(entries).toHaveLength(2);
    expect(entries.map((entry) => entry.id).sort()).toEqual([
      "machine:Microsoft.Policies.VSCode::AllowedExtensions",
      "user:Microsoft.Policies.VSCode::AllowedExtensions",
    ]);
  });

  it("limits browse results to the selected category and scope when search is empty", () => {
    const extensionsCategory = template.categories.find(
      (category) => category.displayName === "Extensions",
    );

    expect(extensionsCategory).toBeDefined();

    const entries = buildPolicyListEntries(
      template,
      "machine",
      extensionsCategory?.id ?? null,
      parseSearchQuery(""),
      "VSCode",
    );

    expect(entries).toHaveLength(4);
    expect(entries.every((entry) => entry.id.startsWith("machine:"))).toBe(true);
    expect(entries.every((entry) => entry.policy.categoryLabels.includes("Extensions"))).toBe(
      true,
    );
  });
});

describe("draft handling", () => {
  it("coerces malformed persisted drafts back to safe defaults", () => {
    const multiTextPolicy = getPolicy("AllowedExtensions");
    const enumPolicy = getPolicy("ChatMCP");

    const coercedMultiText = coerceDraft(multiTextPolicy, {
      state: "enabled",
      values: {
        AllowedExtensions: ["ms-python.python", 42, null],
      },
    });
    const coercedEnum = coerceDraft(enumPolicy, {
      state: "bogus",
      values: {
        ChatMCP: "not-an-option",
      },
    });

    expect(coercedMultiText.state).toBe("enabled");
    expect(coercedMultiText.values.AllowedExtensions).toEqual(["ms-python.python"]);
    expect(coercedEnum.state).toBe("not-configured");
    expect(coercedEnum.values.ChatMCP).toBe("ChatMCP:0");
  });

  it("reports required-value errors only for enabled drafts", () => {
    const textPolicy = getPolicy("ExtensionGalleryServiceUrl");
    const multiTextPolicy = getPolicy("AllowedExtensions");

    const textDraft = createDefaultDraft(textPolicy);
    textDraft.state = "enabled";

    const multiTextDraft = createDefaultDraft(multiTextPolicy);
    multiTextDraft.state = "enabled";

    expect(validateDraft(textPolicy, textDraft)).toEqual([
      "ExtensionGalleryServiceUrl is required.",
    ]);
    expect(validateDraft(multiTextPolicy, multiTextDraft)).toEqual([
      "AllowedExtensions requires at least one value.",
    ]);

    textDraft.state = "not-configured";
    expect(validateDraft(textPolicy, textDraft)).toEqual([]);
  });

  it("collects configured policies for both supported scopes", () => {
    const policy = getPolicy("BrowserChatTools");

    const machineDraft = createDefaultDraft(policy);
    machineDraft.state = "enabled";
    machineDraft.values.BrowserChatTools = true;

    const userDraft = createDefaultDraft(policy);
    userDraft.state = "disabled";

    const configured = getConfiguredPolicies(template, {
      [getDraftKey("machine", policy.id)]: machineDraft,
      [getDraftKey("user", policy.id)]: userDraft,
    });

    const browserEntries = configured.filter((entry) => entry.policy.id === policy.id);

    expect(browserEntries).toHaveLength(2);
    expect(browserEntries.map((entry) => entry.viewScope).sort()).toEqual([
      "machine",
      "user",
    ]);
  });
});

describe("registry and export behavior", () => {
  it("builds aggregate category counts for the selected scope", () => {
    const tree = buildCategoryTree(template.categories, template.policies, "machine");

    const root = tree.find((category) => category.displayName === "Visual Studio Code");
    const extensions = tree.find((category) => category.displayName === "Extensions");

    expect(root?.count).toBe(35);
    expect(extensions?.count).toBe(4);
  });

  it("builds multi-string registry operations for enabled multi-text policies", () => {
    const policy = getPolicy("AllowedExtensions");
    const draft = createDefaultDraft(policy);

    draft.state = "enabled";
    draft.values.AllowedExtensions = ["ms-python.python", "ms-vscode.cpptools"];

    const operations = buildOperations(policy, draft, "machine");

    expect(operations).toContainEqual({
      op: "ensure-key",
      path: "HKLM:\\Software\\Policies\\Microsoft\\VSCode",
    });
    expect(operations).toContainEqual({
      op: "set-value",
      path: "HKLM:\\Software\\Policies\\Microsoft\\VSCode",
      name: "AllowedExtensions",
      valueType: "MultiString",
      value: ["ms-python.python", "ms-vscode.cpptools"],
    });
  });

  it("removes configured values when a policy returns to not configured", () => {
    const policy = getPolicy("AllowedExtensions");
    const draft = createDefaultDraft(policy);
    const operations = buildOperations(policy, draft, "machine");

    expect(operations).toContainEqual({
      op: "remove-value",
      path: "HKLM:\\Software\\Policies\\Microsoft\\VSCode",
      name: "AllowedExtensions",
    });
  });

  it("renders list-based exports for policies that store named entries", () => {
    const listPolicy: PolicyData = {
      id: "Example.Policy::ServerList",
      name: "ServerList",
      displayName: "ServerList",
      description: "Mock list policy",
      class: "machine",
      categoryPathIds: [],
      categoryLabels: [],
      admxSource: "Example.admx",
      namespace: "Example.Policy",
      registry: {
        hive: "HKLM",
        key: "Software\\Policies\\Example",
        fullPath: "HKLM\\Software\\Policies\\Example",
        valueName: "",
        valueType: "SZ",
        hasOwnValueName: false,
      },
      elements: [
        {
          id: "ServerList",
          kind: "list",
          valueName: "",
          required: true,
          key: "Software\\Policies\\Example\\Servers",
        },
      ],
      searchIndex: "serverlist mock list policy",
    };

    const draft: PolicyDraft = {
      state: "enabled",
      values: {
        ServerList: [
          { name: "api", value: "https://example.test" },
          { name: "cdn", value: "https://cdn.test" },
        ],
      },
    };

    const configured: ConfiguredPolicy[] = [
      {
        id: "machine:Example.Policy::ServerList",
        policy: listPolicy,
        viewScope: "machine",
        draft,
      },
    ];

    const bundle = buildExportBundle(configured, "Custom ADMX");

    expect(bundle.reg).toContain("[HKEY_LOCAL_MACHINE\\Software\\Policies\\Example\\Servers]");
    expect(bundle.reg).toContain('"api"="https://example.test"');
    expect(bundle.reg).toContain('"cdn"="https://cdn.test"');

    expect(bundle.powershell).toContain(
      "Remove-Item -Path 'HKLM:\\Software\\Policies\\Example\\Servers' -Recurse",
    );
    expect(bundle.powershell).toContain(
      "Set-ItemProperty -Path 'HKLM:\\Software\\Policies\\Example\\Servers' -Name 'api'",
    );

    expect(bundle.intune).toHaveLength(1);
    expect(bundle.intune[0]?.omaUri).toBe(
      "./Device/Vendor/MSFT/Policy/Config/Custom_ADMX~Policy/ServerList",
    );
    expect(bundle.intune[0]?.payload).toContain(
      'value="api\uF000https://example.test\uF000cdn\uF000https://cdn.test"',
    );
  });
});
