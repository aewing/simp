import express from "express";
import { articles } from "../../articles.js";

const app = express();
app.set("views", `${import.meta.dirname}/views`);
app.set("view engine", "ejs");
app.get("/", (req, res) => res.render("index", { articles }));
app.get("/articles.json", (req, res) => res.json(articles));
app.listen(process.env.PORT);
