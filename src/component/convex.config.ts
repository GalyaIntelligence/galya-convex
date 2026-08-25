import { defineComponent } from "convex/server";
import { v } from "convex/values";

export default defineComponent("galya", {
  env: {
    GALYA_API_KEY: v.optional(v.string()),
    GALYA_WORKSPACE_ID: v.optional(v.string()),
    GALYA_API_BASE_URL: v.optional(v.string()),
  },
});
