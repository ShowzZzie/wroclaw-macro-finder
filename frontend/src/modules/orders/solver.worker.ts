import { solveOrders, type OrderItem } from "./solver";
import type { WorkerRequest, WorkerResponse } from "./protocol";

// Typed locally so the DOM lib used by the rest of the app needs no
// "webworker" lib reference (the two conflict when compiled together).
const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(message: WorkerResponse): void;
};

let items: OrderItem[] = [];

ctx.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === "init") {
    items = msg.items;
    return;
  }
  try {
    ctx.postMessage({ type: "result", id: msg.id, result: solveOrders(items, msg.constraints) });
  } catch (err) {
    ctx.postMessage({
      type: "error",
      id: msg.id,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
