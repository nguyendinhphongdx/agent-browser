import type { RecordStopOutput } from "@agent-browser/shared";
import { recorderState } from "./_recorder-state";

export async function recordStop(): Promise<RecordStopOutput> {
  if (!recorderState.active) {
    throw { code: "not_recording", message: "Recorder is not active" };
  }
  const events = recorderState.events.slice();
  recorderState.active = false;
  recorderState.tabId = null;
  recorderState.events = [];
  return { events };
}
