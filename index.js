import { createApp, serve } from "./simp.js";

const { PORT = 3000, HOST } = process.env;

const server = await serve(createApp(import.meta.dirname), PORT, HOST);
console.log(`simp is listening on http://localhost:${server.address().port}`);
