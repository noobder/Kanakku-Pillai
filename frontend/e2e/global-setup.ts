// Creates the test master admin and signs every test in as that user.
// Run only against a throw-away copy of the app (see README "Tests").

import { writeFileSync } from "node:fs";

export const MASTER = { name: "Tester", username: "tester", password: "secret123" };
export const AUTH_FILE = "test-results-auth.json";

export default async function setup() {
  const post = (path: string, body: object) =>
    fetch(`http://localhost:8000${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  const status = await (await fetch("http://localhost:8000/auth/status")).json();
  const response = status.needs_setup
    ? await post("/auth/register", { ...MASTER, sample_data: true })
    : await post("/auth/login", MASTER);
  if (!response.ok) {
    throw new Error("These tests need a throw-away database: this one already has a different master admin.");
  }
  writeFileSync(AUTH_FILE, JSON.stringify({ token: (await response.json()).token }));
}
