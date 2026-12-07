import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";

export async function testApp() {
  return (await buildApp({ logger: false })) as unknown as FastifyInstance;
}

export function bearer(token: string) {
  return { authorization: `Bearer ${token}` };
}
