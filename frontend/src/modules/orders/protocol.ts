import type { OrderConstraints, OrderItem, SolveResult } from "./solver";

export type WorkerRequest =
  | { type: "init"; items: OrderItem[] }
  | { type: "solve"; id: number; constraints: OrderConstraints };

export type WorkerResponse =
  | { type: "result"; id: number; result: SolveResult }
  | { type: "error"; id: number; message: string };
