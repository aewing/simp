import { createApp, serve } from "../../../simp.js";

await serve(createApp(import.meta.dirname), process.env.PORT);
