import type {
  CanvasArrowToolSummary,
  OrchestrationV2Checkpoint,
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
  RunId,
} from "@t3tools/contracts";
import { toolOutputImages } from "@t3tools/shared/toolOutput";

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

export function makeCanvasTurn(runId: RunId) {
  const assistant = new Map<string, { text: string; ordinal: number }>();
  const messageText = new Map<string, string>();
  const tools = new Map<string, OrchestrationV2TurnItem>();
  let status: TurnStatus = "running";
  let turnId: string = runId;
  let checkpoint: OrchestrationV2Checkpoint | undefined;
  let nativeThreadRef: string | undefined;
  let providerThreadId: string | null = null;
  let rootNodeId: string | null = null;

  return {
    get status() {
      return status;
    },
    get checkpoint() {
      return checkpoint;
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
    generatedImages() {
      const images: CanvasGeneratedImage[] = [];
      const paths = new Set<string>();
      for (const item of tools.values()) {
        if (item.type !== "dynamic_tool" || item.status !== "completed" || !item.generatedImage)
          continue;
        if (item.generatedImage === "output") {
          for (const { data } of toolOutputImages(item.output)) {
            if (data) images.push({ data });
          }
        } else if (!paths.has(item.generatedImage.path)) {
          paths.add(item.generatedImage.path);
          images.push(item.generatedImage);
        }
      }
      return images;
    },
    markdown: () =>
      assistant.size
        ? [...assistant.values()]
            .sort((a, b) => a.ordinal - b.ordinal)
            .map(({ text }) => text)
            .join("\n\n")
        : [...messageText.values()].join("\n\n"),
    apply(event: OrchestrationV2DomainEvent): boolean {
      switch (event.type) {
        case "run.updated":
          if (event.payload.id !== runId) return false;
          status = canvasRunStatus(event.payload.status);
          providerThreadId = event.payload.providerThreadId;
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
        case "message.updated": {
          const message = event.payload;
          if (message.runId !== runId || message.role !== "assistant") return false;
          messageText.set(message.id, message.text);
          const item = assistant.get(message.id);
          if (item) assistant.set(message.id, { ...item, text: message.text });
          return true;
        }
        case "checkpoint.captured":
          if (event.payload.runId !== runId || event.payload.appRunOrdinal === null) return false;
          if (!checkpoint || event.payload.files.length > 0) checkpoint = event.payload;
          return true;
        case "turn-item.updated": {
          const item = event.payload;
          if (item.runId !== runId) return false;
          switch (item.type) {
            case "assistant_message":
              if (item.phase === "commentary" || item.delivery === "async") return false;
              assistant.set(item.messageId, {
                ordinal: item.ordinal,
                text: item.textOmitted ? (messageText.get(item.messageId) ?? item.text) : item.text,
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
    summary(initial: CanvasArrowToolSummary): CanvasArrowToolSummary {
      const filesRead = new Set<string>();
      const filesEdited = new Set(checkpoint?.files.map(({ path }) => path));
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
