import type {
  CategoryData,
  ConfiguredPolicy,
  DraftValue,
  ExportBundle,
  IntuneExportItem,
  ListPair,
  PolicyData,
  PolicyDraft,
  PolicyElement,
  PolicyListEntry,
  PolicyState,
  RegistryOperation,
  RegistryScalar,
  SearchFilterKey,
  SearchQuery,
  TemplateData,
  ViewScope,
} from "./admx-types";

const SEARCH_FILTERS = new Set<SearchFilterKey>([
  "name",
  "desc",
  "key",
  "value",
  "class",
  "type",
  "cat",
  "source",
  "supported",
  "oma",
]);

export function normalizeLanguage(language: string): string {
  return language.toLowerCase();
}

export function toTitleScope(scope: ViewScope): "Machine" | "User" {
  return scope === "machine" ? "Machine" : "User";
}

export function toConfigLabel(scope: ViewScope): string {
  return scope === "machine" ? "Computer Configuration" : "User Configuration";
}

export function policySupportsScope(policy: PolicyData, scope: ViewScope): boolean {
  return policy.class === "both" || policy.class === scope;
}

export function createDefaultDraft(policy: PolicyData): PolicyDraft {
  const values: PolicyDraft["values"] = {};

  for (const element of policy.elements) {
    switch (element.kind) {
      case "boolean":
        values[element.id] = false;
        break;
      case "enum":
        values[element.id] = element.options[0]?.id ?? null;
        break;
      case "decimal":
        values[element.id] =
          typeof element.defaultValue === "number" ? element.defaultValue : 0;
        break;
      case "multiText":
        values[element.id] = [];
        break;
      case "list":
        values[element.id] = [];
        break;
      case "text":
        values[element.id] = "";
        break;
      default:
        values[element.id] = null;
    }
  }

  return {
    state: "not-configured",
    values,
  };
}

export function coerceDraft(policy: PolicyData, raw: unknown): PolicyDraft {
  const fallback = createDefaultDraft(policy);

  if (!raw || typeof raw !== "object") {
    return fallback;
  }

  const input = raw as Partial<PolicyDraft>;
  const state = isPolicyState(input.state) ? input.state : fallback.state;
  const values: PolicyDraft["values"] = {};

  for (const element of policy.elements) {
    const current = input.values?.[element.id];
    switch (element.kind) {
      case "boolean":
        values[element.id] = typeof current === "boolean" ? current : false;
        break;
      case "enum":
        values[element.id] =
          typeof current === "string" &&
          element.options.some((option) => option.id === current)
            ? current
            : element.options[0]?.id ?? null;
        break;
      case "decimal":
        values[element.id] =
          typeof current === "number" && Number.isFinite(current)
            ? current
            : typeof fallback.values[element.id] === "number"
              ? fallback.values[element.id]
              : 0;
        break;
      case "multiText":
        values[element.id] = Array.isArray(current)
          ? current.filter((value): value is string => typeof value === "string")
          : [];
        break;
      case "list":
        values[element.id] = Array.isArray(current)
          ? current.filter(isListPair)
          : [];
        break;
      case "text":
        values[element.id] = typeof current === "string" ? current : "";
        break;
      default:
        values[element.id] = null;
    }
  }

  return { state, values };
}

export function validateDraft(policy: PolicyData, draft: PolicyDraft): string[] {
  if (draft.state !== "enabled") {
    return [];
  }

  const errors: string[] = [];
  for (const element of policy.elements) {
    if (!element.required) {
      continue;
    }

    const value = draft.values[element.id];
    switch (element.kind) {
      case "text":
        if (typeof value !== "string" || value.trim().length === 0) {
          errors.push(`${element.label ?? element.valueName} is required.`);
        }
        break;
      case "multiText":
        if (!Array.isArray(value) || value.filter(Boolean).length === 0) {
          errors.push(`${element.label ?? element.valueName} requires at least one value.`);
        }
        break;
      case "list":
        if (!Array.isArray(value) || value.length === 0) {
          errors.push(`${element.label ?? element.valueName} requires at least one entry.`);
        }
        break;
      case "enum":
        if (typeof value !== "string" || value.length === 0) {
          errors.push(`${element.label ?? element.valueName} requires a selection.`);
        }
        break;
      default:
        break;
    }
  }

  return errors;
}

export function parseSearchQuery(raw: string): SearchQuery {
  const filters: SearchQuery["filters"] = {};
  const hasFilters: string[] = [];
  const phrases: string[] = [];
  const freeText: string[] = [];
  const pattern = /"([^"]+)"|(\S+)/g;

  for (const match of raw.matchAll(pattern)) {
    if (match[1]) {
      phrases.push(match[1].toLowerCase());
      continue;
    }

    const token = match[2];
    if (!token) {
      continue;
    }

    const separatorIndex = token.indexOf(":");
    if (separatorIndex > 0) {
      const key = token.slice(0, separatorIndex).toLowerCase() as SearchFilterKey | "has";
      const value = token.slice(separatorIndex + 1).toLowerCase();

      if (key === "has") {
        hasFilters.push(value);
        continue;
      }

      if (SEARCH_FILTERS.has(key)) {
        filters[key] = value;
        continue;
      }
    }

    freeText.push(token.toLowerCase());
  }

  return {
    raw,
    freeText,
    phrases,
    filters,
    hasFilters,
  };
}

export function matchesSearch(
  policy: PolicyData,
  viewScope: ViewScope,
  query: SearchQuery,
  ingestName: string,
): boolean {
  if (!query.raw.trim()) {
    return true;
  }

  const searchable = {
    name: policy.displayName.toLowerCase(),
    desc: policy.description.toLowerCase(),
    key: policy.registry.fullPath.toLowerCase(),
    value: [
      policy.registry.valueName,
      ...policy.elements.map((element) => element.valueName),
      ...policy.elements
        .filter((element) => element.kind === "enum")
        .flatMap((element) => element.options.map((option) => option.label)),
    ]
      .join(" ")
      .toLowerCase(),
    class: (policy.class === "both" ? viewScope : policy.class).toLowerCase(),
    type: policy.registry.valueType.toLowerCase(),
    cat: policy.categoryLabels.join(" ").toLowerCase(),
    source: policy.admxSource.toLowerCase(),
    supported: (policy.supportedOn ?? "").toLowerCase(),
    oma: getOmaUri(policy, viewScope, ingestName).toLowerCase(),
    full: policy.searchIndex,
  };

  for (const [key, value] of Object.entries(query.filters) as Array<
    [SearchFilterKey, string]
  >) {
    if (!value) {
      continue;
    }

    if (!searchable[key].includes(value)) {
      return false;
    }
  }

  for (const filter of query.hasFilters) {
    if (filter === "elements" && policy.elements.length === 0) {
      return false;
    }
  }

  for (const phrase of query.phrases) {
    if (!searchable.full.includes(phrase)) {
      return false;
    }
  }

  for (const term of query.freeText) {
    if (!searchable.full.includes(term)) {
      return false;
    }
  }

  return true;
}

export function buildPolicyListEntries(
  template: TemplateData,
  selectedScope: ViewScope,
  selectedCategoryId: string | null,
  query: SearchQuery,
  ingestName: string,
): PolicyListEntry[] {
  const hasSearch = query.raw.trim().length > 0;
  const entries: PolicyListEntry[] = [];

  for (const policy of template.policies) {
    if (hasSearch) {
      if (policy.class === "both") {
        for (const scope of ["machine", "user"] as const) {
          if (matchesSearch(policy, scope, query, ingestName)) {
            entries.push({
              id: `${scope}:${policy.id}`,
              policy,
              viewScope: scope,
            });
          }
        }
      } else {
        const scope = policy.class;
        if (matchesSearch(policy, scope, query, ingestName)) {
          entries.push({
            id: `${scope}:${policy.id}`,
            policy,
            viewScope: scope,
          });
        }
      }

      continue;
    }

    if (!policySupportsScope(policy, selectedScope)) {
      continue;
    }

    if (
      selectedCategoryId &&
      !policy.categoryPathIds.includes(selectedCategoryId)
    ) {
      continue;
    }

    entries.push({
      id: `${selectedScope}:${policy.id}`,
      policy,
      viewScope: selectedScope,
    });
  }

  return entries.sort((left, right) =>
    left.policy.displayName.localeCompare(right.policy.displayName),
  );
}

export function buildCategoryTree(
  categories: CategoryData[],
  policies: PolicyData[],
  scope: ViewScope,
): Array<CategoryData & { children: string[]; count: number }> {
  const counts = new Map<string, number>();
  for (const policy of policies) {
    if (!policySupportsScope(policy, scope)) {
      continue;
    }

    for (const categoryId of policy.categoryPathIds) {
      counts.set(categoryId, (counts.get(categoryId) ?? 0) + 1);
    }
  }

  return categories
    .filter((category) => (counts.get(category.id) ?? 0) > 0)
    .map((category) => ({
      ...category,
      children: categories
        .filter((candidate) => candidate.parentId === category.id)
        .map((candidate) => candidate.id),
      count: counts.get(category.id) ?? 0,
    }))
    .sort((left, right) => left.displayName.localeCompare(right.displayName));
}

export function getOmaUri(
  policy: PolicyData,
  scope: ViewScope,
  ingestName: string,
): string {
  const areaName = [
    sanitizeAreaName(ingestName),
    "Policy",
    ...policy.categoryPathIds
      .map((id) => id.split("::").at(-1) ?? id)
      .filter(Boolean),
  ].join("~");
  const root = scope === "machine" ? "./Device" : "./User";

  return `${root}/Vendor/MSFT/Policy/Config/${areaName}/${policy.name}`;
}

export function buildOperations(
  policy: PolicyData,
  draft: PolicyDraft,
  scope: ViewScope,
): RegistryOperation[] {
  const operations: RegistryOperation[] = [];
  const mainHive = scope === "machine" ? "HKLM:" : "HKCU:";
  const mainPath = `${mainHive}\\${policy.registry.key}`;
  const mainValueName = policy.registry.valueName;

  const addListOperations = (items: PolicyData["registry"]["enabledList"] | PolicyData["registry"]["disabledList"]) => {
    if (!items) {
      return;
    }

    for (const item of items) {
      const path = `${mainHive}\\${item.key ?? policy.registry.key}`;
      if ((item.key ?? policy.registry.key) !== policy.registry.key) {
        operations.push({ op: "ensure-key", path });
      }
      operations.push({
        op: "set-value",
        path,
        name: item.valueName,
        valueType: item.valueType === "DWORD" ? "DWord" : "String",
        value: item.value,
      });
    }
  };

  if (draft.state === "not-configured") {
    if (policy.registry.hasOwnValueName && mainValueName) {
      operations.push({
        op: "remove-value",
        path: mainPath,
        name: mainValueName,
      });
    }

    for (const element of policy.elements) {
      if (element.kind === "list" && element.key) {
        operations.push({
          op: "remove-key",
          path: `${mainHive}\\${element.key}`,
        });
      } else if (element.valueName) {
        operations.push({
          op: "remove-value",
          path: mainPath,
          name: element.valueName,
        });
      }
    }

    const seen = new Set<string>();
    for (const list of [policy.registry.enabledList, policy.registry.disabledList]) {
      if (!list) {
        continue;
      }
      for (const item of list) {
        const path = `${mainHive}\\${item.key ?? policy.registry.key}`;
        const signature = `${path}!${item.valueName}`;
        if (seen.has(signature)) {
          continue;
        }
        seen.add(signature);
        operations.push({
          op: "remove-value",
          path,
          name: item.valueName,
        });
      }
    }

    return operations;
  }

  operations.push({
    op: "ensure-key",
    path: mainPath,
  });

  const toggleValue =
    draft.state === "enabled"
      ? policy.registry.enabledValue
      : policy.registry.disabledValue;

  if (policy.registry.hasOwnValueName && mainValueName) {
    if (toggleValue) {
      operations.push(registryScalarToSetOperation(mainPath, mainValueName, toggleValue));
    } else {
      operations.push({
        op: "set-value",
        path: mainPath,
        name: mainValueName,
        valueType: "DWord",
        value: draft.state === "enabled" ? 1 : 0,
      });
    }
  }

  if (draft.state === "disabled") {
    for (const element of policy.elements) {
      if (element.kind === "list" && element.key) {
        operations.push({
          op: "remove-key",
          path: `${mainHive}\\${element.key}`,
        });
      } else if (element.valueName) {
        operations.push({
          op: "remove-value",
          path: mainPath,
          name: element.valueName,
        });
      }
    }

    addListOperations(policy.registry.disabledList);
    return operations;
  }

  for (const element of policy.elements) {
    const value = draft.values[element.id];
    switch (element.kind) {
      case "boolean": {
        if (!element.valueName) {
          break;
        }
        const scalar = value === true ? element.trueValue : element.falseValue;
        operations.push(registryScalarToSetOperation(mainPath, element.valueName, scalar));
        break;
      }
      case "enum": {
        if (!element.valueName || typeof value !== "string") {
          break;
        }
        const option = element.options.find((candidate) => candidate.id === value);
        if (!option) {
          break;
        }
        operations.push(registryScalarToSetOperation(mainPath, element.valueName, option.value));
        break;
      }
      case "decimal": {
        if (!element.valueName || typeof value !== "number") {
          break;
        }
        operations.push({
          op: "set-value",
          path: mainPath,
          name: element.valueName,
          valueType: "DWord",
          value,
        });
        break;
      }
      case "text": {
        if (!element.valueName) {
          break;
        }
        const stringValue = typeof value === "string" ? value : "";
        if (stringValue.length === 0) {
          operations.push({
            op: "remove-value",
            path: mainPath,
            name: element.valueName,
          });
        } else {
          operations.push({
            op: "set-value",
            path: mainPath,
            name: element.valueName,
            valueType: "String",
            value: stringValue,
          });
        }
        break;
      }
      case "multiText": {
        if (!element.valueName) {
          break;
        }
        const values = Array.isArray(value)
          ? value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
          : [];
        if (values.length === 0) {
          operations.push({
            op: "remove-value",
            path: mainPath,
            name: element.valueName,
          });
        } else {
          operations.push({
            op: "set-value",
            path: mainPath,
            name: element.valueName,
            valueType: "MultiString",
            value: values,
          });
        }
        break;
      }
      case "list": {
        const listPath = element.key
          ? `${mainHive}\\${element.key}`
          : null;
        if (!listPath) {
          break;
        }
        const pairs = Array.isArray(value)
          ? value.filter(isListPair)
          : [];
        operations.push({
          op: "remove-key",
          path: listPath,
          remediationOnly: true,
        });
        if (pairs.length > 0) {
          operations.push({
            op: "ensure-key",
            path: listPath,
          });
          for (const pair of pairs) {
            operations.push({
              op: "set-value",
              path: listPath,
              name: pair.name,
              valueType: "String",
              value: pair.value,
            });
          }
        }
        break;
      }
      default:
        break;
    }
  }

  addListOperations(policy.registry.enabledList);
  return operations;
}

export function buildExportBundle(
  configuredPolicies: ConfiguredPolicy[],
  ingestName: string,
): ExportBundle {
  const active = configuredPolicies.filter(
    (entry) => entry.draft.state !== "not-configured",
  );
  const regBlocks = [
    "Windows Registry Editor Version 5.00",
    "",
  ];
  const psBlocks: string[] = [];
  const intune: IntuneExportItem[] = [];

  for (const entry of active) {
    regBlocks.push(renderRegBlock(entry), "");
    psBlocks.push(renderPowerShellBlock(entry), "");
    intune.push(renderIntuneItem(entry, ingestName));
  }

  return {
    reg: active.length > 0 ? regBlocks.join("\n").trimEnd() : "; No configured policies.",
    powershell:
      active.length > 0 ? psBlocks.join("\n").trimEnd() : "# No configured policies.",
    intune,
    json: JSON.stringify(
      active.map((entry) => ({
        scope: entry.viewScope,
        policyId: entry.policy.id,
        policyName: entry.policy.displayName,
        state: entry.draft.state,
        values: entry.draft.values,
      })),
      null,
      2,
    ),
  };
}

export function getConfiguredPolicies(
  template: TemplateData,
  drafts: Record<string, PolicyDraft>,
): ConfiguredPolicy[] {
  const configured: ConfiguredPolicy[] = [];

  for (const policy of template.policies) {
    for (const scope of getSupportedScopes(policy)) {
      const key = getDraftKey(scope, policy.id);
      const draft = drafts[key];
      if (!draft || draft.state === "not-configured") {
        continue;
      }
      configured.push({
        id: key,
        policy,
        viewScope: scope,
        draft,
      });
    }
  }

  return configured.sort((left, right) =>
    left.policy.displayName.localeCompare(right.policy.displayName),
  );
}

export function getDraftKey(scope: ViewScope, policyId: string): string {
  return `${scope}:${policyId}`;
}

export function getSupportedScopes(policy: PolicyData): ViewScope[] {
  if (policy.class === "both") {
    return ["machine", "user"];
  }
  return [policy.class];
}

function isPolicyState(value: unknown): value is PolicyState {
  return value === "not-configured" || value === "disabled" || value === "enabled";
}

function isListPair(value: unknown): value is ListPair {
  return (
    !!value &&
    typeof value === "object" &&
    typeof (value as ListPair).name === "string" &&
    typeof (value as ListPair).value === "string"
  );
}

function sanitizeAreaName(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, "_");
}

function registryScalarToSetOperation(
  path: string,
  name: string,
  scalar: RegistryScalar,
): RegistryOperation {
  return {
    op: "set-value",
    path,
    name,
    valueType: scalar.kind === "decimal" ? "DWord" : "String",
    value: scalar.value,
  };
}

function renderRegBlock(entry: ConfiguredPolicy): string {
  const operations = buildOperations(entry.policy, entry.draft, entry.viewScope).filter(
    (operation) => !operation.remediationOnly,
  );
  const lines = [
    `; Policy: ${entry.policy.displayName}`,
    `; Scope: ${toConfigLabel(entry.viewScope)}`,
    `; State: ${entry.draft.state}`,
  ];
  if (entry.policy.supportedOn) {
    lines.push(`; Supported on: ${entry.policy.supportedOn}`);
  }
  lines.push("");

  let currentPath = "";
  for (const operation of operations) {
    if (operation.op === "remove-key") {
      lines.push(`[-${expandHivePath(operation.path)}]`);
      continue;
    }

    if (operation.path !== currentPath) {
      currentPath = operation.path;
      lines.push(`[${expandHivePath(operation.path)}]`);
    }

    if (operation.op === "ensure-key") {
      continue;
    }

    if (operation.op === "remove-value") {
      lines.push(`"${escapeRegString(operation.name)}"=-`);
      continue;
    }

    if (operation.valueType === "DWord") {
      lines.push(
        `"${escapeRegString(operation.name)}"=dword:${Number(operation.value)
          .toString(16)
          .padStart(8, "0")}`,
      );
      continue;
    }

    if (operation.valueType === "MultiString") {
      lines.push(
        `"${escapeRegString(operation.name)}"=hex(7):${encodeMultiString(
          operation.value as string[],
        )}`,
      );
      continue;
    }

    lines.push(
      `"${escapeRegString(operation.name)}"="${escapeRegString(String(operation.value))}"`,
    );
  }

  return lines.join("\n");
}

function renderPowerShellBlock(entry: ConfiguredPolicy): string {
  const operations = buildOperations(entry.policy, entry.draft, entry.viewScope);
  const lines = [
    `# Policy: ${entry.policy.displayName}`,
    `# Scope: ${toConfigLabel(entry.viewScope)}`,
    `# State: ${entry.draft.state}`,
  ];
  if (entry.policy.supportedOn) {
    lines.push(`# Supported on: ${entry.policy.supportedOn}`);
  }
  lines.push("");

  for (const operation of operations) {
    switch (operation.op) {
      case "ensure-key":
        lines.push(`New-Item -Path ${psQuote(operation.path)} -Force | Out-Null`);
        break;
      case "remove-key":
        lines.push(
          `Remove-Item -Path ${psQuote(operation.path)} -Recurse -ErrorAction SilentlyContinue`,
        );
        break;
      case "remove-value":
        lines.push(
          `Remove-ItemProperty -Path ${psQuote(operation.path)} -Name ${psQuote(operation.name)} -ErrorAction SilentlyContinue`,
        );
        break;
      case "set-value": {
        const typeArg =
          operation.valueType === "DWord"
            ? "DWord"
            : operation.valueType === "MultiString"
              ? "MultiString"
              : "String";
        const valueArg =
          operation.valueType === "DWord"
            ? String(operation.value)
            : operation.valueType === "MultiString"
              ? `@(${(operation.value as string[]).map((item) => psQuote(item)).join(", ")})`
              : psQuote(String(operation.value));
        lines.push(
          `Set-ItemProperty -Path ${psQuote(operation.path)} -Name ${psQuote(operation.name)} -Type ${psQuote(typeArg)} -Value ${valueArg}`,
        );
        break;
      }
    }
  }

  return lines.join("\n");
}

function renderIntuneItem(entry: ConfiguredPolicy, ingestName: string): IntuneExportItem {
  const policy = entry.policy;
  const omaUri = getOmaUri(policy, entry.viewScope, ingestName);
  const lines: string[] = [];

  if (entry.draft.state === "not-configured") {
    lines.push("<!-- Remove this policy from the profile to return it to Not Configured. -->");
  } else if (entry.draft.state === "disabled") {
    lines.push("<disabled/>");
  } else {
    lines.push("<enabled/>");
    for (const element of policy.elements) {
      const value = entry.draft.values[element.id];
      if (value === null) {
        continue;
      }

      switch (element.kind) {
        case "boolean":
          lines.push(
            `<data id="${escapeXmlAttribute(element.id)}" value="${value === true ? "true" : "false"}" />`,
          );
          break;
        case "enum": {
          const option = element.options.find((candidate) => candidate.id === value);
          if (option) {
            lines.push(
              `<data id="${escapeXmlAttribute(element.id)}" value="${escapeXmlAttribute(
                String(option.value.value),
              )}" />`,
            );
          }
          break;
        }
        case "decimal":
          if (typeof value === "number") {
            lines.push(
              `<data id="${escapeXmlAttribute(element.id)}" value="${escapeXmlAttribute(
                String(value),
              )}" />`,
            );
          }
          break;
        case "text":
          if (typeof value === "string" && value.length > 0) {
            lines.push(
              `<data id="${escapeXmlAttribute(element.id)}" value="${escapeXmlAttribute(value)}" />`,
            );
          }
          break;
        case "multiText":
          if (Array.isArray(value) && value.length > 0) {
            lines.push(
              `<data id="${escapeXmlAttribute(element.id)}" value="${escapeXmlAttribute(
                value.join("\uF000"),
              )}" />`,
            );
          }
          break;
        case "list":
          if (Array.isArray(value) && value.length > 0) {
            const encoded = value.map((pair) => `${pair.name}\uF000${pair.value}`).join("\uF000");
            lines.push(
              `<data id="${escapeXmlAttribute(element.id)}" value="${escapeXmlAttribute(encoded)}" />`,
            );
          }
          break;
        default:
          break;
      }
    }
  }

  return {
    omaUri,
    scope: entry.viewScope,
    policyName: policy.displayName,
    payload: lines.join("\n"),
  };
}

function escapeRegString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function expandHivePath(path: string): string {
  if (path.startsWith("HKLM:\\")) {
    return path.replace("HKLM:\\", "HKEY_LOCAL_MACHINE\\");
  }
  if (path.startsWith("HKCU:\\")) {
    return path.replace("HKCU:\\", "HKEY_CURRENT_USER\\");
  }
  return path;
}

function encodeMultiString(values: string[]): string {
  const bytes: string[] = [];
  for (const value of values) {
    for (const character of value) {
      const codePoint = character.charCodeAt(0);
      bytes.push((codePoint & 0xff).toString(16).padStart(2, "0"));
      bytes.push(((codePoint >> 8) & 0xff).toString(16).padStart(2, "0"));
    }
    bytes.push("00", "00");
  }
  bytes.push("00", "00");
  return bytes.join(",");
}

function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function escapeXmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
