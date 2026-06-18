import type { CatalogResponse, TemplateData } from "../../shared/admx-types";

export async function fetchCatalog(): Promise<CatalogResponse> {
  const response = await fetch("/api/catalog");
  if (!response.ok) {
    throw new Error(`Failed to load catalog: ${response.status}`);
  }
  return response.json();
}

export async function fetchTemplate(
  templateId: string,
  language?: string,
): Promise<TemplateData> {
  const url = new URL(`/api/templates/${encodeURIComponent(templateId)}`, window.location.origin);
  if (language) {
    url.searchParams.set("lang", language);
  }

  const response = await fetch(url.pathname + url.search);
  if (!response.ok) {
    throw new Error(`Failed to load template ${templateId}: ${response.status}`);
  }

  return response.json();
}
