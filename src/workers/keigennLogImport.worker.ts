import type {
  EngineOptions,
  EnginePersistentState,
  TrackedSkillMeta,
} from "@/modules/keigennLogEngine";
import type { Encounter } from "@/types/keigennRecord2";
import { collectColumnarTransferables } from "@/modules/keigennColumnar";
import { KeigennLogEngine } from "@/modules/keigennLogEngine";

export interface KeigennWorkerImportRequest {
  id: number;
  files: File[];
  options: EngineOptions;
  trackedSkills: TrackedSkillMeta[];
}

export interface KeigennWorkerImportResponse {
  id: number;
  encounters?: Encounter[];
  persistentState?: EnginePersistentState;
  error?: string;
}

self.onmessage = async (event: MessageEvent<KeigennWorkerImportRequest>) => {
  const { id, files, options, trackedSkills } = event.data;
  try {
    const engine = new KeigennLogEngine(trackedSkills, options);
    for (let i = 0; i < files.length; i++) {
      const text = await files[i]!.text();
      engine.processText(text);
    }
    const encounters = engine.getActiveEncountersAsEncounters(true);
    const persistentState = engine.exportPersistentState();
    const transferables: ArrayBuffer[] = [];
    for (let i = 0; i < encounters.length; i++) {
      const col = encounters[i]!.columnar;
      if (col) {
        transferables.push(...collectColumnarTransferables(col));
      }
    }
    const response: KeigennWorkerImportResponse = {
      id,
      encounters,
      persistentState,
    };
    self.postMessage(response, { transfer: transferables });
  } catch (err) {
    const response: KeigennWorkerImportResponse = {
      id,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(response);
  }
};
