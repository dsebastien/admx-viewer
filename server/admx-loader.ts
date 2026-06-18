import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { XMLParser } from "fast-xml-parser";

import type {
  CategoryData,
  CatalogResponse,
  EnumOption,
  PolicyData,
  PolicyElement,
  PolicyRegistry,
  PolicyScope,
  RegistryListItem,
  RegistryScalar,
  TemplateData,
  TemplateSummary,
} from "../shared/admx-types";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  parseTagValue: false,
  trimValues: false,
});

interface PresentationControl {
  type: string;
  refId?: string;
  label?: string;
  defaultValue?: number;
}

interface LanguageResources {
  strings: Map<string, string>;
  presentations: Map<string, PresentationControl[]>;
}

interface ParsedCategory {
  id: string;
  localName: string;
  displayNameRef?: string;
  parentId?: string;
}

interface ParsedElementBase {
  id: string;
  kind: PolicyElement["kind"];
  valueName: string;
  required: boolean;
  label?: string;
  key?: string;
}

interface ParsedElementBoolean extends ParsedElementBase {
  kind: "boolean";
  trueValue: RegistryScalar;
  falseValue: RegistryScalar;
}

interface ParsedElementText extends ParsedElementBase {
  kind: "text";
  maxLength?: number;
}

interface ParsedElementMultiText extends ParsedElementBase {
  kind: "multiText";
}

interface ParsedElementEnum extends ParsedElementBase {
  kind: "enum";
  options: Array<{
    id: string;
    labelRef?: string;
    value: RegistryScalar;
  }>;
}

interface ParsedElementDecimal extends ParsedElementBase {
  kind: "decimal";
  minValue?: number;
  maxValue?: number;
}

interface ParsedElementList extends ParsedElementBase {
  kind: "list";
  key?: string;
}

interface ParsedElementUnsupported extends ParsedElementBase {
  kind: "unsupported";
  unsupportedType: string;
}

type ParsedElement =
  | ParsedElementBoolean
  | ParsedElementText
  | ParsedElementMultiText
  | ParsedElementEnum
  | ParsedElementDecimal
  | ParsedElementList
  | ParsedElementUnsupported;

interface ParsedPolicy {
  id: string;
  name: string;
  displayNameRef?: string;
  explainTextRef?: string;
  class: PolicyScope;
  categoryId?: string;
  supportedOnId?: string;
  presentationId?: string;
  registry: PolicyRegistry;
  elements: ParsedElement[];
}

interface ParsedTemplate {
  id: string;
  fileName: string;
  namespace: string;
  targetPrefix: string;
  displayNameKey: string;
  categories: ParsedCategory[];
  policies: ParsedPolicy[];
  supportedOnDefinitions: Map<string, string | undefined>;
  languages: Map<string, LanguageResources>;
}

export interface LoadedCatalog {
  generatedAt: string;
  templates: TemplateSummary[];
  getTemplate(id: string, language?: string): TemplateData | undefined;
}

export async function loadAdmxCatalog(admxRoot: string): Promise<LoadedCatalog> {
  const entries = await readdir(admxRoot, { withFileTypes: true });
  const admxFiles = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".admx"))
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right));

  const templates = new Map<string, ParsedTemplate>();
  for (const fileName of admxFiles) {
    const template = await parseTemplate(join(admxRoot, fileName), admxRoot);
    templates.set(template.id, template);
  }

  const summaries = Array.from(templates.values()).map((template) =>
    summarizeTemplate(template),
  );

  return {
    generatedAt: new Date().toISOString(),
    templates: summaries,
    getTemplate(id, language) {
      const template = templates.get(id);
      if (!template) {
        return undefined;
      }

      return localizeTemplate(template, language);
    },
  };
}

export function buildCatalogResponse(catalog: LoadedCatalog): CatalogResponse {
  return {
    generatedAt: catalog.generatedAt,
    templates: catalog.templates,
  };
}

async function parseTemplate(admxPath: string, admxRoot: string): Promise<ParsedTemplate> {
  const fileName = basename(admxPath);
  const templateId = basename(admxPath, ".admx");
  const xml = parser.parse(await readFile(admxPath, "utf8")) as {
    policyDefinitions?: Record<string, unknown>;
  };
  const root = xml.policyDefinitions;

  if (!root) {
    throw new Error(`Invalid ADMX template: ${fileName}`);
  }

  const target = asObject(root.policyNamespaces).target;
  const namespace = target?.namespace?.toString() ?? templateId;
  const targetPrefix = target?.prefix?.toString() ?? templateId;
  const usingMap = new Map<string, string>([[targetPrefix, namespace]]);

  for (const item of toArray(asObject(root.policyNamespaces).using)) {
    const usingItem = asObject(item);
    if (usingItem.prefix && usingItem.namespace) {
      usingMap.set(usingItem.prefix.toString(), usingItem.namespace.toString());
    }
  }

  const supportedOnDefinitions = new Map<string, string | undefined>();
  for (const definition of toArray(asObject(asObject(root.supportedOn).definitions).definition)) {
    const supported = asObject(definition);
    const localName = supported.name?.toString();
    if (!localName) {
      continue;
    }
    supportedOnDefinitions.set(
      `${namespace}::${localName}`,
      extractReferenceId(supported.displayName),
    );
  }

  const categories = toArray(asObject(root.categories).category).map((categoryNode) => {
    const category = asObject(categoryNode);
    const localName = category.name?.toString() ?? "";
    const id = `${namespace}::${localName}`;
    const parentRef = asObject(category.parentCategory).ref?.toString();
    return {
      id,
      localName,
      displayNameRef: extractReferenceId(category.displayName),
      parentId: resolveRef(parentRef, namespace, usingMap),
    } satisfies ParsedCategory;
  });

  const policies = toArray(asObject(root.policies).policy).map((policyNode) => {
    const policy = asObject(policyNode);
    const policyName = policy.name?.toString() ?? "";
    const polClass = normalizePolicyClass(policy.class?.toString());
    const elements = parseElements(asObject(policy.elements));
    const registry = parsePolicyRegistry(policy, polClass, elements);

    return {
      id: `${namespace}::${policyName}`,
      name: policyName,
      displayNameRef: extractReferenceId(policy.displayName),
      explainTextRef: extractReferenceId(policy.explainText),
      class: polClass,
      categoryId: resolveRef(asObject(policy.parentCategory).ref?.toString(), namespace, usingMap),
      supportedOnId: resolveRef(asObject(policy.supportedOn).ref?.toString(), namespace, usingMap),
      presentationId: extractReferenceId(policy.presentation),
      registry,
      elements,
    } satisfies ParsedPolicy;
  });

  const languages = await parseLanguages(admxRoot, templateId);

  return {
    id: templateId,
    fileName,
    namespace,
    targetPrefix,
    displayNameKey: "Application",
    categories,
    policies,
    supportedOnDefinitions,
    languages,
  };
}

async function parseLanguages(
  admxRoot: string,
  templateId: string,
): Promise<Map<string, LanguageResources>> {
  const entries = await readdir(admxRoot, { withFileTypes: true });
  const languages = new Map<string, LanguageResources>();

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }

    const admlPath = join(admxRoot, entry.name, `${templateId}.adml`);
    try {
      const xml = parser.parse(await readFile(admlPath, "utf8")) as {
        policyDefinitionResources?: Record<string, unknown>;
      };
      const root = xml.policyDefinitionResources;
      if (!root) {
        continue;
      }

      const resources = asObject(root.resources);
      const strings = new Map<string, string>();
      const presentations = new Map<string, PresentationControl[]>();

      for (const stringNode of toArray(asObject(resources.stringTable).string)) {
        const node = asObject(stringNode);
        const id = node.id?.toString();
        if (id) {
          strings.set(id, readText(node));
        }
      }

      for (const presentationNode of toArray(asObject(resources.presentationTable).presentation)) {
        const node = asObject(presentationNode);
        const id = node.id?.toString();
        if (!id) {
          continue;
        }

        const controls: PresentationControl[] = [];
        for (const [controlType, controlValue] of Object.entries(node)) {
          if (controlType === "id" || controlType === "#text") {
            continue;
          }

          for (const item of toArray(controlValue)) {
            const control = asObject(item);
            const label = readText(asObject(control.label)) || readText(control);
            controls.push({
              type: controlType,
              refId: control.refId?.toString(),
              label: label || undefined,
              defaultValue: parseNumber(control.defaultValue),
            });
          }
        }
        presentations.set(id, controls);
      }

      languages.set(entry.name.toLowerCase(), {
        strings,
        presentations,
      });
    } catch {
      continue;
    }
  }

  return languages;
}

function localizeTemplate(template: ParsedTemplate, requestedLanguage?: string): TemplateData {
  const language = selectLanguage(template, requestedLanguage);
  const resources = template.languages.get(language);

  if (!resources) {
    throw new Error(`Missing ADML resources for ${template.id}:${language}`);
  }

  const categoryIndex = new Map<string, ParsedCategory>();
  for (const category of template.categories) {
    categoryIndex.set(category.id, category);
  }

  const categories: CategoryData[] = template.categories
    .map((category) => {
      const pathIds = resolveCategoryPath(category.id, categoryIndex);
      const pathLabels = pathIds.map((pathId) => {
        const current = categoryIndex.get(pathId);
        return resolveString(resources, current?.displayNameRef, current?.localName ?? pathId);
      });
      return {
        id: category.id,
        name: category.localName,
        displayName: resolveString(resources, category.displayNameRef, category.localName),
        parentId: category.parentId,
        pathIds,
        pathLabels,
      };
    })
    .sort((left, right) => left.displayName.localeCompare(right.displayName));

  const categoryById = new Map(categories.map((category) => [category.id, category]));
  const policies: PolicyData[] = template.policies
    .map((policy) => {
      const category = policy.categoryId ? categoryById.get(policy.categoryId) : undefined;
      const controls = policy.presentationId
        ? template.languages.get(language)?.presentations.get(policy.presentationId) ?? []
        : [];
      const elements = localizeElements(policy.elements, resources, controls);
      const displayName = resolveString(resources, policy.displayNameRef, policy.name);
      const description = resolveString(resources, policy.explainTextRef, "");
      const supportedOn = resolveString(
        resources,
        policy.supportedOnId ? template.supportedOnDefinitions.get(policy.supportedOnId) : undefined,
        "",
      );
      const searchIndex = [
        displayName,
        description,
        policy.name,
        policy.registry.fullPath,
        policy.registry.valueName,
        policy.registry.valueType,
        policy.class,
        policy.registry.hive,
        policy.admxSource,
      ];

      const searchTerms = [
        ...searchIndex,
        ...(category?.pathLabels ?? []),
        supportedOn,
        ...elements.flatMap((element) => {
          if (element.kind === "enum") {
            return [
              element.valueName,
              element.label ?? "",
              ...element.options.map((option) => option.label),
            ];
          }
          return [element.valueName, element.label ?? ""];
        }),
      ]
        .join(" ")
        .toLowerCase();

      return {
        id: policy.id,
        name: policy.name,
        displayName,
        description,
        class: policy.class,
        categoryId: policy.categoryId,
        categoryPathIds: category?.pathIds ?? [],
        categoryLabels: category?.pathLabels ?? [],
        supportedOn: supportedOn || undefined,
        admxSource: template.fileName,
        namespace: template.namespace,
        registry: policy.registry,
        elements,
        searchIndex: searchTerms,
      } satisfies PolicyData;
    })
    .sort((left, right) => left.displayName.localeCompare(right.displayName));

  return {
    template: summarizeTemplate(
      template,
      resolveString(resources, template.displayNameKey, template.id),
      language,
    ),
    language,
    categories,
    policies,
  };
}

function summarizeTemplate(
  template: ParsedTemplate,
  localizedName?: string,
  explicitLanguage?: string,
): TemplateSummary {
  const defaultLanguage = selectLanguage(template);
  const language = explicitLanguage ?? defaultLanguage;
  const resources = template.languages.get(language);
  const displayName =
    localizedName ??
    resolveString(resources, template.displayNameKey, template.id);

  return {
    id: template.id,
    fileName: template.fileName,
    displayName,
    namespace: template.namespace,
    defaultLanguage,
    languages: Array.from(template.languages.keys()).sort((left, right) =>
      left.localeCompare(right),
    ),
    policyCount: template.policies.length,
    categoryCount: template.categories.length,
    scopes: {
      machine: template.policies.some(
        (policy) => policy.class === "machine" || policy.class === "both",
      ),
      user: template.policies.some(
        (policy) => policy.class === "user" || policy.class === "both",
      ),
    },
  };
}

function parsePolicyRegistry(
  policy: Record<string, unknown>,
  polClass: PolicyScope,
  elements: ParsedElement[],
): PolicyRegistry {
  let key = policy.key?.toString() ?? "";
  if (!key) {
    const firstKey = elements.find((element) => element.kind === "list" && element.key)?.key;
    if (firstKey) {
      key = firstKey;
    }
  }

  const hive = polClass === "user" ? "HKCU" : "HKLM";
  const valueName = policy.valueName?.toString() ?? "";
  const enabledValue = parseRegistryScalar(policy.enabledValue);
  const disabledValue = parseRegistryScalar(policy.disabledValue);
  const enabledList = parseRegistryList(policy.enabledList);
  const disabledList = parseRegistryList(policy.disabledList);

  return {
    hive,
    key,
    fullPath: key ? `${hive}\\${key}` : hive,
    valueName,
    valueType: inferRegistryValueType(elements, enabledValue, disabledValue),
    hasOwnValueName: valueName.length > 0,
    enabledValue: enabledValue ?? undefined,
    disabledValue: disabledValue ?? undefined,
    enabledList: enabledList.length > 0 ? enabledList : undefined,
    disabledList: disabledList.length > 0 ? disabledList : undefined,
  };
}

function parseElements(elementsNode: Record<string, unknown>): ParsedElement[] {
  const elements: ParsedElement[] = [];

  for (const nodeValue of toArray(elementsNode.boolean)) {
    const node = asObject(nodeValue);
    elements.push({
      id: node.id?.toString() ?? "",
      kind: "boolean",
      valueName: node.valueName?.toString() ?? "",
      required: node.required?.toString() === "true",
      trueValue: parseRegistryScalar(node.trueValue) ?? { kind: "decimal", value: 1 },
      falseValue: parseRegistryScalar(node.falseValue) ?? { kind: "decimal", value: 0 },
    });
  }

  for (const nodeValue of toArray(elementsNode.text)) {
    const node = asObject(nodeValue);
    elements.push({
      id: node.id?.toString() ?? "",
      kind: "text",
      valueName: node.valueName?.toString() ?? "",
      required: node.required?.toString() === "true",
      maxLength: parseNumber(node.maxLength),
    });
  }

  for (const nodeValue of toArray(elementsNode.multiText)) {
    const node = asObject(nodeValue);
    elements.push({
      id: node.id?.toString() ?? "",
      kind: "multiText",
      valueName: node.valueName?.toString() ?? "",
      required: node.required?.toString() === "true",
    });
  }

  for (const nodeValue of toArray(elementsNode.enum)) {
    const node = asObject(nodeValue);
    const options: EnumOption[] = toArray(node.item).map((itemValue, index) => {
      const item = asObject(itemValue);
      return {
        id: `${node.id?.toString() ?? "enum"}:${index}`,
        label: "",
        value: parseRegistryScalar(asObject(item.value)) ?? { kind: "decimal", value: index },
      };
    });

    elements.push({
      id: node.id?.toString() ?? "",
      kind: "enum",
      valueName: node.valueName?.toString() ?? "",
      required: node.required?.toString() === "true",
      options: toArray(node.item).map((itemValue, index) => {
        const item = asObject(itemValue);
        return {
          id: `${node.id?.toString() ?? "enum"}:${index}`,
          labelRef: extractReferenceId(item.displayName),
          value: options[index]?.value ?? { kind: "decimal", value: index },
        };
      }),
    });
  }

  for (const nodeValue of toArray(elementsNode.decimal ?? elementsNode.longDecimal)) {
    const node = asObject(nodeValue);
    elements.push({
      id: node.id?.toString() ?? "",
      kind: "decimal",
      valueName: node.valueName?.toString() ?? "",
      required: node.required?.toString() === "true",
      minValue: parseNumber(node.minValue),
      maxValue: parseNumber(node.maxValue),
    });
  }

  for (const nodeValue of toArray(elementsNode.list)) {
    const node = asObject(nodeValue);
    elements.push({
      id: node.id?.toString() ?? "",
      kind: "list",
      valueName: node.valueName?.toString() ?? "",
      required: node.required?.toString() === "true",
      key: node.key?.toString(),
    });
  }

  for (const [elementType, nodeValue] of Object.entries(elementsNode)) {
    if (
      elementType === "#text" ||
      ["boolean", "text", "multiText", "enum", "decimal", "longDecimal", "list"].includes(
        elementType,
      )
    ) {
      continue;
    }

    for (const item of toArray(nodeValue)) {
      const node = asObject(item);
      elements.push({
        id: node.id?.toString() ?? `${elementType}-unsupported`,
        kind: "unsupported",
        unsupportedType: elementType,
        valueName: node.valueName?.toString() ?? "",
        required: node.required?.toString() === "true",
      });
    }
  }

  return elements;
}

function localizeElements(
  elements: ParsedElement[],
  resources: LanguageResources,
  controls: PresentationControl[],
): PolicyElement[] {
  return elements.map((element) => {
    const control = controls.find((candidate) => candidate.refId === element.id);
    const label = control?.label || element.label;

    switch (element.kind) {
      case "enum":
        return {
          ...element,
          label,
          options: element.options.map((option) => ({
            id: option.id,
            label: resolveString(resources, option.labelRef, String(option.value.value)),
            value: option.value,
          })),
        };
      case "decimal":
        return {
          ...element,
          label,
          defaultValue: control?.defaultValue,
        };
      default:
        return {
          ...element,
          label,
        };
    }
  });
}

function parseRegistryScalar(nodeValue: unknown): RegistryScalar | null {
  const node = asObject(nodeValue);
  if (Object.keys(node).length === 0) {
    return null;
  }

  const decimal = asObject(node.decimal);
  if (decimal.value !== undefined) {
    return {
      kind: "decimal",
      value: Number(decimal.value),
    };
  }

  const string = asObject(node.string);
  if (Object.keys(string).length > 0 || typeof node.string === "string") {
    return {
      kind: "string",
      value: readText(string) || node.string?.toString() || "",
    };
  }

  return null;
}

function parseRegistryList(nodeValue: unknown): RegistryListItem[] {
  const node = asObject(nodeValue);
  const items = toArray(node.item);
  return items
    .map((itemValue) => {
      const item = asObject(itemValue);
      const scalar = parseRegistryScalar(asObject(item.value));
      if (!scalar || !item.valueName) {
        return null;
      }

      return {
        key: item.key?.toString(),
        valueName: item.valueName.toString(),
        valueType: scalar.kind === "decimal" ? "DWORD" : "SZ",
        value: scalar.value,
      } satisfies RegistryListItem;
    })
    .filter((item): item is RegistryListItem => item !== null);
}

function inferRegistryValueType(
  elements: ParsedElement[],
  enabledValue: RegistryScalar | null,
  disabledValue: RegistryScalar | null,
): PolicyRegistry["valueType"] {
  const element = elements[0];
  if (element) {
    switch (element.kind) {
      case "text":
        return "SZ";
      case "multiText":
        return "MULTISZ";
      case "list":
        return "SZ";
      default:
        return "DWORD";
    }
  }

  if (enabledValue?.kind === "string" || disabledValue?.kind === "string") {
    return "SZ";
  }

  return "DWORD";
}

function resolveCategoryPath(
  categoryId: string,
  categoryIndex: Map<string, ParsedCategory>,
): string[] {
  const path: string[] = [];
  let current = categoryId;
  const seen = new Set<string>();

  while (current && !seen.has(current)) {
    seen.add(current);
    path.unshift(current);
    current = categoryIndex.get(current)?.parentId ?? "";
  }

  return path;
}

function resolveString(
  resources: LanguageResources | undefined,
  stringId: string | undefined,
  fallback = "",
): string {
  if (!resources) {
    return fallback;
  }

  if (!stringId) {
    return fallback;
  }

  return resources.strings.get(stringId) ?? fallback;
}

function selectLanguage(template: ParsedTemplate, requestedLanguage?: string): string {
  const available = Array.from(template.languages.keys()).sort((left, right) =>
    left.localeCompare(right),
  );
  const normalized = requestedLanguage?.toLowerCase();

  if (normalized && available.includes(normalized)) {
    return normalized;
  }

  return available.includes("en-us") ? "en-us" : available[0] ?? "en-us";
}

function resolveRef(
  ref: string | undefined,
  namespace: string,
  usingMap: Map<string, string>,
): string | undefined {
  if (!ref) {
    return undefined;
  }

  const match = ref.match(/^([^:]+):(.+)$/);
  if (match) {
    const [, prefix, localName] = match;
    return `${usingMap.get(prefix) ?? prefix}::${localName}`;
  }

  return `${namespace}::${ref}`;
}

function normalizePolicyClass(value: string | undefined): PolicyScope {
  switch (value?.toLowerCase()) {
    case "machine":
      return "machine";
    case "user":
      return "user";
    default:
      return "both";
  }
}

function extractReferenceId(value: unknown): string | undefined {
  const text = value?.toString();
  const match = text?.match(/^\$\((?:string|presentation)\.([^)]+)\)$/);
  return match?.[1];
}

function readText(nodeValue: unknown): string {
  if (typeof nodeValue === "string") {
    return nodeValue;
  }

  if (typeof nodeValue === "number" || typeof nodeValue === "boolean") {
    return String(nodeValue);
  }

  const node = asObject(nodeValue);
  if (typeof node["#text"] === "string") {
    return node["#text"];
  }

  return "";
}

function parseNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function toArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

function asObject<T = Record<string, unknown>>(value: unknown): T {
  if (!value || typeof value !== "object") {
    return {} as T;
  }
  return value as T;
}
