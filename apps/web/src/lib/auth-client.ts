import { createAuthClient } from "better-auth/react";
import { appPath } from "./app-path";

export const authClient = createAuthClient({ basePath: appPath("/api/auth") });
