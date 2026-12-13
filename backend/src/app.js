const express = require("express");
const cors = require("cors");
const { CORS_ORIGIN } = require("./config/env");
const codeExecutionRoutes = require("./modules/codeExecution/codeExecutionRoutes");

function createApp() {
  const app = express();

  app.use(
    cors({
      origin: CORS_ORIGIN,
      methods: ["GET", "POST"],
    })
  );

  app.use(express.json({ limit: "256kb" }));
  app.use("/api", codeExecutionRoutes);

  return app;
}

module.exports = {
  createApp,
};
