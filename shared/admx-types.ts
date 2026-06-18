export type PolicyScope = "machine" | "user" | "both";
export type ViewScope = "machine" | "user";
export type PolicyState = "not-configured" | "disabled" | "enabled";
export type RegistryValueType = "DWORD" | "SZ" | "MULTISZ";
export type RegistryScalarKind = "decimal" | "string";
export type PolicyElementKind =
  | "boolean"
  | "text"
  | "multiText"
  | "enum"
  | "decimal"
  | "list"
  | "unsupported";

export interface RegistryScalar {
  kind: RegistryScalarKind;
  value: number | string;
}

export interface RegistryListItem {
  key?: string;
  valueName: string;
  valueType: "DWORD" | "SZ";
  value: number | string;
}

export interface PolicyRegistry {
  hive: "HKLM" | "HKCU";
  key: string;
  fullPath: string;
  valueName: string;
  valueType: RegistryValueType;
  hasOwnValueName: boolean;
  enabledValue?: RegistryScalar;
  disabledValue?: RegistryScalar;
  enabledList?: RegistryListItem[];
  disabledList?: RegistryListItem[];
}

export interface EnumOption {
  id: string;
  label: string;
  value: RegistryScalar;
}

export interface BasePolicyElement {
  id: string;
  kind: PolicyElementKind;
  valueName: string;
  required: boolean;
  label?: string;
  key?: string;
}

export interface BooleanPolicyElement extends BasePolicyElement {
  kind: "boolean";
  trueValue: RegistryScalar;
  falseValue: RegistryScalar;
}

export interface TextPolicyElement extends BasePolicyElement {
  kind: "text";
  maxLength?: number;
}

export interface MultiTextPolicyElement extends BasePolicyElement {
  kind: "multiText";
}

export interface EnumPolicyElement extends BasePolicyElement {
  kind: "enum";
  options: EnumOption[];
}

export interface DecimalPolicyElement extends BasePolicyElement {
  kind: "decimal";
  minValue?: number;
  maxValue?: number;
  defaultValue?: number;
}

export interface ListPolicyElement extends BasePolicyElement {
  kind: "list";
  key?: string;
}

export interface UnsupportedPolicyElement extends BasePolicyElement {
  kind: "unsupported";
  unsupportedType: string;
}

export type PolicyElement =
  | BooleanPolicyElement
  | TextPolicyElement
  | MultiTextPolicyElement
  | EnumPolicyElement
  | DecimalPolicyElement
  | ListPolicyElement
  | UnsupportedPolicyElement;

export interface CategoryData {
  id: string;
  name: string;
  displayName: string;
  parentId?: string;
  pathIds: string[];
  pathLabels: string[];
}

export interface PolicyData {
  id: string;
  name: string;
  displayName: string;
  description: string;
  class: PolicyScope;
  categoryId?: string;
  categoryPathIds: string[];
  categoryLabels: string[];
  supportedOn?: string;
  admxSource: string;
  namespace: string;
  registry: PolicyRegistry;
  elements: PolicyElement[];
  searchIndex: string;
}

export interface TemplateSummary {
  id: string;
  fileName: string;
  displayName: string;
  namespace: string;
  defaultLanguage: string;
  languages: string[];
  policyCount: number;
  categoryCount: number;
  scopes: {
    machine: boolean;
    user: boolean;
  };
}

export interface TemplateData {
  template: TemplateSummary;
  language: string;
  categories: CategoryData[];
  policies: PolicyData[];
}

export interface CatalogResponse {
  generatedAt: string;
  templates: TemplateSummary[];
}

export interface ListPair {
  name: string;
  value: string;
}

export type DraftValue = boolean | number | string | string[] | ListPair[] | null;

export interface PolicyDraft {
  state: PolicyState;
  values: Record<string, DraftValue>;
}

export interface PolicyListEntry {
  id: string;
  policy: PolicyData;
  viewScope: ViewScope;
}

export interface SearchQuery {
  raw: string;
  freeText: string[];
  phrases: string[];
  filters: Partial<Record<SearchFilterKey, string>>;
  hasFilters: string[];
}

export type SearchFilterKey =
  | "name"
  | "desc"
  | "key"
  | "value"
  | "class"
  | "type"
  | "cat"
  | "source"
  | "supported"
  | "oma";

export interface RegistryOperationEnsureKey {
  op: "ensure-key";
  path: string;
  remediationOnly?: boolean;
}

export interface RegistryOperationSetValue {
  op: "set-value";
  path: string;
  name: string;
  valueType: "DWord" | "String" | "MultiString";
  value: number | string | string[];
}

export interface RegistryOperationRemoveValue {
  op: "remove-value";
  path: string;
  name: string;
}

export interface RegistryOperationRemoveKey {
  op: "remove-key";
  path: string;
  remediationOnly?: boolean;
}

export type RegistryOperation =
  | RegistryOperationEnsureKey
  | RegistryOperationSetValue
  | RegistryOperationRemoveValue
  | RegistryOperationRemoveKey;

export interface IntuneExportItem {
  omaUri: string;
  scope: ViewScope;
  policyName: string;
  payload: string;
}

export interface ExportBundle {
  reg: string;
  powershell: string;
  intune: IntuneExportItem[];
  json: string;
}

export interface ConfiguredPolicy {
  id: string;
  policy: PolicyData;
  viewScope: ViewScope;
  draft: PolicyDraft;
}
