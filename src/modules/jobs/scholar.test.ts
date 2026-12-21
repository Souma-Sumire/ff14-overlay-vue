import { expect, it } from "vite-plus/test";
import { ScholarTracker } from "./scholar";

it("学者尚未获取以太超流就离队时，清除其秘策状态与冷却，保留队友状态", () => {
  const tracker = new ScholarTracker();
  const ids = ["10000001", "10000002"];
  tracker.updateTrackedPlayers(ids);
  for (const id of ids) {
    tracker.onAbility(id, 16542, 1000);
    tracker.onGainEffect(id, 1896);
  }
  tracker.updateTrackedPlayers(["10000002"]);
  tracker.updateTrackedPlayers(ids);
  expect(tracker.exportTrackedState()).toEqual({
    resources: { "10000001": 0, "10000002": 0 },
    schRecitation: { "10000002": true },
    schLastRecitationUsed: { "10000002": 1000 },
  });
});
