import view from "@fastify/view";
import ejs from "ejs";
import Fastify from "fastify";
import { articles, countView } from "../../articles.js";

const app = Fastify();
app.register(view, { engine: { ejs }, root: `${import.meta.dirname}/views` });
app.get("/", (request, reply) =>
  reply.view("index.ejs", { articles, view: countView() })
);
app.get("/articles.json", () => articles);
await app.listen({ port: Number(process.env.PORT) });
