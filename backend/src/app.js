const express = require("express");
const cors = require("cors");
const { CORS_ORIGIN } = require("./config/env");

function createApp() {
  const app = express();

  app.use(
    cors({
      origin: CORS_ORIGIN,
      methods: ["GET", "POST"],
    })
  );

  app.use(express.json({ limit: "256kb" }));
  app.get("/health", (_req, res) => {
    res.json({ ok: true, executionProvider: "jdoodle" });
  });

  return app;
}

module.exports = {
  createApp,
};
