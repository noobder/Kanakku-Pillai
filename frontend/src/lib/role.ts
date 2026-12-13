// Who is signed in. The server enforces this; the screens only hide what would be refused.

import { createContext, useContext } from "react";
import type { User } from "./api";

export const RoleContext = createContext<User["role"]>("master");
export const useIsAdmin = () => useContext(RoleContext) !== "employee";

/** The screens an employee may open. */
export const EMPLOYEE_PAGES = ["home", "bolo", "udhaar", "stock", "notes", "shabd", "online"];
