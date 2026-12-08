import { useState } from "react";
import { Card, ErrorNote } from "./ui";
import { api, type User } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useData } from "../lib/useData";

/** Master only: who has access, and who is asking for it. */
export default function Team({ version, onChanged }: { version: number; onChanged: () => void }) {
  const { t } = useI18n();
  const d = t.dash;
  const { data, error } = useData(api.users, [version]);
  const [problem, setProblem] = useState<string>();

  async function decide(user: User, decision: "approve" | "employee" | "reject" | "disable") {
    setProblem(undefined);
    try {
      await api.decide(user.id, decision);
      onChanged();
    } catch (reason) {
      setProblem((reason as Error).message);
    }
  }

  return (
    <Card>
      <h3 className="mb-2 text-lg font-bold">{d.team}</h3>
      <ErrorNote message={problem ?? error} />
      <ul className="divide-y divide-slate-100">
        {data?.map((user) => (
          <li key={user.id} data-user={user.username} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="min-w-0">
              <p className="font-semibold">{user.name} <span className="text-sm font-normal text-slate-600">@{user.username}</span></p>
              <p className={`text-sm font-medium ${user.status === "pending" ? "text-amber-800" : "text-slate-600"}`}>
                {user.role === "master" ? d.master : user.role === "employee" ? d.employee : d.admin} · {d.status[user.status]}
              </p>
            </div>
            {user.role !== "master" && (
              <div className="flex flex-wrap gap-2">
                {user.status !== "active" && !(user.status === "pending" && user.role === "employee") && (
                  <button onClick={() => void decide(user, "approve")} className="min-h-11 rounded-xl bg-green-700 px-4 font-bold text-white">{d.approve}</button>
                )}
                {user.status !== "active" && (
                  <button onClick={() => void decide(user, "employee")} className="min-h-11 rounded-xl border-2 border-green-700 px-4 font-bold text-green-800">{d.approveEmployee}</button>
                )}
                {user.status === "pending" && (
                  <button onClick={() => void decide(user, "reject")} className="min-h-11 rounded-xl border-2 border-red-700 px-4 font-bold text-red-700">{d.reject}</button>
                )}
                {user.status === "active" && (
                  <button onClick={() => void decide(user, "disable")} className="min-h-11 rounded-xl border-2 border-slate-400 px-4 font-bold text-slate-700">{d.block}</button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
