import type {
  CanvasArrowToolSummary,
  NodeId,
  OrchestrationV2DomainEvent,
  OrchestrationV2ThreadProjection,
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { subagentHoldsCompletion } from "@t3tools/provider-core/server/subagentProjection";
import { isActiveRun } from "../orchestration-v2/CommandPolicy.ts";
import { delegatedTaskResultRun } from "../orchestration-v2/RestartBackgroundNote.ts";
import type { HtmlRenderReference } from "@t3tools/shared/htmlRender";
import { htmlRenderFromToolItem, toolOutputImages } from "@t3tools/shared/toolOutput";

export type CanvasGeneratedImage = { path: string } | { data: string };

type TurnStatus = CanvasArrowToolSummary["status"];

function canvasRunStatus(status: OrchestrationV2Run["status"]): TurnStatus {
  switch (status) {
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "interrupted":
    case "rolled_back":
    case "cancelled":
      return "interrupted";
    default:
      return "running";
  }
}

const SHELL_READ_FILE_RE =
  /\b(?:cat|sed|head|tail|nl|bat)\b[^|;&\n]*?([A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,8})\b/g;

function extractShellReadFiles(command: string): ReadonlyArray<string> {
  const paths: string[] = [];
  for (const match of command.matchAll(SHELL_READ_FILE_RE)) {
    const candidate = match[1];
    if (candidate && !candidate.startsWith("/") && !candidate.startsWith("-")) {
      paths.push(candidate);
    }
  }
  return paths;
}

type TurnEvent = {
  [E in OrchestrationV2DomainEvent as E["type"]]: Pick<E, "type" | "payload" | "runId">;
}[OrchestrationV2DomainEvent["type"]];

export function canvasDelegation(
  runId: RunId,
  records: Pick<OrchestrationV2ThreadProjection, "runs" | "messages" | "subagents">,
) {
  // A restored card can point at a wake whose siblings still belong to the original run.
  const owned = new Set([runId]);
  for (let changed = true; changed;) {
    changed = false;
    for (const { runId: wake, delegatedCompletion } of records.messages) {
      if (!wake || !delegatedCompletion) continue;
      const parent = delegatedCompletion.parentRunId;
      if (owned.has(parent) === owned.has(wake)) continue;
      owned.add(parent).add(wake);
      changed = true;
    }
  }
  const runs = records.runs.filter((run) => owned.has(run.id));
  const current = delegatedTaskResultRun(runs);
  const stopped = runs.some((run) => run.delegatedCompletion?.disposition === "stopped");
  // A cohort can stay open after delivery, and active children predate its first reservation.
  const pending = runs.some((run) => {
    const cohort = run.delegatedCompletion;
    if (cohort && cohort.disposition !== "open") return false;
    return (
      cohort?.delivery != null ||
      records.subagents.some(
        (task) =>
          task.origin === "app_owned" && task.runId === run.id && subagentHoldsCompletion(task),
      )
    );
  });
  const otherActive = records.runs.some((run) => !owned.has(run.id) && isActiveRun(run));
  const runIds = runs.length ? runs.map((run) => run.id) : [runId];
  return { current, pending, stopped, otherActive, runIds };
}

export function artifactChildThreadIds(
  items: readonly OrchestrationV2TurnItem[],
): ReadonlyArray<ThreadId> {
  return items.flatMap((item) =>
    item.type === "subagent" &&
    item.childThreadId &&
    ((item.origin === "provider_native" && item.driver === "antigravity") ||
      (item.origin === "app_owned" && item.status === "completed"))
      ? [item.childThreadId]
      : [],
  );
}

export function makeCanvasTurn(runId: RunId) {
  type Answer = { nodeId: NodeId | null; text: string };
  const assistant = new Map<string, Answer & { ordinal: number }>();
  const messageText = new Map<string, Answer>();
  const nodeRoots = new Map<NodeId, NodeId>();
  const tools = new Map<string, OrchestrationV2TurnItem>();
  let status: TurnStatus = "running";
  let turnId: string = runId;
  let nativeThreadRef: string | undefined;
  let providerThreadId: string | null = null;
  let rootNodeId: NodeId | null = null;

  // A message or item can arrive before its execution node.
  const currentAnswer = ({ nodeId }: Answer) =>
    rootNodeId === null ||
    nodeId === null ||
    nodeId === rootNodeId ||
    nodeRoots.get(nodeId) === rootNodeId;

  return {
    get status() {
      return status;
    },
    get finished() {
      // OpenCode may complete a turn before its background image job reports.
      return status !== "running" && !(status === "completed" && this.generatingImages);
    },
    get nativeThreadRef() {
      return nativeThreadRef;
    },
    get turnId() {
      return turnId;
    },
    get generatingImages() {
      return [...tools.values()].some(
        (item) => item.type === "dynamic_tool" && item.generatedImage && item.status === "running",
      );
    },
    mayModifyFiles(earlierItems: readonly OrchestrationV2TurnItem[]) {
      return [...tools.values(), ...earlierItems].some(
        ({ type }) =>
          type === "file_change" ||
          type === "command_execution" ||
          type === "dynamic_tool" ||
          type === "subagent",
      );
    },
    get needsImageOutput() {
      return [...tools.values()].some(
        (item) =>
          item.type === "dynamic_tool" && item.generatedImage === "output" && item.outputOmitted,
      );
    },
    artifactChildThreads() {
      return artifactChildThreadIds([...tools.values()]);
    },
    generatedArtifacts(children: readonly OrchestrationV2TurnItem[]) {
      const images: CanvasGeneratedImage[] = [];
      const pages: Array<{ threadId: ThreadId; render: HtmlRenderReference }> = [];
      const paths = new Set<string>();
      for (const item of [...tools.values(), ...children]) {
        if (item.type !== "dynamic_tool" || item.status !== "completed") continue;
        if (!item.generatedImage) {
          const render = htmlRenderFromToolItem(item);
          if (render) pages.push({ threadId: item.threadId, render });
          continue;
        }
        if (item.generatedImage === "output") {
          for (const { data } of toolOutputImages(item.output)) {
            if (data) images.push({ data });
          }
        } else if (!paths.has(item.generatedImage.path)) {
          paths.add(item.generatedImage.path);
          images.push(item.generatedImage);
        }
      }
      return { images, pages };
    },
    markdown() {
      const items = [...assistant.values()].filter(currentAnswer);
      const answers = items.length
        ? items.sort((a, b) => a.ordinal - b.ordinal)
        : [...messageText.values()].filter(currentAnswer);
      return answers.map(({ text }) => text).join("\n\n");
    },
    restore(
      records: Pick<
        OrchestrationV2ThreadProjection,
        "runs" | "nodes" | "messages" | "turnItems" | "providerThreads" | "providerTurns"
      >,
    ) {
      const run = records.runs.find((entry) => entry.id === runId);
      if (!run) {
        status = "interrupted";
        return;
      }
      this.apply({ type: "run.updated", payload: run });
      for (const payload of records.providerThreads)
        this.apply({ type: "provider-thread.updated", payload });
      for (const payload of records.providerTurns) {
        if (payload.nodeId === run.rootNodeId)
          this.apply({ type: "provider-turn.updated", payload, runId });
      }
      for (const payload of records.nodes) this.apply({ type: "node.updated", payload });
      for (const payload of records.messages) this.apply({ type: "message.updated", payload });
      for (const payload of records.turnItems) this.apply({ type: "turn-item.updated", payload });
    },
    apply(event: TurnEvent): boolean {
      switch (event.type) {
        case "run.updated":
          if (event.payload.id !== runId) return false;
          status = canvasRunStatus(event.payload.status);
          providerThreadId = event.payload.providerThreadId;
          // Interrupt-and-restart keeps the run and its tool history, but replaces its answer.
          if (
            rootNodeId !== null &&
            event.payload.rootNodeId !== null &&
            event.payload.rootNodeId !== rootNodeId
          ) {
            assistant.clear();
            messageText.clear();
          }
          rootNodeId = event.payload.rootNodeId;
          return true;
        case "provider-thread.updated":
          if (event.payload.id !== providerThreadId || !event.payload.nativeThreadRef?.nativeId)
            return false;
          nativeThreadRef = event.payload.nativeThreadRef.nativeId;
          return true;
        case "provider-turn.updated":
          if (rootNodeId !== null ? event.payload.nodeId !== rootNodeId : event.runId !== runId)
            return false;
          turnId = event.payload.id;
          nativeThreadRef = event.payload.nativeThreadRef?.nativeId ?? nativeThreadRef;
          return true;
        case "node.updated": {
          const node = event.payload;
          if (node.runId !== runId || nodeRoots.get(node.id) === node.rootNodeId) return false;
          nodeRoots.set(node.id, node.rootNodeId);
          return node.kind === "assistant_message";
        }
        case "message.updated": {
          const message = event.payload;
          if (message.runId !== runId || message.role !== "assistant") return false;
          messageText.set(message.id, { nodeId: message.nodeId, text: message.text });
          const item = assistant.get(message.id);
          if (item) assistant.set(message.id, { ...item, text: message.text });
          return true;
        }
        case "turn-item.updated": {
          const item = event.payload;
          if (item.runId !== runId) return false;
          switch (item.type) {
            case "assistant_message":
              if (item.phase === "commentary" || item.delivery === "async") return false;
              assistant.set(item.messageId, {
                nodeId: item.nodeId,
                ordinal: item.ordinal,
                text: item.textOmitted
                  ? (messageText.get(item.messageId)?.text ?? item.text)
                  : item.text,
              });
              return true;
            case "command_execution":
            case "file_change":
            case "file_search":
            case "web_search":
            case "dynamic_tool":
            case "subagent":
              tools.set(item.id, item);
              return true;
            default:
              return false;
          }
        }
        default:
          return false;
      }
    },
    summary(
      initial: CanvasArrowToolSummary,
      files: readonly { readonly path: string }[] = [],
    ): CanvasArrowToolSummary {
      const filesRead = new Set<string>();
      const filesEdited = new Set(files.map(({ path }) => path));
      const commands = new Set<string>();
      for (const item of tools.values()) {
        if (item.type === "command_execution" && item.input) {
          commands.add(item.input.slice(0, 240));
          for (const path of extractShellReadFiles(item.input)) filesRead.add(path);
        }
        if (item.type === "file_search") {
          item.results?.forEach(({ fileName }) => filesRead.add(fileName));
        }
        if (item.type === "file_change") {
          if (item.changes?.length) item.changes.forEach(({ path }) => filesEdited.add(path));
          else filesEdited.add(item.fileName);
        }
        if (item.type === "dynamic_tool") {
          if (item.viewedImagePath) filesRead.add(item.viewedImagePath);
          if (
            item.toolName &&
            /(?:^|[_-])(?:read|read_file|view_file)(?:$|[_-])/i.test(item.toolName)
          ) {
            const args = item.input;
            if (args && typeof args === "object") {
              for (const key of ["path", "file_path", "filePath"] as const) {
                const value: unknown = Reflect.get(args, key);
                if (typeof value === "string") filesRead.add(value);
              }
            }
          }
        }
      }
      return {
        ...initial,
        status,
        turnId,
        totalCalls: tools.size,
        filesRead: [...filesRead],
        filesEdited: [...filesEdited],
        commandsRun: [...commands],
      };
    },
  };
}
