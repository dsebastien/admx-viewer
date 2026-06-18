import { basename, join, relative, resolve } from "node:path";

import sourceApp from "./app.html";
import { buildCatalogResponse, loadAdmxCatalog } from "./admx-loader";

const workspaceRoot = process.cwd();
const admxRoot = join(workspaceRoot, "admx");
const port = Number(Bun.env.PORT ?? 3001);
const development = Bun.env.NODE_ENV !== "production";
const runtimeDir = import.meta.dir;
const bundledRuntime = basename(runtimeDir).toLowerCase() === "dist";
const bundledAppPath = join(runtimeDir, "app.html");

const catalog = await loadAdmxCatalog(admxRoot);

const server = bundledRuntime
  ? Bun.serve({
      port,
      development,
      async fetch(request) {
        const url = new URL(request.url);

        if (url.pathname === "/api/catalog") {
          return Response.json(buildCatalogResponse(catalog));
        }

        const templateMatch = url.pathname.match(/^\/api\/templates\/(.+)$/);
        if (templateMatch) {
          const response = getTemplateResponse(
            decodeURIComponent(templateMatch[1] ?? ""),
            url.searchParams.get("lang") ?? undefined,
          );
          return response;
        }

        if (url.pathname === "/") {
          return new Response(Bun.file(bundledAppPath));
        }

        const staticAsset = await resolveBundledAsset(url.pathname);
        if (staticAsset) {
          return new Response(staticAsset);
        }

        return new Response("Not found", { status: 404 });
      },
    })
  : Bun.serve({
      port,
      development,
      routes: {
        "/": sourceApp,
        "/api/catalog": {
          GET() {
            return Response.json(buildCatalogResponse(catalog));
          },
        },
        "/api/templates/:templateId": {
          GET(request) {
            const templateId = decodeURIComponent(request.params.templateId);
            const language = new URL(request.url).searchParams.get("lang") ?? undefined;
            return getTemplateResponse(templateId, language);
          },
        },
      },
    });

console.log(
  `ADMX Viewer listening on ${server.url} with ${catalog.templates.length} template(s).`,
);

async function resolveBundledAsset(pathname: string): Promise<Bun.BunFile | null> {
  const cleanPath = pathname.startsWith("/") ? pathname.slice(1) : pathname;
  if (!cleanPath) {
    return null;
  }

  const resolved = resolve(runtimeDir, cleanPath);
  const rel = relative(runtimeDir, resolved);
  if (rel.startsWith("..") || rel.includes(":")) {
    return null;
  }

  const file = Bun.file(resolved);
  return (await file.exists()) ? file : null;
}

function getTemplateResponse(templateId: string, language?: string): Response {
  const template = catalog.getTemplate(templateId, language);

  if (!template) {
    return Response.json({ error: "Template not found" }, { status: 404 });
  }

  return Response.json(template);
}
