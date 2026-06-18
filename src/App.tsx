import {
  startTransition,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
  useTransition,
} from "react";
import {
  ChevronRight,
  Copy,
  Download,
  FileCode2,
  FileJson2,
  FolderTree,
  Languages,
  ListTree,
  MonitorCog,
  Search,
  TerminalSquare,
  UserCog,
  X,
} from "lucide-react";

import type {
  CatalogResponse,
  CategoryData,
  ConfiguredPolicy,
  PolicyData,
  PolicyDraft,
  PolicyListEntry,
  SearchQuery,
  TemplateData,
  ViewScope,
} from "../shared/admx-types";
import {
  buildCategoryTree,
  buildExportBundle,
  buildPolicyListEntries,
  coerceDraft,
  createDefaultDraft,
  getConfiguredPolicies,
  getDraftKey,
  getOmaUri,
  parseSearchQuery,
  toConfigLabel,
  toTitleScope,
  validateDraft,
} from "../shared/policy-utils";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "./components/ui/card";
import { Input } from "./components/ui/input";
import { Label } from "./components/ui/label";
import {
  ScrollArea,
} from "./components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./components/ui/select";
import { Separator } from "./components/ui/separator";
import { Switch } from "./components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs";
import { Textarea } from "./components/ui/textarea";
import { fetchCatalog, fetchTemplate } from "./lib/api";
import { cn } from "./lib/utils";

type DraftStore = Record<string, Record<string, PolicyDraft>>;
type IngestStore = Record<string, string>;
type MobilePanel = "categories" | "policies" | "details";

const DRAFT_STORAGE_KEY = "admxviewer:drafts:v1";
const INGEST_STORAGE_KEY = "admxviewer:ingest:v1";

export default function App() {
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [template, setTemplate] = useState<TemplateData | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [selectedLanguage, setSelectedLanguage] = useState("");
  const [selectedScope, setSelectedScope] = useState<ViewScope>("machine");
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [expandedByScope, setExpandedByScope] = useState<Record<ViewScope, string[]>>({
    machine: [],
    user: [],
  });
  const [draftStore, setDraftStore] = useState<DraftStore>(() =>
    loadJsonStorage<DraftStore>(DRAFT_STORAGE_KEY, {}),
  );
  const [ingestStore, setIngestStore] = useState<IngestStore>(() =>
    loadJsonStorage<IngestStore>(INGEST_STORAGE_KEY, {}),
  );
  const [searchInput, setSearchInput] = useState("");
  const [searchHelpOpen, setSearchHelpOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [mobilePanel, setMobilePanel] = useState<MobilePanel>("policies");
  const [categoriesCollapsed, setCategoriesCollapsed] = useState(false);
  const [policiesCollapsed, setPoliciesCollapsed] = useState(false);
  const [isLoadingTemplate, startTemplateTransition] = useTransition();

  useEffect(() => {
    let active = true;

    fetchCatalog()
      .then((response) => {
        if (!active) {
          return;
        }

        setCatalog(response);
        const firstTemplate = response.templates[0];
        if (!firstTemplate) {
          return;
        }

        setSelectedTemplateId((current) => current || firstTemplate.id);
        setSelectedLanguage((current) => current || firstTemplate.defaultLanguage);
      })
      .catch((error) => {
        console.error(error);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedTemplateId) {
      return;
    }

    let active = true;
    startTemplateTransition(() => {
      fetchTemplate(selectedTemplateId, selectedLanguage)
        .then((response) => {
          if (!active) {
            return;
          }

          setTemplate(response);
          if (response.language !== selectedLanguage) {
            setSelectedLanguage(response.language);
          }

          setSelectedScope((current) => {
            if (current === "machine" && response.template.scopes.machine) {
              return current;
            }
            if (current === "user" && response.template.scopes.user) {
              return current;
            }
            return response.template.scopes.machine ? "machine" : "user";
          });
        })
        .catch((error) => {
          console.error(error);
        });
    });

    return () => {
      active = false;
    };
  }, [selectedLanguage, selectedTemplateId]);

  useEffect(() => {
    persistJsonStorage(DRAFT_STORAGE_KEY, draftStore);
  }, [draftStore]);

  useEffect(() => {
    persistJsonStorage(INGEST_STORAGE_KEY, ingestStore);
  }, [ingestStore]);

  const deferredSearch = useDeferredValue(searchInput);
  const searchQuery = useMemo<SearchQuery>(
    () => parseSearchQuery(deferredSearch),
    [deferredSearch],
  );

  const ingestName = ingestStore[selectedTemplateId] ?? selectedTemplateId;
  const templateDrafts = draftStore[selectedTemplateId] ?? {};

  const categoryTrees = useMemo(() => {
    if (!template) {
      return {
        machine: [] as Array<CategoryData & { children: string[]; count: number }>,
        user: [] as Array<CategoryData & { children: string[]; count: number }>,
      };
    }

    return {
      machine: buildCategoryTree(template.categories, template.policies, "machine"),
      user: buildCategoryTree(template.categories, template.policies, "user"),
    };
  }, [template]);

  const categoryIndex = useMemo(() => {
    const map = new Map<string, CategoryData>();
    for (const category of template?.categories ?? []) {
      map.set(category.id, category);
    }
    return map;
  }, [template]);

  useEffect(() => {
    if (!template) {
      return;
    }

    const machineRoots = categoryTrees.machine
      .filter((node) => !node.parentId)
      .map((node) => node.id);
    const userRoots = categoryTrees.user
      .filter((node) => !node.parentId)
      .map((node) => node.id);

    setExpandedByScope((current) => ({
      machine: dedupe([...machineRoots, ...current.machine]),
      user: dedupe([...userRoots, ...current.user]),
    }));
  }, [categoryTrees.machine, categoryTrees.user, template]);

  useEffect(() => {
    if (!template || searchQuery.raw.trim()) {
      return;
    }

    const visibleIds = new Set(
      (selectedScope === "machine" ? categoryTrees.machine : categoryTrees.user).map(
        (node) => node.id,
      ),
    );

    if (selectedCategoryId && visibleIds.has(selectedCategoryId)) {
      return;
    }

    const fallback =
      (selectedScope === "machine" ? categoryTrees.machine : categoryTrees.user).find(
        (node) => !node.parentId,
      )?.id ?? null;
    setSelectedCategoryId(fallback);
  }, [categoryTrees.machine, categoryTrees.user, searchQuery.raw, selectedCategoryId, selectedScope, template]);

  const listEntries = useMemo(() => {
    if (!template) {
      return [] as PolicyListEntry[];
    }
    return buildPolicyListEntries(
      template,
      selectedScope,
      selectedCategoryId,
      searchQuery,
      ingestName,
    );
  }, [template, selectedScope, selectedCategoryId, searchQuery, ingestName]);

  const selectedEntry =
    listEntries.find((entry) => entry.id === selectedEntryId) ?? listEntries[0] ?? null;

  useEffect(() => {
    if (!selectedEntry) {
      setSelectedEntryId(null);
      return;
    }

    if (selectedEntry.id !== selectedEntryId) {
      setSelectedEntryId(selectedEntry.id);
    }
  }, [selectedEntry, selectedEntryId]);

  const selectedDraft = useMemo(() => {
    if (!selectedEntry) {
      return null;
    }
    return coerceDraft(
      selectedEntry.policy,
      templateDrafts[getDraftKey(selectedEntry.viewScope, selectedEntry.policy.id)],
    );
  }, [selectedEntry, templateDrafts]);

  const selectedValidation = useMemo(() => {
    if (!selectedEntry || !selectedDraft) {
      return [];
    }
    return validateDraft(selectedEntry.policy, selectedDraft);
  }, [selectedDraft, selectedEntry]);

  const configuredPolicies = useMemo(() => {
    if (!template) {
      return [] as ConfiguredPolicy[];
    }
    return getConfiguredPolicies(template, templateDrafts);
  }, [template, templateDrafts]);

  const combinedBundle = useMemo(
    () => buildExportBundle(configuredPolicies, ingestName),
    [configuredPolicies, ingestName],
  );

  const selectedBundle = useMemo(() => {
    if (!selectedEntry || !selectedDraft || selectedDraft.state === "not-configured") {
      return null;
    }

    return buildExportBundle(
      [
        {
          id: selectedEntry.id,
          policy: selectedEntry.policy,
          viewScope: selectedEntry.viewScope,
          draft: selectedDraft,
        },
      ],
      ingestName,
    );
  }, [ingestName, selectedDraft, selectedEntry]);

  const selectedIntuneText = useMemo(
    () => formatIntuneExport(selectedBundle?.intune ?? []),
    [selectedBundle],
  );
  const combinedIntuneText = useMemo(
    () => formatIntuneExport(combinedBundle.intune),
    [combinedBundle.intune],
  );

  const updateDraft = (scope: ViewScope, policy: PolicyData, nextDraft: PolicyDraft) => {
    setDraftStore((current) => {
      const currentTemplateDrafts = { ...(current[selectedTemplateId] ?? {}) };
      currentTemplateDrafts[getDraftKey(scope, policy.id)] = coerceDraft(policy, nextDraft);
      return {
        ...current,
        [selectedTemplateId]: currentTemplateDrafts,
      };
    });
  };

  const patchDraftValue = (
    scope: ViewScope,
    policy: PolicyData,
    updater: (draft: PolicyDraft) => PolicyDraft,
  ) => {
    const key = getDraftKey(scope, policy.id);
    const base = coerceDraft(policy, templateDrafts[key]);
    updateDraft(scope, policy, updater(base));
  };

  const handlePolicySelect = (entry: PolicyListEntry) => {
    setSelectedScope(entry.viewScope);
    setSelectedCategoryId(entry.policy.categoryId ?? null);
    setSelectedEntryId(entry.id);
    expandCategoryPath(entry.viewScope, entry.policy.categoryPathIds);
    setMobilePanel("details");
  };

  const handleCategorySelect = (scope: ViewScope, categoryId: string) => {
    setSelectedScope(scope);
    setSelectedCategoryId(categoryId);
    setSelectedEntryId(null);
    expandCategoryPath(scope, categoryIndex.get(categoryId)?.pathIds ?? [categoryId]);
    setMobilePanel("policies");
  };

  const expandCategoryPath = (scope: ViewScope, pathIds: string[]) => {
    setExpandedByScope((current) => ({
      ...current,
      [scope]: dedupe([...current[scope], ...pathIds]),
    }));
  };

  const toggleCategory = (scope: ViewScope, categoryId: string) => {
    setExpandedByScope((current) => {
      const currentIds = new Set(current[scope]);
      if (currentIds.has(categoryId)) {
        currentIds.delete(categoryId);
      } else {
        currentIds.add(categoryId);
      }
      return {
        ...current,
        [scope]: Array.from(currentIds),
      };
    });
  };

  const currentTemplateSummary = catalog?.templates.find(
    (candidate) => candidate.id === selectedTemplateId,
  );

  return (
    <div className="relative min-h-screen overflow-hidden bg-background text-foreground">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_left,rgba(14,165,233,0.16),transparent_36%),radial-gradient(circle_at_bottom_right,rgba(245,158,11,0.14),transparent_34%)]" />
      <div className="pointer-events-none absolute inset-0 bg-grid bg-[length:64px_64px] opacity-30 [mask-image:linear-gradient(to_bottom,black,transparent)]" />

      <main className="relative mx-auto flex min-h-screen max-w-[1800px] flex-col p-4 md:p-6">
        <Card className="flex min-h-[calc(100vh-2rem)] flex-col overflow-hidden border-white/10 bg-card/75 md:min-h-[calc(100vh-3rem)]">
          <header className="border-b border-border/80 bg-background/70 px-4 py-4 backdrop-blur-xl md:px-6">
            <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 rounded-full border border-sky-500/20 bg-sky-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.28em] text-sky-200">
                  <MonitorCog className="h-3.5 w-3.5" />
                  ADMX Viewer
                </div>
                <div>
                  <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
                    Browse, search, and export Windows policy definitions.
                  </h1>
                  <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
                    Startup reads the local <code className="rounded bg-white/5 px-1.5 py-0.5 text-xs">admx</code> folder,
                    then renders machine and user policy settings with enforcement exports.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="muted">
                  {currentTemplateSummary?.policyCount ?? 0} policies
                </Badge>
                <Badge variant="muted">
                  {configuredPolicies.length} configured
                </Badge>
                <Button
                  variant="outline"
                  className="border-amber-500/25 bg-amber-500/10 text-amber-100 hover:bg-amber-500/15"
                  onClick={() => setBatchOpen(true)}
                >
                  <FileCode2 className="h-4 w-4" />
                  Export Batch
                </Button>
              </div>
            </div>

            <div className="mt-5 grid gap-3 xl:grid-cols-[minmax(0,18rem)_minmax(0,12rem)_minmax(0,1fr)]">
              <div className="space-y-2">
                <Label>ADMX File</Label>
                <Select
                  value={selectedTemplateId}
                  onValueChange={(value) => {
                    const summary = catalog?.templates.find((item) => item.id === value);
                    startTransition(() => {
                      setSelectedTemplateId(value);
                      setSelectedLanguage(summary?.defaultLanguage ?? "en-us");
                      setSelectedCategoryId(null);
                      setSelectedEntryId(null);
                      setSearchInput("");
                    });
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select template" />
                  </SelectTrigger>
                  <SelectContent>
                    {(catalog?.templates ?? []).map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.displayName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label>Language</Label>
                <Select
                  value={selectedLanguage}
                  onValueChange={(value) => {
                    startTransition(() => {
                      setSelectedLanguage(value);
                    });
                  }}
                  disabled={!currentTemplateSummary}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select language" />
                  </SelectTrigger>
                  <SelectContent>
                    {(currentTemplateSummary?.languages ?? []).map((language) => (
                      <SelectItem key={language} value={language}>
                        {language}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <Label>Search</Label>
                  <button
                    type="button"
                    className="text-xs text-muted-foreground transition-colors hover:text-foreground"
                    onClick={() => setSearchHelpOpen((current) => !current)}
                  >
                    Filters and examples
                  </button>
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={searchInput}
                    onChange={(event) => setSearchInput(event.target.value)}
                    className="pl-9 pr-10"
                    placeholder='Search all settings, or use filters like name:update class:machine "extensions"'
                  />
                  {searchInput.length > 0 ? (
                    <button
                      type="button"
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
                      onClick={() => setSearchInput("")}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  ) : null}
                </div>
                {searchHelpOpen ? <SearchHelp /> : null}
              </div>
            </div>
          </header>

          <div className="border-b border-border/70 px-3 py-2 md:hidden">
            <Tabs value={mobilePanel} onValueChange={(value) => setMobilePanel(value as MobilePanel)}>
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="categories">Categories</TabsTrigger>
                <TabsTrigger value="policies">Policies</TabsTrigger>
                <TabsTrigger value="details">Details</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

          <div className="flex flex-1 flex-col gap-3 overflow-hidden p-3 md:flex-row md:p-4">
            <SlidingPanel
              title="Categories"
              icon={<FolderTree className="h-4 w-4" />}
              collapsed={categoriesCollapsed}
              onToggle={() => setCategoriesCollapsed((current) => !current)}
              className="md:w-[22rem]"
              mobileVisible={mobilePanel === "categories"}
            >
              <ScrollArea className="h-full pr-2">
                <div className="space-y-5">
                  <ScopeCategorySection
                    title="Computer Configuration"
                    icon={<MonitorCog className="h-4 w-4" />}
                    scope="machine"
                    categories={categoryTrees.machine}
                    selectedCategoryId={selectedCategoryId}
                    expandedIds={expandedByScope.machine}
                    onToggle={toggleCategory}
                    onSelect={handleCategorySelect}
                    disabled={!template?.template.scopes.machine}
                  />
                  <ScopeCategorySection
                    title="User Configuration"
                    icon={<UserCog className="h-4 w-4" />}
                    scope="user"
                    categories={categoryTrees.user}
                    selectedCategoryId={selectedCategoryId}
                    expandedIds={expandedByScope.user}
                    onToggle={toggleCategory}
                    onSelect={handleCategorySelect}
                    disabled={!template?.template.scopes.user}
                  />
                </div>
              </ScrollArea>
            </SlidingPanel>

            <SlidingPanel
              title="Policies"
              icon={<ListTree className="h-4 w-4" />}
              collapsed={policiesCollapsed}
              onToggle={() => setPoliciesCollapsed((current) => !current)}
              className="md:w-[26rem]"
              mobileVisible={mobilePanel === "policies"}
            >
              <div className="flex items-center justify-between gap-3 px-1 pb-3">
                <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
                  {searchQuery.raw.trim()
                    ? "Search results"
                    : `${toConfigLabel(selectedScope)}${selectedCategoryId ? "" : " · all categories"}`}
                </div>
                <Badge variant="muted">{listEntries.length}</Badge>
              </div>
              <ScrollArea className="h-full">
                <div className="space-y-2 pr-3">
                  {listEntries.length > 0 ? (
                    listEntries.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => handlePolicySelect(entry)}
                        className={cn(
                          "w-full rounded-xl border px-4 py-3 text-left transition-colors",
                          selectedEntry?.id === entry.id
                            ? "border-sky-400/50 bg-sky-500/12"
                            : "border-border/70 bg-background/40 hover:bg-accent/60",
                        )}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="font-medium">{entry.policy.displayName}</div>
                            <div className="line-clamp-2 text-xs text-muted-foreground">
                              {entry.policy.description || "No explain text provided."}
                            </div>
                          </div>
                          <PolicyScopeBadge scope={entry.policy.class} viewScope={entry.viewScope} />
                        </div>
                        <div className="mt-3 flex items-center justify-between gap-3 text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
                          <span>{entry.policy.categoryLabels.at(-1) ?? "Uncategorized"}</span>
                          <span>{entry.policy.registry.valueType}</span>
                        </div>
                      </button>
                    ))
                  ) : (
                    <EmptyState
                      title="No policies match"
                      description="Adjust the current search or switch category scope."
                    />
                  )}
                </div>
              </ScrollArea>
            </SlidingPanel>

            <section
              className={cn(
                "min-h-[32rem] flex-1 overflow-hidden rounded-2xl border border-border/70 bg-background/35 shadow-panel backdrop-blur-xl",
                mobilePanel !== "details" && "hidden md:flex",
                "flex flex-col",
              )}
            >
              <div className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
                <div className="flex items-center gap-2">
                  <FileCode2 className="h-4 w-4 text-sky-300" />
                  <div>
                    <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
                      Details
                    </div>
                    <div className="text-sm text-foreground">
                      {selectedEntry?.policy.displayName ?? "Select a policy"}
                    </div>
                  </div>
                </div>
                {selectedEntry ? (
                  <PolicyScopeBadge
                    scope={selectedEntry.policy.class}
                    viewScope={selectedEntry.viewScope}
                  />
                ) : null}
              </div>

              <ScrollArea className="h-full">
                {selectedEntry && selectedDraft ? (
                  <div className="space-y-6 p-4 md:p-5">
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center gap-2 text-xs uppercase tracking-[0.18em] text-muted-foreground">
                        <span>{toConfigLabel(selectedEntry.viewScope)}</span>
                        <ChevronRight className="h-3.5 w-3.5" />
                        <span>{selectedEntry.policy.categoryLabels.join(" › ")}</span>
                      </div>
                      <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
                        <div className="space-y-2">
                          <h2 className="text-2xl font-semibold tracking-tight">
                            {selectedEntry.policy.displayName}
                          </h2>
                          <p className="max-w-3xl whitespace-pre-line text-sm leading-6 text-muted-foreground">
                            {selectedEntry.policy.description || "No description provided in the ADML resources."}
                          </p>
                        </div>
                        <div className="w-full max-w-sm space-y-2 rounded-2xl border border-border/70 bg-background/45 p-4">
                          <Label>ADMX Ingest Name</Label>
                          <Input
                            value={ingestName}
                            onChange={(event) =>
                              setIngestStore((current) => ({
                                ...current,
                                [selectedTemplateId]: event.target.value,
                              }))
                            }
                            placeholder="VSCode"
                          />
                          <p className="text-xs text-muted-foreground">
                            Used for generated OMA-URI paths when exporting Intune payloads.
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="grid gap-3 xl:grid-cols-2">
                      <MetaCard
                        title="Registry Target"
                        lines={[
                          `${selectedEntry.viewScope === "machine" ? "HKEY_LOCAL_MACHINE" : "HKEY_CURRENT_USER"}\\${selectedEntry.policy.registry.key}`,
                          selectedEntry.policy.registry.valueName
                            ? `Value: ${selectedEntry.policy.registry.valueName}`
                            : "Value: handled by policy elements",
                          `Type: ${selectedEntry.policy.registry.valueType}`,
                        ]}
                      />
                      <MetaCard
                        title="MDM / Intune"
                        lines={[
                          getOmaUri(selectedEntry.policy, selectedEntry.viewScope, ingestName),
                          selectedEntry.policy.supportedOn
                            ? `Supported on: ${selectedEntry.policy.supportedOn}`
                            : "Supported on: not specified",
                          `Source: ${selectedEntry.policy.admxSource}`,
                        ]}
                      />
                    </div>

                    <Card className="border-white/10 bg-card/70">
                      <CardHeader className="pb-4">
                        <CardTitle className="flex items-center gap-2 text-base">
                          <TerminalSquare className="h-4 w-4 text-amber-300" />
                          Configuration Builder
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-5">
                        <div className="flex flex-wrap gap-2">
                          {([
                            ["not-configured", "Not configured"],
                            ["disabled", "Disabled"],
                            ["enabled", "Enabled"],
                          ] as const).map(([stateValue, stateLabel]) => (
                            <Button
                              key={stateValue}
                              variant={selectedDraft.state === stateValue ? "default" : "outline"}
                              size="sm"
                              onClick={() =>
                                patchDraftValue(selectedEntry.viewScope, selectedEntry.policy, (draft) => ({
                                  ...draft,
                                  state: stateValue,
                                }))
                              }
                            >
                              {stateLabel}
                            </Button>
                          ))}
                        </div>

                        <Separator />

                        <div
                          className={cn(
                            "space-y-4 transition-opacity",
                            selectedDraft.state !== "enabled" && "opacity-60",
                          )}
                        >
                          {selectedEntry.policy.elements.length > 0 ? (
                            selectedEntry.policy.elements.map((element) => (
                              <ElementEditor
                                key={element.id}
                                disabled={selectedDraft.state !== "enabled" || element.kind === "unsupported"}
                                element={element}
                                value={selectedDraft.values[element.id]}
                                onChange={(nextValue) =>
                                  patchDraftValue(
                                    selectedEntry.viewScope,
                                    selectedEntry.policy,
                                    (draft) => ({
                                      ...draft,
                                      values: {
                                        ...draft.values,
                                        [element.id]: nextValue,
                                      },
                                    }),
                                  )
                                }
                              />
                            ))
                          ) : (
                            <div className="rounded-xl border border-dashed border-border/70 bg-background/30 p-4 text-sm text-muted-foreground">
                              This policy does not define additional element values. The export is driven by the
                              configured state only.
                            </div>
                          )}
                        </div>

                        {selectedValidation.length > 0 ? (
                          <div className="rounded-xl border border-red-500/25 bg-red-500/10 p-4 text-sm text-red-100">
                            <div className="font-semibold">Validation</div>
                            <ul className="mt-2 space-y-1 text-red-100/90">
                              {selectedValidation.map((error) => (
                                <li key={error}>{error}</li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </CardContent>
                    </Card>

                    <Card className="border-white/10 bg-card/70">
                      <CardHeader className="pb-4">
                        <CardTitle className="flex items-center gap-2 text-base">
                          <Download className="h-4 w-4 text-sky-300" />
                          Selected Policy Export
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        {selectedBundle ? (
                          <Tabs defaultValue="reg">
                            <TabsList className="grid w-full grid-cols-4">
                              <TabsTrigger value="reg">.reg</TabsTrigger>
                              <TabsTrigger value="powershell">PowerShell</TabsTrigger>
                              <TabsTrigger value="intune">Intune XML</TabsTrigger>
                              <TabsTrigger value="json">JSON</TabsTrigger>
                            </TabsList>
                            <TabsContent value="reg">
                              <ExportPane
                                title=".reg preview"
                                content={selectedBundle.reg}
                                fileName={`${selectedEntry.policy.name}.reg`}
                              />
                            </TabsContent>
                            <TabsContent value="powershell">
                              <ExportPane
                                title="PowerShell preview"
                                content={selectedBundle.powershell}
                                fileName={`${selectedEntry.policy.name}.ps1`}
                              />
                            </TabsContent>
                            <TabsContent value="intune">
                              <ExportPane
                                title="Intune custom setting"
                                content={selectedIntuneText}
                                fileName={`${selectedEntry.policy.name}.xml`}
                              />
                            </TabsContent>
                            <TabsContent value="json">
                              <ExportPane
                                title="JSON payload"
                                content={selectedBundle.json}
                                fileName={`${selectedEntry.policy.name}.json`}
                              />
                            </TabsContent>
                          </Tabs>
                        ) : (
                          <EmptyState
                            title="No export yet"
                            description="Set this policy to Enabled or Disabled to generate export content."
                          />
                        )}
                      </CardContent>
                    </Card>
                  </div>
                ) : (
                  <div className="p-6">
                    <EmptyState
                      title={isLoadingTemplate ? "Loading template..." : "Choose a policy"}
                      description="Select a category or search result to inspect the setting and build exports."
                    />
                  </div>
                )}
              </ScrollArea>
            </section>
          </div>
        </Card>
      </main>

      <BatchExportDrawer
        open={batchOpen}
        onClose={() => setBatchOpen(false)}
        configuredPolicies={configuredPolicies}
        bundle={combinedBundle}
        intuneText={combinedIntuneText}
      />
    </div>
  );
}

function ScopeCategorySection({
  title,
  icon,
  scope,
  categories,
  selectedCategoryId,
  expandedIds,
  onToggle,
  onSelect,
  disabled,
}: {
  title: string;
  icon: React.ReactNode;
  scope: ViewScope;
  categories: Array<CategoryData & { children: string[]; count: number }>;
  selectedCategoryId: string | null;
  expandedIds: string[];
  onToggle: (scope: ViewScope, categoryId: string) => void;
  onSelect: (scope: ViewScope, categoryId: string) => void;
  disabled?: boolean;
}) {
  const roots = categories.filter((category) => !category.parentId);
  const byParent = new Map<string, Array<CategoryData & { children: string[]; count: number }>>();
  for (const category of categories) {
    const parentKey = category.parentId ?? "root";
    const bucket = byParent.get(parentKey) ?? [];
    bucket.push(category);
    byParent.set(parentKey, bucket);
  }

  return (
    <div className={cn("space-y-3", disabled && "opacity-40")}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-medium">
          <span className="text-sky-300">{icon}</span>
          {title}
        </div>
        <Badge variant="muted">{categories.length}</Badge>
      </div>
      {roots.length > 0 ? (
        <div className="space-y-1">
          {roots.map((category) => (
            <CategoryTreeNode
              key={category.id}
              category={category}
              scope={scope}
              byParent={byParent}
              expandedIds={expandedIds}
              selectedCategoryId={selectedCategoryId}
              onToggle={onToggle}
              onSelect={onSelect}
              level={0}
            />
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-border/70 bg-background/20 px-4 py-3 text-sm text-muted-foreground">
          No {scope} categories are available in this template.
        </div>
      )}
    </div>
  );
}

function CategoryTreeNode({
  category,
  scope,
  byParent,
  expandedIds,
  selectedCategoryId,
  onToggle,
  onSelect,
  level,
}: {
  category: CategoryData & { children: string[]; count: number };
  scope: ViewScope;
  byParent: Map<string, Array<CategoryData & { children: string[]; count: number }>>;
  expandedIds: string[];
  selectedCategoryId: string | null;
  onToggle: (scope: ViewScope, categoryId: string) => void;
  onSelect: (scope: ViewScope, categoryId: string) => void;
  level: number;
}) {
  const children = byParent.get(category.id) ?? [];
  const expanded = expandedIds.includes(category.id);
  const selected = selectedCategoryId === category.id;

  return (
    <div>
      <div
        className={cn(
          "group flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm transition-colors",
          selected ? "bg-sky-500/12 text-sky-100" : "hover:bg-accent/70",
        )}
        style={{ paddingLeft: `${level * 14 + 8}px` }}
      >
        <button
          type="button"
          className={cn(
            "rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground",
            children.length === 0 && "opacity-0",
          )}
          onClick={() => children.length > 0 && onToggle(scope, category.id)}
        >
          <ChevronRight className={cn("h-3.5 w-3.5 transition-transform", expanded && "rotate-90")} />
        </button>
        <button
          type="button"
          className="flex flex-1 items-center justify-between gap-3 text-left"
          onClick={() => onSelect(scope, category.id)}
        >
          <span>{category.displayName}</span>
          <span className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
            {category.count}
          </span>
        </button>
      </div>
      {expanded && children.length > 0 ? (
        <div className="space-y-1">
          {children.map((child) => (
            <CategoryTreeNode
              key={child.id}
              category={child}
              scope={scope}
              byParent={byParent}
              expandedIds={expandedIds}
              selectedCategoryId={selectedCategoryId}
              onToggle={onToggle}
              onSelect={onSelect}
              level={level + 1}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ElementEditor({
  element,
  value,
  disabled,
  onChange,
}: {
  element: PolicyData["elements"][number];
  value: PolicyDraft["values"][string];
  disabled: boolean;
  onChange: (value: PolicyDraft["values"][string]) => void;
}) {
  const label = element.label ?? element.valueName ?? element.id;

  return (
    <div className="space-y-2 rounded-xl border border-border/70 bg-background/30 p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="font-medium">{label}</div>
          <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
            {element.valueName || element.id}
          </div>
        </div>
        {element.required ? <Badge variant="muted">Required</Badge> : null}
      </div>

      {element.kind === "boolean" ? (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border/60 bg-background/40 px-3 py-2">
          <div className="text-sm text-muted-foreground">Toggle value</div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-muted-foreground">False</span>
            <Switch
              checked={value === true}
              disabled={disabled}
              onCheckedChange={(checked) => onChange(checked)}
            />
            <span className="text-xs text-muted-foreground">True</span>
          </div>
        </div>
      ) : null}

      {element.kind === "enum" ? (
        <Select
          value={typeof value === "string" ? value : ""}
          onValueChange={(next) => onChange(next)}
          disabled={disabled}
        >
          <SelectTrigger>
            <SelectValue placeholder="Select value" />
          </SelectTrigger>
          <SelectContent>
            {element.options.map((option) => (
              <SelectItem key={option.id} value={option.id}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}

      {element.kind === "decimal" ? (
        <Input
          type="number"
          value={typeof value === "number" ? value : ""}
          min={element.minValue}
          max={element.maxValue}
          disabled={disabled}
          onChange={(event) => onChange(Number(event.target.value))}
        />
      ) : null}

      {element.kind === "text" ? (
        <Input
          value={typeof value === "string" ? value : ""}
          maxLength={element.maxLength}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : null}

      {element.kind === "multiText" ? (
        <Textarea
          value={Array.isArray(value) ? value.join("\n") : ""}
          disabled={disabled}
          placeholder="One value per line"
          onChange={(event) =>
            onChange(
              event.target.value
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter(Boolean),
            )
          }
        />
      ) : null}

      {element.kind === "list" ? (
        <Textarea
          value={
            Array.isArray(value)
              ? value.map((pair) => `${pair.name}=${pair.value}`).join("\n")
              : ""
          }
          disabled={disabled}
          placeholder="One name=value pair per line"
          onChange={(event) =>
            onChange(
              event.target.value
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter(Boolean)
                .map((line) => {
                  const [name, ...rest] = line.split("=");
                  return {
                    name: name?.trim() ?? "",
                    value: rest.join("=").trim(),
                  };
                })
                .filter((pair) => pair.name.length > 0),
            )
          }
        />
      ) : null}

      {element.kind === "unsupported" ? (
        <div className="rounded-lg border border-dashed border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
          Unsupported element type: {element.unsupportedType}
        </div>
      ) : null}
    </div>
  );
}

function ExportPane({
  title,
  content,
  fileName,
}: {
  title: string;
  content: string;
  fileName: string;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm font-medium">{title}</div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(content)}>
            <Copy className="h-3.5 w-3.5" />
            Copy
          </Button>
          <Button size="sm" variant="outline" onClick={() => downloadText(fileName, content)}>
            <Download className="h-3.5 w-3.5" />
            Download
          </Button>
        </div>
      </div>
      <pre className="overflow-x-auto rounded-2xl border border-border/70 bg-[#0b1220] p-4 text-xs leading-6 text-slate-200">
        <code>{content}</code>
      </pre>
    </div>
  );
}

function BatchExportDrawer({
  open,
  onClose,
  configuredPolicies,
  bundle,
  intuneText,
}: {
  open: boolean;
  onClose: () => void;
  configuredPolicies: ConfiguredPolicy[];
  bundle: ReturnType<typeof buildExportBundle>;
  intuneText: string;
}) {
  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm">
      <div className="absolute inset-y-0 right-0 flex w-full max-w-3xl flex-col border-l border-border/70 bg-background/96 shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-border/70 px-5 py-4">
          <div>
            <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Batch export</div>
            <div className="text-lg font-semibold">Configured policies</div>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="grid flex-1 gap-0 md:grid-cols-[18rem_minmax(0,1fr)]">
          <ScrollArea className="border-b border-border/70 md:border-b-0 md:border-r">
            <div className="space-y-2 p-4">
              {configuredPolicies.length > 0 ? (
                configuredPolicies.map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-xl border border-border/70 bg-card/60 px-3 py-3"
                  >
                    <div className="font-medium">{entry.policy.displayName}</div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {toConfigLabel(entry.viewScope)} · {entry.draft.state}
                    </div>
                  </div>
                ))
              ) : (
                <EmptyState
                  title="No configured policies"
                  description="Enable or disable settings in the details panel to build a combined export."
                />
              )}
            </div>
          </ScrollArea>

          <div className="overflow-hidden p-4">
            <Tabs defaultValue="reg" className="flex h-full flex-col">
              <TabsList className="grid w-full grid-cols-4">
                <TabsTrigger value="reg">.reg</TabsTrigger>
                <TabsTrigger value="powershell">PowerShell</TabsTrigger>
                <TabsTrigger value="intune">Intune XML</TabsTrigger>
                <TabsTrigger value="json">JSON</TabsTrigger>
              </TabsList>
              <TabsContent value="reg" className="h-full">
                <ExportPane title="Combined .reg" content={bundle.reg} fileName="policy-batch.reg" />
              </TabsContent>
              <TabsContent value="powershell" className="h-full">
                <ExportPane
                  title="Combined PowerShell"
                  content={bundle.powershell}
                  fileName="policy-batch.ps1"
                />
              </TabsContent>
              <TabsContent value="intune" className="h-full">
                <ExportPane
                  title="Combined Intune export"
                  content={intuneText}
                  fileName="policy-batch.xml"
                />
              </TabsContent>
              <TabsContent value="json" className="h-full">
                <ExportPane title="Combined JSON" content={bundle.json} fileName="policy-batch.json" />
              </TabsContent>
            </Tabs>
          </div>
        </div>
      </div>
    </div>
  );
}

function SearchHelp() {
  return (
    <div className="rounded-2xl border border-border/70 bg-background/80 p-4 text-sm text-muted-foreground shadow-panel">
      <div className="font-medium text-foreground">Supported filters</div>
      <div className="mt-3 grid gap-2 md:grid-cols-2">
        <SearchFilterItem filter="name:" description="policy display name" />
        <SearchFilterItem filter="desc:" description="description / explain text" />
        <SearchFilterItem filter="key:" description="registry path" />
        <SearchFilterItem filter="value:" description="registry value or element name" />
        <SearchFilterItem filter="class:" description="machine or user" />
        <SearchFilterItem filter="cat:" description="category path" />
        <SearchFilterItem filter="supported:" description="supported-on text" />
        <SearchFilterItem filter="oma:" description="generated OMA-URI" />
        <SearchFilterItem filter="has:elements" description="policies with element editors" />
        <SearchFilterItem filter='"phrase"' description="exact phrase match" />
      </div>
    </div>
  );
}

function SearchFilterItem({ filter, description }: { filter: string; description: string }) {
  return (
    <div className="rounded-xl border border-border/60 bg-background/30 px-3 py-2">
      <div className="font-mono text-xs text-sky-200">{filter}</div>
      <div className="mt-1 text-xs text-muted-foreground">{description}</div>
    </div>
  );
}

function PolicyScopeBadge({
  scope,
  viewScope,
}: {
  scope: PolicyData["class"];
  viewScope: ViewScope;
}) {
  if (scope === "both") {
    return <Badge variant="both">{toTitleScope(viewScope)}</Badge>;
  }
  return <Badge variant={scope}>{toTitleScope(scope)}</Badge>;
}

function MetaCard({ title, lines }: { title: string; lines: string[] }) {
  return (
    <Card className="border-white/10 bg-card/60">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm text-muted-foreground">
        {lines.map((line) => (
          <div key={line} className="break-all rounded-lg bg-background/35 px-3 py-2">
            {line}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function SlidingPanel({
  title,
  icon,
  collapsed,
  onToggle,
  className,
  mobileVisible,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  collapsed: boolean;
  onToggle: () => void;
  className?: string;
  mobileVisible: boolean;
  children: React.ReactNode;
}) {
  return (
    <section
      className={cn(
        "min-h-[28rem] overflow-hidden rounded-2xl border border-border/70 bg-background/35 shadow-panel backdrop-blur-xl transition-[width] duration-300 md:flex md:flex-col",
        className,
        collapsed ? "md:w-16" : "",
        !mobileVisible && "hidden md:flex",
      )}
    >
      <div className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
        {collapsed ? (
          <Button variant="ghost" size="icon" onClick={onToggle} className="mx-auto">
            <ChevronRight className="h-4 w-4 rotate-180" />
          </Button>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <span className="text-sky-300">{icon}</span>
              <div>
                <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
                  Panel
                </div>
                <div className="text-sm font-medium">{title}</div>
              </div>
            </div>
            <Button variant="ghost" size="icon" onClick={onToggle}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </>
        )}
      </div>
      {collapsed ? (
        <div className="flex flex-1 items-center justify-center px-2">
          <div className="-rotate-90 whitespace-nowrap text-xs font-semibold uppercase tracking-[0.28em] text-muted-foreground">
            {title}
          </div>
        </div>
      ) : (
        <div className="flex-1 overflow-hidden p-4">{children}</div>
      )}
    </section>
  );
}

function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-border/70 bg-background/20 p-6 text-center">
      <div className="text-base font-medium">{title}</div>
      <p className="mt-2 text-sm text-muted-foreground">{description}</p>
    </div>
  );
}

function formatIntuneExport(items: ReturnType<typeof buildExportBundle>["intune"]): string {
  if (items.length === 0) {
    return "<!-- No configured policies. -->";
  }

  return items
    .map(
      (item) =>
        `<!-- ${item.policyName} · ${toConfigLabel(item.scope)} -->\nOMA-URI: ${item.omaUri}\n${item.payload}`,
    )
    .join("\n\n");
}

function loadJsonStorage<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") {
    return fallback;
  }

  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function persistJsonStorage(key: string, value: unknown) {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage failures; the app can continue without persistence.
  }
}

function dedupe(values: string[]): string[] {
  return Array.from(new Set(values));
}

function downloadText(fileName: string, content: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}
