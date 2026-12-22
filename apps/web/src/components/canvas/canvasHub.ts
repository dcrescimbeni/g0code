import type { CanvasBoard, EnvironmentId, ProjectId } from "@t3tools/contracts";

export const NO_PROJECT_CANVAS_KEY = "no-project";

export type CanvasHubSort = "updated" | "title" | "cards";
export type CanvasHubViewMode = "grid" | "list";

export type CanvasHubRealProjectOption = {
  readonly key: string;
  readonly isScratch: false;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly environmentLabel: string;
  readonly canCreate: boolean;
  readonly boardCount: number;
};

export type CanvasHubScratchProjectOption = {
  readonly key: typeof NO_PROJECT_CANVAS_KEY;
  readonly isScratch: true;
  readonly environmentId: EnvironmentId | null;
  readonly projectId: null;
  readonly title: string;
  readonly environmentLabel: string;
  readonly canCreate: boolean;
  readonly boardCount: number;
};

export type CanvasHubProjectOption = CanvasHubRealProjectOption | CanvasHubScratchProjectOption;

export type CanvasHubEntry = {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly board: CanvasBoard;
  readonly projectKey: string;
  readonly projectTitle: string;
};

function compareStrings(a: string, b: string) {
  return a.localeCompare(b, undefined, { sensitivity: "base" });
}

function compareIsoDesc(a: string, b: string) {
  return a === b ? 0 : a < b ? 1 : -1;
}

export function filterAndSortCanvasHubEntries(
  entries: readonly CanvasHubEntry[],
  options: {
    readonly projectKey: string | null;
    readonly query: string;
    readonly sort: CanvasHubSort;
  },
): CanvasHubEntry[] {
  const normalizedQuery = options.query.trim().toLowerCase();
  const filtered = entries.filter((entry) => {
    if (options.projectKey !== null && entry.projectKey !== options.projectKey) return false;
    if (!normalizedQuery) return true;
    return (
      entry.board.title.toLowerCase().includes(normalizedQuery) ||
      entry.projectTitle.toLowerCase().includes(normalizedQuery) ||
      entry.environmentLabel.toLowerCase().includes(normalizedQuery)
    );
  });

  return filtered.toSorted((a, b) => {
    if (options.sort === "title") {
      return (
        compareStrings(a.board.title, b.board.title) ||
        compareIsoDesc(a.board.updatedAt, b.board.updatedAt) ||
        compareStrings(a.board.id, b.board.id)
      );
    }
    if (options.sort === "cards") {
      return (
        b.board.nodeCount - a.board.nodeCount ||
        compareIsoDesc(a.board.updatedAt, b.board.updatedAt) ||
        compareStrings(a.board.title, b.board.title)
      );
    }
    return (
      compareIsoDesc(a.board.updatedAt, b.board.updatedAt) ||
      compareStrings(a.board.title, b.board.title) ||
      compareStrings(a.board.id, b.board.id)
    );
  });
}

export function buildCanvasHubProjectOptions(
  projects: readonly {
    readonly key: string;
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
    readonly title: string;
    readonly environmentLabel: string;
    readonly canCreate: boolean;
  }[],
  entries: readonly CanvasHubEntry[],
): CanvasHubRealProjectOption[] {
  const countByProject = new Map<string, number>();
  for (const entry of entries) {
    countByProject.set(entry.projectKey, (countByProject.get(entry.projectKey) ?? 0) + 1);
  }

  return projects
    .map((project) => ({
      ...project,
      isScratch: false as const,
      boardCount: countByProject.get(project.key) ?? 0,
    }))
    .toSorted(
      (a, b) =>
        Number(b.boardCount > 0) - Number(a.boardCount > 0) ||
        b.boardCount - a.boardCount ||
        compareStrings(a.title, b.title),
    );
}
