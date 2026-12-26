import { serve } from "../../../blood/serve.js";
import { createApp } from "../../../simp.js";

await serve(createApp(import.meta.dirname), process.env.PORT);
