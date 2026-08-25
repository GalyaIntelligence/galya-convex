import { defineApp } from "convex/server";
import { v } from "convex/values";
import galya from "@galya/convex/convex.config.js";

const app = defineApp({
  env: {
    GALYA_API_KEY: v.string(),
    GALYA_WORKSPACE_ID: v.optional(v.string()),
    GALYA_API_BASE_URL: v.optional(v.string()),
  },
});
app.use(galya, {
  env: {
    GALYA_API_KEY: app.env.GALYA_API_KEY,
    GALYA_WORKSPACE_ID: app.env.GALYA_WORKSPACE_ID,
    GALYA_API_BASE_URL: app.env.GALYA_API_BASE_URL,
  },
});
export default app;
