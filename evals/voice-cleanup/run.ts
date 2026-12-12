import { DEFAULT_SPEECH_POST_PROCESSING_PROMPT } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { buildTranscriptionPostProcessingPrompt } from "../../apps/server/src/textGeneration/TranscriptionPostProcessing.ts";
import { runTextEval } from "../shared/textEval.ts";
import { cases } from "./cases.ts";

await runTextEval(cases, (fixture, service, cwd, modelSelection) => {
  const start = fixture.before.length;
  const prompt = buildTranscriptionPostProcessingPrompt(
    "instructions" in fixture ? fixture.instructions : DEFAULT_SPEECH_POST_PROCESSING_PROMPT,
    fixture.transcript,
    {
      text: fixture.before + fixture.selection + fixture.after,
      selection: { start, end: start + fixture.selection.length },
    },
    fixture.cue,
  );
  return service
    .generateTranscriptionPostProcessing({ cwd, prompt, modelSelection })
    .pipe(Effect.map((output) => output.transcription));
});
